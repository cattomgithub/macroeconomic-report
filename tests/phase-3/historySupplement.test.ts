import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { openWriter } from '../../server/db.ts'
import { buildApi } from '../../server/api.ts'
import { observationAt, recordRelease } from '../../server/data/store.ts'
import type { Release } from '../../server/data/types.ts'
import { catalog, initializeCatalog } from '../../server/collection/catalog.ts'
import { calculate } from '../../server/collection/derived.ts'
import { hicpEvidence, reviewedHicp } from '../../server/collection/euroHistory.ts'
import { fetchEurostat } from '../../server/collection/eurostat.ts'
import { historySeries } from '../../server/collection/history.ts'
import { historyPlan } from '../../server/collection/historyFill.ts'
import { calendarDay, dailyContinuity } from '../../server/collection/historyCalendar.ts'
import { sessions } from '../../server/collection/historySessions.ts'
import { loanEstimate } from '../../server/collection/loanEstimates.ts'
import { collectBatch } from '../../server/collection/pipeline.ts'

const early = '2026-12-28T09:47:00.000Z'
const at = '2026-12-28T11:00:00.000Z'
const now = '2026-12-28T11:45:00.000Z'
beforeEach(()=>vi.useFakeTimers({toFake:['Date']}).setSystemTime(now))
afterEach(()=>vi.useRealTimers())

function fixture() {
  const dir=mkdtempSync(join(tmpdir(),'macro-supplement-'))
  const file=join(dir,'live.sqlite')
  const db=openWriter(file)
  initializeCatalog(db)
  onTestFinished(()=>{db.close();rmSync(dir,{recursive:true,force:true})})
  return {db,file}
}

function entry(id: string, period: string, value: number, vintage: string, knownAt = at): Release {
  const {family,sourceId}=catalog.find(i=>i.id===id)!
  return {family,period,vintage,knownAt,sourceId,zone:'UTC',timeBasis:'retrieval',plannedAt:null,
    releasedAt:null, firstSeenAt:knownAt,url:'https://example.invalid/',locator:'合成数据',
    observations:[{indicatorId:id,period,value,previous:null,before:null}]}
}

it('用同年相邻累计额，保留两种原始末位、转载链接和较晚核验时刻，不跨年或提前展示',()=>{
  const instant='2026-12-28T10:45:00.968Z'
  const id='cn.loans.enterprise'
  expect(loanEstimate(id,'2025-02','2026-12-28T10:45:00.967Z')).toBeNull()
  const value=loanEstimate(id,'2025-02',instant)
  expect(value).toMatchObject({knownAt:instant,official:false,value:5400,unit:'亿元',
    prior:{period:'2025-01',value:3.46,stepYi:100,decimals:2,releasedAt:null},
    current:{period:'2025-02',value:4,unit:'万亿元',decimals:0,stepYi:10000}})
  expect(value?.prior.reprintUrl).toContain('suzhou.gov.cn')
  expect(loanEstimate('cn.loans.households','2026-11',now)?.value).toBe(-1157)
  expect(loanEstimate('cn.loans.households','2024-06',now)?.value).toBe(3202)
  for (const month of ['2023-12','2025-01','2026-01','2026-12','2025-13']) {
    expect(loanEstimate(id,month,now)).toBeNull()
  }
  expect(loanEstimate('cn.loans.rmb.stock','2026-03',now)).toBeNull()
})

it('三个贷款指标各有 32 个独立估算，单月查询可看前月输入，正式观测、覆盖和计算不读取估算',async()=>{
  const {db,file}=fixture()
  for(const id of ['cn.loans.rmb','cn.loans.households','cn.loans.enterprise']){
    const series=historySeries(db,id,'2024-01','2026-12',now)!
    expect(series.estimates).toHaveLength(32)
    expect(series.summary).toMatchObject({periods:0,covered:0,expected:35,firstReleasePeriods:0})
    expect(series.periods).toEqual([])
    expect(historySeries(db,id,'2024-01','2026-12',early)?.estimates).toEqual([])
    expect(calculate(db,'trend.'+id,'2025-02',now,2)).toEqual({value:null,reason:'missing_input'})
    expect(calculate(db,'percentile.'+id,'2025-02',now,2)).toEqual({value:null,reason:'missing_input'})
  }
  const app=buildApi(file)
  try {
    const query='/api/history/cn.loans.rmb?from=2025-02&to=2025-02'
    const response=await app.inject({url:query})
    expect(response.json()).toMatchObject({periods:[],estimates:[{period:'2025-02',value:10100,prior:{period:'2025-01'}}]})
    expect((await app.inject({url:'/api/observations/cn.loans.rmb?period=2025-02'})).statusCode).toBe(404)
    recordRelease(db,entry('cn.loans.rmb','2025-02',10200,'release'))
    expect((await app.inject({url:query})).json()).toMatchObject({estimates:[],summary:{covered:1}})
  } finally { await app.close() }
})

