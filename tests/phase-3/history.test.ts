import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { beforeEach, afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { openWriter } from '../../server/db.ts'
import { buildApi } from '../../server/api.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { collectBatch } from '../../server/collection/pipeline.ts'
import { historyAudit, historySeries, validHistoryRange } from '../../server/collection/history.ts'
import { fillHistory, historyPlan } from '../../server/collection/historyFill.ts'
import { fetchTreasuryRange } from '../../server/collection/treasury.ts'
import { fetchEcbRange, ecbSample } from '../../server/collection/ecb.ts'
import { calendarDay } from '../../server/collection/historyCalendar.ts'
import { fetchEuBondRange } from '../../server/collection/euBonds.ts'
import { calculate } from '../../server/collection/derived.ts'
import { claimsSample } from '../../server/collection/claims.ts'
import { reviewedHicp } from '../../server/collection/euroHistory.ts'
import { observationAt, observationWindow, recordRelease } from '../../server/data/store.ts'
import type { Release } from '../../server/data/types.ts'

const now = '2026-12-28T12:00:00.000Z'
const at = '2026-12-28T11:00:00.000Z'
const early = '2026-12-28T10:59:59.999Z'
beforeEach(()=>{vi.useFakeTimers({toFake:['Date']}).setSystemTime(new Date(now))})
afterEach(()=>{vi.useRealTimers()})

function fixture(kind: 'live'|'replay' = 'live') {
  const dir = mkdtempSync(join(tmpdir(),'p3-history-'))
  const path = join(dir,'history.sqlite')
  const db=openWriter(path,kind)
  initializeCatalog(db)
  onTestFinished(()=>{db.close();rmSync(dir,{recursive:true,force:true})})
  return {db,path}
}
const csv = (body:string) => new Response(body,{headers:{'Content-Type':'text/csv'}})
const asJson = (body:unknown) => new Response(JSON.stringify(body),{headers:{'Content-Type':'application/json'}})

it('跨年范围按年取两张曲线，按月入库，整日缺失不误判完成',async()=>{
  const {db} = fixture()
  const request=vi.fn<typeof fetch>(async url=>{
    const u=new URL(String(url)), year=u.searchParams.get('field_tdr_date_value')
    const real=u.searchParams.get('type')?.includes('real')
    const day=year==='2025'?'12/31/2025':'01/02/2026'
    return csv(real?'Date,10 YR\n'+day+',2':'Date,2 Yr,10 Yr\n'+day+',3,4')
  })
  const result=await fillHistory(db,'treasury','2025-12','2026-01',false,request)
  expect(request).toHaveBeenCalledTimes(4)
  expect(result.runs.map(r=>r.status)).toEqual(['partial','partial'])
  expect(result.runs[1].issues).toContainEqual({code:'missing_session',period:'2026-01-05',indicatorId:'us.ust.10y'})
  expect(historyPlan(db,'treasury','2025-12','2026-01').completed).toEqual([])
  expect(observationAt(db,'us.tips.10y','2026-01-02',now)?.release.url).toContain('/2026/all?')
  expect(observationAt(db,'us.ust.2y','2025-12-31',early)).toBeUndefined()
})

it('共享汇率与德法年表，严格拒绝跨年、串月或空数值伪装为零',async()=>{
  const header='KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE,OBS_STATUS,OBS_CONF,UNIT,UNIT_MULT'
  const sample=header+'\nEXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2025-01-02,1.1,A,F,USD,0\nEXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2025-02-03,,M,F,USD,0'
  const request=vi.fn<typeof fetch>(async()=>csv(sample))
  const rows=await fetchEcbRange('2025-01','2025-02',request)
  expect(rows).toHaveLength(1)
  expect(rows[0].url).toContain('startPeriod=2025-01-01&endPeriod=2025-02-28')
  expect(rows[0].observations).toHaveLength(1)
  await expect(fetchEcbRange('2025-02','2025-03',request)).rejects.toThrow()
  const yieldRows=[{seriesId:'DEGVB10Y',date:'2025-01-02',value:0},{seriesId:'FRGVB10Y',date:'2025-02-03',value:2}]
  const eu = await fetchEuBondRange('2025-01','2025-02',async()=>asJson(yieldRows))
  expect(eu[0].observations[0].value).toBe(0)
  expect(eu[1].url).toMatch(/2025-01-01\/2025-02-28$/)
  for(const reader of [fetchEcbRange,fetchEuBondRange,fetchTreasuryRange]){
    const no=vi.fn<typeof fetch>()
    await expect(reader('2024-12','2025-01',no)).rejects.toThrow()
    expect(no).not.toHaveBeenCalled()
  }
})

it('断点续采跳过完整历史分区，只抓未成功月份，限流后暂停同一来源',async()=>{
  const {db}=fixture()
  const january=Array.from({length:31},(_,i)=>'2025-01-'+String(i+1).padStart(2,'0'))
    .filter(day=>calendarDay('EU-BONDS',day)==='expected')
    .flatMap(date=>[{seriesId:'DEGVB10Y',date,value:1},{seriesId:'FRGVB10Y',date,value:0}])
  const request=vi.fn<typeof fetch>(async url=>String(url).includes('2025-02') && !String(url).includes('2025-01')
    ? new Response(null,{status:429}) : asJson(january))
  const run=await fillHistory(db,'eu-bonds','2025-01','2025-03',false,request)
  expect(run.runs.map(r=>r.status)).toEqual(['ok','pending','pending'])
  expect(request).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(16*60_000)
  const second=await fillHistory(db,'eu-bonds','2025-01','2025-03',false,request)
  expect(second.completed).toEqual(['2025-01'])
  expect(second.runs[0].issues[0].code).toBe('http_429')
  expect(second.runs[1].issues[0].code).toBe('source_paused')
  expect(historyPlan(db,'eu-bonds','2025-01','2025-03',true)).toMatchObject({paused:true,completed:[]})
  expect(request).toHaveBeenCalledTimes(2)
})

it('月初已经成功的任务在最后一批日债或周报到期后重新入队',async()=>{
  const {db}=fixture()
  const earlyMay='2026-05-01T00:05:00.000Z'
  vi.setSystemTime(new Date(earlyMay))
  const rows=Array.from({length:28},(_,i)=>'2026-04-'+String(i+1).padStart(2,'0'))
    .filter(d=>![0,6].includes(new Date(d).getUTCDay())).map(period=>({
      sourceId:'mof-jp', family:'JP-JGB',zone:'Asia/Tokyo', vintage:'daily', period, timeBasis:'retrieval',
      firstSeenAt:earlyMay,knownAt:earlyMay,plannedAt:null,releasedAt:null,url:'https://example.org/rates',locator:'10Y,30Y',
      observations:['jp.jgb.10y','jp.jgb.30y'].map(indicatorId=>({indicatorId,value:1,period,previous:null,before:null})),
    }))
  const result=await collectBatch(db,'jgb','2026-04','2026-05-01:manual:0800:history',async()=>rows)
  expect(result.status).toBe('ok')
  vi.setSystemTime(new Date('2026-05-01T00:31:00.000Z'))
  expect(historyPlan(db,'jgb','2026-04','2026-04').tasks).toEqual([{feed:'jgb',target:'2026-04'}])
})

it('查询与回填边界独立，不启动商业、BLS、未来或回放库采集',async()=>{
  const {db}=fixture(), request=vi.fn<typeof fetch>()
  expect(historyPlan(db,'jgb','2022-01','2026-12').tasks.length).toBe(60)
  expect(historyPlan(db,'cn-gdp','2024-Q1','2026-Q3').tasks.length).toBe(11)
  for(const [feed,from,to] of [['cpi','2026-01','2026-02'],['wind','2026-01','2026-02'],
    ['jgb','2021-01','2026-12'],['jgb','2026-12','2027-01'],['hicp','2025-12','2026-11'],
    ['treasury','2026-Q1','2026-Q2'],['gdp','2026-Q3','2026-Q1']]){
    await expect(fillHistory(db,feed,from,to,false,request)).rejects.toThrow()
  }
  await expect(fillHistory(fixture('replay').db,'jgb','2026-01','2026-02',false,request)).rejects.toThrow('live_database_required')
  expect(validHistoryRange('2022-01','2026-12')).toBe(true)
  expect(validHistoryRange('2021-12','2026-12')).toBe(false)
  expect(request).not.toHaveBeenCalled()
})

it('同一统计期先选最高版本，修订与缺失不会改变历史截点或挤走窗口中的原有日期',async()=>{
  const {db}=fixture()
  const original=ecbSample.map(r=>({...r,firstSeenAt:early,knownAt:early}))
  for(const row of original)recordRelease(db,row)
  const update={...original[1],firstSeenAt:at,knownAt:at,observations:original[1].observations.slice(0,1)}
  await collectBatch(db,'ecb','2026-04','gap',async()=>[update])
  const missing=original[1].observations[1].indicatorId
  const window=(cutoff:string)=>observationWindow(db,missing,'2026-04-13',cutoff,3)
  expect(window(early).every(Boolean)).toBe(true)
  expect(window(at)[1]).toBeUndefined()
  expect(historySeries(db,missing,'2026-04','2026-04',at)?.summary).toMatchObject({
    periods:2,withdrawn:['2026-04-10'],internalGaps:['2026-04-10'],
  })
  expect(calculate(db,'trend.'+missing,'2026-04-13',at,3)).toEqual({value:null,reason:'incomplete_window'})
})

it('Eurostat 的首次快报、月报和常规现值使用各自截点，原稿不能掩盖常规表无值',async()=>{
  const {db}=fixture()
  const axis=(key:string)=>({category:{index:{[key]:0}}})
  const payload={version:'2.0',class:'dataset',source:'ESTAT',updated:'2026-12-20T07:00:00Z',
    extension:{agencyId:'ESTAT',id:'PRC_HICP_MINR'},id:['freq','unit','coicop18','geo','time'],size:[1,1,1,1,1],
    dimension:{freq:axis('M'),unit:axis('RCH_A'),coicop18:axis('TOTAL'),geo:axis('EA'),time:axis('2026-05')},value:{}}
  const first=await fillHistory(db,'hicp','2026-05','2026-05',false,async()=>asJson(payload))
  expect(first.runs[0]).toMatchObject({status:'partial',issues:[{code:'missing_current'}]})
  expect(historyPlan(db,'hicp','2026-05','2026-05').completed).toEqual([])
  expect(observationAt(db,'ea.hicp.yoy','2026-05',now)?.release.vintage).toBe('final')
  vi.advanceTimersByTime(16*60000)
  await fillHistory(db,'hicp','2026-05','2026-05',false,async()=>asJson({...payload,value:[0]}))
  const summary=historySeries(db,'ea.hicp.yoy','2026-05','2026-05',new Date().toISOString())!
  expect(summary.summary).toMatchObject({periods:1,editions:3,multipleEditions:1,firstReleasePeriods:1,zeroCells:1})
  expect(summary.periods[0].versions.map(r=>[r.vintage,r.selected])).toEqual([
    ['current.ea',true],['final',false],['flash',false],
  ])
  expect(summary.periods[0].evidence?.documents).toHaveLength(2)
})

it('首发和现行表同刻入库时，现行表的缺项不能由旧稿覆盖',async()=>{
  const {db}=fixture()
  const releases=reviewedHicp('eu-prices','2026-03',now)
  const final=releases[1]
  const current={...final,vintage:'current.ea',observations:final.observations.slice(0,2)}
  const result=await collectBatch(db,'eu-prices','2026-03','test:history',async()=>[...releases,current])
  expect(result.status).toBe('partial')
  expect(observationAt(db,'ea.hicp.services','2026-03',now)).toBeUndefined()
  expect(historySeries(db,'ea.hicp.services','2026-03','2026-03',now)?.summary.withdrawn).toEqual(['2026-03'])
})

it('社融年表与原稿的不同读数均可追溯，只阻断存量的趋势和分位，增速不受影响',async()=>{
  const {db,path}=fixture()
  function row(period:string,vintage:string,value:number,knownAt:string):Release {
    const current=vintage==='current'
    return {period,vintage,family:'CN-AFRE',url:'https://example.org/'+vintage,zone:'Asia/Shanghai',
      plannedAt:null,releasedAt:null,firstSeenAt:knownAt,knownAt,timeBasis:'retrieval',sourceId:'pbc',
      locator:current?'年表与原稿差异待核':'原稿',
      observations:[{indicatorId:'cn.afre.stock',period,value,previous:null,before:current?101:null},
        {indicatorId:'cn.afre.stock.yoy',period,value:2,previous:null,before:null}]}
  }
  recordRelease(db,row('2026-05','release',100,early))
  recordRelease(db,row('2026-06','current',102,at))
  recordRelease(db,row('2026-06','release',101,early))
  recordRelease(db,row('2026-07','release',103,at))
  const report=historySeries(db,'cn.afre.stock','2026-05','2026-07',now)!
  expect(report.summary.sourceConflicts).toEqual(['2026-06'])
  expect(report.periods[1].versions.map(p=>[p.value,p.selected])).toEqual([[102,true],[101,false]])
  expect(observationAt(db,'cn.afre.stock','2026-06',early)?.observation.value).toBe(101)
  for (const kind of ['trend','percentile']) {
    expect(calculate(db,kind+'.cn.afre.stock','2026-07',now,3)).toMatchObject({value:null,reason:'source_conflict'})
    expect(calculate(db,kind+'.cn.afre.stock.yoy','2026-07',now,3).value).not.toBeNull()
  }
  const app=buildApi(path)
  try {
    const response=await app.inject({url:'/api/observations/cn.afre.stock?period=2026-06&asOf='+now})
    expect(response.json()).toMatchObject({warning:'source_conflict',observation:{value:102}})
    const old=await app.inject({url:'/api/observations/cn.afre.stock?period=2026-06&asOf='+early})
    expect(old.json()).not.toHaveProperty('warning')
  }finally{await app.close()}
})

it('历史摘表和核对转载优先级低于首发，修订不会被倒序补录的初报替代',()=>{
  const {db}=fixture()
  const entry=(period:string,vintage:string,value:number,knownAt:string):Release=>({
    period, vintage,family:'CN-GDP',sourceId:'nbs',url:'https://example.org/gdp', locator:'季调',
    knownAt,firstSeenAt:knownAt,plannedAt:null,releasedAt:null,timeBasis:'retrieval',zone:'Asia/Shanghai',
    observations:[{indicatorId:'cn.gdp.qoq',period,value,previous:null,before:null}],
  })
  for(const row of [entry('2025-Q3','historical.2025-Q4',1,now),entry('2025-Q3','initial',0,early),
    entry('2025-Q4','initial',3,now),entry('2025-Q4','revised.2026-Q3',2,at)]) recordRelease(db,row)
  expect(historySeries(db,'cn.gdp.qoq','2025-08','2025-11',now)?.periods.map(p=>p.period)).toEqual(['2025-Q3'])
  expect(observationWindow(db,'cn.gdp.qoq','2025-Q4',now,2).map(r=>r?.observation.value)).toEqual([0,2])
  expect(observationAt(db,'cn.gdp.qoq','2025-Q4',early)).toBeUndefined()
})

it('续请按独立统计周计算首发，避免把同一周的修订记成新的一周',()=>{
  const {db}=fixture()
  for (const row of claimsSample)recordRelease(db,row)
  expect(historySeries(db,'us.claims.continuing','2026-03','2026-04',now)?.summary.firstReleasePeriods).toBe(2)
  expect(historySeries(db,'us.claims.initial','2026-03','2026-04',now)?.summary.firstReleasePeriods).toBe(2)
})

it('历史质量和版本接口与 CLI 一致，私有指数明细与无效参数隔离',async()=>{
  const {db,path}=fixture()
  const rows=ecbSample.map(r=>({...r,knownAt:at,firstSeenAt:at}))
  for(const row of rows)recordRelease(db,row)
  const audit=historyAudit(db,'2026-04','2026-04',now)
  expect(audit.totals).toMatchObject({indicators:111,multiple:2,noHistory:109})
  const id='fx.eurusd'
  const detail=historySeries(db,id,'2026-04','2026-04',now)!
  expect(detail.summary).toMatchObject({periods:3,internalGaps:[],calendar:'calendar',expected:20,covered:3})
  const app=buildApi(path)
  try{
    const url='?from=2026-04&to=2026-04&asOf='+now
    const get=(q:string)=>app.inject({url:'/api/history'+q})
    expect((await get(url)).json()).toEqual({dataset:'live',...audit})
    expect((await get('/'+id+url)).json()).toEqual({dataset:'live',...detail})
    expect((await get('/'+id+url.replace(now,early))).json().periods).toEqual([])
    for(const code of ['equity.sse','equity.csi300','candidate.metals.gold','toString']) {
      expect((await get('/'+code+url)).statusCode).toBe(404)
    }
    for (const bad of ['',url+'&from=2026-04',url.replace(now,'abc'),url.replace('2026-04','2026-05'),
      url.replace('2026-04','2026-03-01'),url.replace('2026-04','2020-01')]) {
      expect((await get(bad)).statusCode).toBe(400)
    }
    expect((await get('?from=9999-12&to=9999-12')).statusCode).toBe(200)
    const cli=JSON.parse(execFileSync(process.execPath,['server/collect.ts','history-series',path,id,'2026-04','2026-04',now],{encoding:'utf8'}))
    expect(cli).toEqual(detail)
  }finally{await app.close()}
})

it('模型工作簿和评述的同日精度差不形成修订，同源实际变更仍然留版',async()=>{
  const {appendEdition}=await import('../../server/collection/pipeline.ts')
  const {gdpNowArchiveUrl,gdpNowSample}=await import('../../server/collection/gdpNow.ts')
  const {db}=fixture()
  const initial=gdpNowSample[0]
  const next={...initial,url:gdpNowArchiveUrl,locator:'TrackingArchives',knownAt:at,firstSeenAt:at,
    observations:[{...initial.observations[0],value:1.5138}]}
  appendEdition(db,initial)
  expect(appendEdition(db,next)).toBeNull()
  expect(appendEdition(db,{...next,observations:[{...next.observations[0],value:1.7}]})).not.toBeNull()
  expect(appendEdition(db,{...next,knownAt:now,firstSeenAt:now,observations:[{...next.observations[0],value:1.701}]})).not.toBeNull()
  expect(observationAt(db,'us.gdpnow',initial.period,now)?.observation.value).toBe(1.701)
})

it('零售统计总体变化后禁止跨新旧样本比较，窗口可在新口径内重新计算',()=>{
  const {db}=fixture()
  for(const period of ['2025-03','2025-04','2025-05'])recordRelease(db,{
    period,vintage:'initial',sourceId:'census',family:'US-RETAIL',zone:'America/New_York',
    knownAt:at,firstSeenAt:at,plannedAt:null,releasedAt:null,locator:'control',timeBasis:'retrieval',url:'https://example.org/',
    observations:[{indicatorId:'us.retail.control',period,value:0,previous:null,before:null}],
  })
  expect(calculate(db,'trend.us.retail.control','2025-05',now,3)).toMatchObject({reason:'basis_mismatch'})
  expect(calculate(db,'percentile.us.retail.control','2025-05',now,2)).toMatchObject({value:100})
  expect(historySeries(db,'us.retail.control','2025-03','2025-05',now)?.summary.basisChanges).toEqual(['2025-04'])
})