it('HICP 双地区复核只在核验后展示，历史冲突证据可查，定日原稿保留原可知时间',()=>{
  const periods=Array.from({length:11},(_,i)=>'2026-'+String(i+1).padStart(2,'0'))
  const checks=periods.map(p=>hicpEvidence(p,now)!)
  expect(checks.every(c=>c.area==='EA' && !c.firstTable.conflicts.length)).toBe(true)
  expect(checks.flatMap(c=>c.currentTable.differences)).toHaveLength(2)
  const cross=checks.flatMap(c=>'fixedComposition' in c ? [c.fixedComposition] : [])
  expect(cross.flatMap(c=>c.firstTableDifferences)).toHaveLength(13)
  expect(cross.flatMap(c=>c.currentTableDifferences)).toHaveLength(4)
  expect(hicpEvidence('2026-07',early)).toMatchObject({area:'EA21',
    currentTable:{differences:[{status:'unresolved_conflict'}]}})
  expect(reviewedHicp('hicp','2026-07',now)).toEqual(reviewedHicp('hicp','2026-07',early))
})

it('固定 21 国不再充作 EA，旧的成功任务不能跳过新口径，重读旧表不挤掉 EA，不计伪修订',async()=>{
  const {db,file}=fixture()
  const id='ea.hicp.yoy', period='2026-07'
  const old=entry(id,period,3,'current',early)
  recordRelease(db,entry(id,'2026-06',2.8,'current',early))
  await collectBatch(db,'hicp',period,'legacy:history',async()=>[old])
  // Simulate a successful checkpoint from the previous geography.
  db.prepare("UPDATE collection_runs SET status='ok' WHERE feed='hicp'").run()
  expect(historyPlan(db,'hicp',period,period).completed).toEqual([])
  const ea=entry(id,period,2.9,'current.ea')
  const read=async()=>[...reviewedHicp('hicp',period,now),ea]
  expect(await collectBatch(db,'hicp',period,'new:history',read)).toMatchObject({status:'ok',inserted:3})
  expect(await collectBatch(db,'hicp',period,'repeat:history',read)).toMatchObject({status:'ok',unchanged:3})
  expect(historyPlan(db,'hicp',period,period).completed).toEqual([period])
  recordRelease(db,{...old,vintage:'current.v42',firstSeenAt:now,knownAt:now})
  expect(observationAt(db,id,period,early)?.observation.value).toBe(3)
  expect(observationAt(db,id,period,now)?.observation).toMatchObject({value:2.9,before:null})
  expect(calculate(db,'trend.'+id,period,early,2)).toEqual({value:null,reason:'source_conflict'})
  expect(calculate(db,'trend.'+id,period,at,2)).toEqual({value:null,reason:'basis_mismatch'})
  recordRelease(db,entry(id,'2026-06',2.8,'current.ea'))
  expect(calculate(db,'trend.'+id,period,now,2)).toMatchObject({value:0.1})
  const app=buildApi(file)
  try {
    const obs='/api/observations/'+id+'?period='+period
    expect((await app.inject({url:obs+'&asOf='+early})).json()).toMatchObject({warning:'source_conflict',
      indicator:{basis:'EA21 固定 21 国，全部项目同比'}})
    const result=(await app.inject({url:obs})).json()
    expect(result.indicator.basis).toBe('EA 变动成员，全部项目同比')
    expect(result.warning).toBeUndefined()
  } finally { await app.close() }
})

it('EA 现值抓取遇到错误的地区轴即拒收，不能只替换显示文案',async()=>{
  const index=(key:string)=>({category:{index:{[key]:0}}})
  for(const feed of ['hicp','eu-prices'] as const){
    const response={version:'2.0',class:'dataset',source:'ESTAT',extension:{id:'PRC_HICP_MINR',agencyId:'ESTAT'},
      updated:'2026-12-17T11:00:00+0100',id:['freq','unit','geo','coicop18','time'],size:[1,1,1,1,1],
      dimension:{freq:index('M'),unit:index('RCH_A'),geo:index('EA21'),time:index('2026-07'),
        coicop18:index(feed==='hicp'?'TOTAL':'NRG')},value:[3]}
    const request=vi.fn<typeof fetch>(async()=>Response.json(response))
    await expect(fetchEurostat('2026-07',request,feed)).rejects.toThrow('check_manually')
    expect(new URL(String(request.mock.calls[0][0])).searchParams.getAll('geo')).toEqual(['EA'])
  }
})

it('欧洲债券分别检查瑞典营业日和意大利交易日，结算日、停报与普通空行不能混用',()=>{
  const {db}=fixture()
  for(const day of ['2024-06-06','2025-06-20','2026-01-06','2026-05-14']){
    expect(calendarDay('EU-BONDS',day)).toBe('closed')
    expect(calendarDay('IT-BONDS',day)).toBe('expected')
  }
  expect(calendarDay('IT-BONDS','2024-12-23')).toBe('expected')
  expect(calendarDay('IT-BONDS','2025-08-15')).toBe('expected')
  expect(calendarDay('IT-BONDS','2025-12-24')).toBe('closed')
  expect(calendarDay('ECB-FX','2025-12-24')).toBe('expected')
  expect(sessions(db,'IT-BONDS','2026-12',now)?.expected).toHaveLength(0)
  expect(dailyContinuity('IT-BONDS',['2025-08-14','2025-08-18'])).toBe('incomplete_window')
  expect(dailyContinuity('EU-BONDS',['2025-06-19','2025-06-23'])).toBe('calendar_checked')
  expect(dailyContinuity('EU-BONDS',['2023-12-29','2024-01-02'])).toBe('observed_only')
  for(const [family,totals] of [['EU-BONDS',[251,249,251]],['IT-BONDS',[254,253,254]]] as const){
    for (const [i,count] of totals.entries()){
      const days=Array.from({length:12},(_,m)=>sessions(db,family,(2024+i)+'-'+String(m+1).padStart(2,'0'),
        '2027-02-01T00:00:00.000Z')!.expected)
      expect(days.flat()).toHaveLength(count)
    }
  }
})

it('日方初报和二报横跨换基，按窗口中实际可见版判断，单季不同版分别标示',()=>{
  const {db}=fixture(),id='jp.gdp.qoq'
  recordRelease(db,entry(id,'2025-Q2',1,'second',early))
  recordRelease(db,entry(id,'2025-Q3',2,'first',early))
  recordRelease(db,entry(id,'2025-Q3',3,'second',at))
  recordRelease(db,entry(id,'2025-Q4',4,'first',now))
  expect(calculate(db,'trend.'+id,'2025-Q3',early,2)).toMatchObject({value:1})
  expect(calculate(db,'trend.'+id,'2025-Q3',at,2)).toMatchObject({value:null,reason:'basis_mismatch'})
  expect(calculate(db,'trend.'+id,'2025-Q4',now,2)).toMatchObject({value:1})
  const result=historySeries(db,id,'2025-04','2025-12',now)!
  expect(result.summary.basisChanges).toEqual(['2025-Q3'])
  expect(result.periods[1].versions.map(r=>r.basis)).toEqual(['2020 年基准，季调环比','2015 年基准，季调环比'])
  expect(result.periods[1].availability).toMatchObject({earliestKnownAt:early,original:{knownAt:early,releasedAt:null}})
})

it('停发周的单表补录不能标记为完成，普通周、错误日期和伪造来源不可借道补录',async()=>{
  const {db}=fixture()
  const current=entry('us.claims.initial','2025-10-04',231000,'current')
  current.url='https://oui.doleta.gov/unemploy/wkclaims/report.asp'
  current.observations.push({indicatorId:'us.claims.continuing',period:'2025-09-27',value:1900000,previous:null,before:null})
  const run=(sample:Release,key:string)=>collectBatch(db,'claims',sample.period.slice(0,7),key,async()=>[sample])
  const partial=await run(current,'one:history')
  expect(partial.status).toBe('partial')
  expect(partial.issues).toContainEqual({period:current.period,code:'missing_archive'})
  expect(historyPlan(db,'claims','2025-10','2025-10').completed).toEqual([])
  for(const [i,invalid] of [
    {...current,url:'https://example.invalid/'},
    {...current,period:'2025-08-30'},
    {...current,observations:current.observations.map(o=>({...o,period:current.period}))},
    {...current,observations:current.observations.map(o=>({...o,before:0}))},
    {...current,vintage:'initial'},
  ].entries()) expect((await run(invalid,'bad'+i+':history')).status).toBe('failed')
  expect((await run(current,'not-history')).status).toBe('failed')
})

it('分母排除 M1 和宽口径基建生效前的月份，旧经济运行表缺项仍按当时口径检查',async()=>{
  const {db}=fixture()
  for(const id of ['cn.m1.yoy','cn.investment.infrastructure_broad']){
    expect(historySeries(db,id,'2024-01','2024-12',now)?.summary.expected).toBe(0)
  }
  const period='2024-04'
  const row=entry('cn.industrial_output',period,0,'release')
  row.observations=catalog.filter(i=>i.family==='CN-ACTIVITY'&&i.id!=='cn.investment.infrastructure_broad')
    .map(i=>({indicatorId:i.id,period,value:0,previous:null,before:null}))
  const result=await collectBatch(db,'cn-activity',period,'month:history',async()=>[row])
  expect(result.status).toBe('ok')
  const bad=await collectBatch(db,'cn-activity',period,'missing:history',async()=>[
    {...row,vintage:'release2',observations:row.observations.slice(1)}])
  expect(bad.issues.map(i=>i.indicatorId)).toEqual([row.observations[0].indicatorId])
})

it('旧任务成功也重新检查近期找到的社融定日稿、日本贸易中间稿、中国 GDP 历史表',async()=>{
  for(const [feed,id,period,prior,missing] of [
    ['pbc','cn.afre.stock','2025-03',['current'],'release'],
    ['jp-trade','jp.exports.yoy','2026-02',['initial','full'],'second'],
    ['cn-gdp','cn.gdp.qoq','2025-Q4',['initial'],'revised.2026-Q3'],
  ] as const){
    const {db}=fixture()
    const rows=prior.map(v=>entry(id,period,1,v))
    await collectBatch(db,feed,period,'legacy:history',async()=>rows)
    db.prepare("UPDATE collection_runs SET status='ok' WHERE feed=?").run(feed)
    expect(historyPlan(db,feed,period,period).tasks).toEqual([{feed,target:period}])
    recordRelease(db,entry(id,period,2,missing))
    expect(historyPlan(db,feed,period,period).completed).toEqual([period])
  }
})

it('中国 GDP 仅取到首报时保留观测并记分区未完成，补到同值后期表才允许续采跳过',async()=>{
  const {db}=fixture(),period='2024-Q4'
  const row=entry('cn.gdp.qoq',period,1,'initial')
  row.observations.push({indicatorId:'cn.gdp.yoy',value:2,period,previous:null,before:null})
  const run=async (slot:string,rows:Release[])=>collectBatch(db,'cn-gdp',period,slot+':history',async()=>rows)
  expect(await run('first',[row])).toMatchObject({
    status:'partial',issues:[{period,code:'missing_edition_table_2026_q3'}]})
  expect(historyPlan(db,'cn-gdp',period,period).completed).toEqual([])
  vi.advanceTimersByTime(16*60_000)
  expect(await run('both',[row,{...row,vintage:'historical.2026-Q3'}])).toMatchObject({
    status:'ok',inserted:1,unchanged:1})
  expect(historyPlan(db,'cn-gdp',period,period).completed).toEqual([period])
})
