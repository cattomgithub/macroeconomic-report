import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { buildApi } from '../../server/api.ts'
import { openWriter } from '../../server/db.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { archiveBatch } from '../../server/collection/commercial/archive.ts'
import { goldCalendar } from '../../server/collection/commercial/goldCalendar.ts'
import { marketDay, marketChecks, pmiChecks } from '../../server/collection/commercial/review.ts'
import { collectCommercial } from '../../server/collection/commercial/run.ts'
import { windReceipt, validWindAction } from '../../server/collection/commercial/wind.ts'
import { ismSeries } from '../../server/collection/commercial/windCatalog.ts'
import type { Receipt } from '../../server/collection/commercial/types.ts'
import { calculate } from '../../server/collection/derived.ts'

const early = '2026-12-28T08:49:59.999Z'
const received = '2026-12-28T08:50:00.000Z'
const start = '2026-12-18', end = '2026-12-24'
const metals = ['edb',start,end,'metals']
const oil = ['settlement',start,end,'clg27']
const ism = ['edb','2026-02-28','2026-03-31','ism']
const run = (body: unknown) => vi.fn(async (_args:string[]) => ({code:0,stdout:JSON.stringify(body)}))
const copper = {meta:{code:'S0029751',name:'现货结算价:LME铜',freq:'日',source:'伦敦金属交易所',
  currency:'美元',unit:'美元/吨'},date:['20261221','20261224'],value:[23451,25431]}
const gold = {meta:{code:'S0031645',name:'伦敦贵金属现货基准价格:黄金:美元:下午3点',freq:'日',source:'根据新闻整理',
  currency:'美元',unit:'美元/金衡盎司'},date:['20261221','20261222','20261224'],value:[12345,15432,13452]}
const future = {windCode:'CLG27E.NYM',securityName:'WTI原油2702',tradeCurrency:'USD',startDate:start,endDate:end,
  hasMore:false,dates:['20261221','20261222'],series:{'结算价(元)':['-101.0101','0'],'收盘价(元)':[13357,13557]}}
const survey = () => ismSeries.map(([,code,name,source])=>({meta:{code,name,source,freq:'月'},
  date:['20260331','20260228'],value:[41.23456,94.12345]}))

beforeEach(() => {
  vi.useFakeTimers({toFake:['Date']})
  vi.setSystemTime(new Date('2027-03-01T05:00:00.000Z'))
})
afterEach(() => { vi.useRealTimers() })

function fixture() {
  const dir = mkdtempSync(join(tmpdir(),'p2-review-'))
  const path = join(dir,'sample.sqlite'), db = openWriter(path)
  initializeCatalog(db)
  onTestFinished(()=>{db.close();rmSync(dir,{recursive:true,force:true})})
  const save = (r:Receipt) => archiveBatch(db,{receipt:{...r,receivedAt:received}})
  return {db,path,save}
}

it('黄金下午场按伦敦日历独立判断，排除双休日、停发、上午场和未知年份',()=>{
  const reviewed = '2026-12-28T08:55:08.000Z'
  for (const day of ['2026-12-24','2026-12-31','2027-12-31']) {
    expect(goldCalendar(day,reviewed).status).toBe('no_pm')
  }
  for (const day of ['2026-12-25','2026-12-26','2026-12-28','2027-01-01','2027-03-26','2027-12-24','2027-12-27']) {
    expect(goldCalendar(day,reviewed).status).toBe('no_auction')
  }
  expect(goldCalendar('2026-12-23',received).status).toBe('scheduled')
  expect(goldCalendar('2028-01-03',received).status).toBe('unknown')
  expect(goldCalendar('2026-12-24','2026-12-28T08:49:06.999Z').status).toBe('unknown')
  expect(goldCalendar('2027-12-24','2026-12-28T08:55:07.999Z').status).toBe('unknown')
  expect(()=>goldCalendar('2026-02-29',received)).toThrow()
})

it('只保留旧回执的核验日期，不再配对金铜或返回比值', async()=>{
  const {db,save}=fixture()
  const invoke=run({metrics:[copper,gold]})
  const result=await windReceipt(metals,invoke)
  expect(invoke).toHaveBeenCalledExactlyOnceWith(['scripts/cli.mjs','call','economic_get_indicator_series',
    JSON.stringify({metricCodes:['S0031645','S0029751'],startDate:start,endDate:end})])
  expect(result.outcome).toBe('ok')
  save(result)
  const previous = marketChecks(db,start,end,'2026-12-28T08:15:00.000Z')
  expect(previous.series).toHaveLength(0)
  expect(previous.shipping).toHaveLength(0)
  expect(previous.frontMonths.products).toHaveLength(0)
  expect(previous.references).toHaveLength(0)
  expect(previous.frontMonths.status).toBe('not_known')
  expect(marketChecks(db,start,end,early).series).toEqual([])
  const report=marketChecks(db,start,end,received)
  expect(report).not.toHaveProperty('copperGold')
  expect(report.series.find(s=>s.target==='metals.gold')?.dates).toEqual(['2026-12-21','2026-12-22','2026-12-24'])
  expect(marketDay(db,'2026-12-21',received).rows.find(r=>r.id==='metals.gold')).toBeUndefined()
  expect(calculate(db,'metals.copper_gold','2026-12-21',received)).toMatchObject({value:null})
  expect(JSON.stringify([result,report])).not.toMatch(/12345|23451|15432|13452|"value":/)
  const bad=structuredClone(result)
  bad.checks![1].metric='metals.gold'
  expect(()=>save(bad)).toThrow('invalid_commercial_record')
})

it('不接收上午场、其他币种、单位和不明来源的黄金，禁止将报价写到回执',async()=>{
  for(const patch of [{code:'Y2077418'},{name:'伦敦上午定盘'},{currency:'欧元'},{unit:'元/克'},{source:'unknown'}]) {
    const data={metrics:[{...gold,meta:{...gold.meta,...patch}}]}
    expect((await windReceipt(metals,run(data))).outcome).toBe('invalid')
  }
})

it('WTI 只取指定交割月结算，识别换月前后与停发冲突，活跃和单月序列互不替代',async()=>{
  const {db,save}=fixture()
  const invoke=run(future)
  const result=await windReceipt(oil,invoke)
  expect(invoke).toHaveBeenCalledExactlyOnceWith(['scripts/cli.mjs','call','securities_get_trend',
    JSON.stringify({windCode:'CLG27E.NYM',startDate:start,endDate:end})])
  expect(result).toMatchObject({outcome:'ok',checks:[{kind:'settlement',count:2}]})
  save(result)
  expect(marketChecks(db,start,end,early).contractChecks).toHaveLength(0)
  const report=marketChecks(db,start,end,received)
  expect(report.contractChecks).toMatchObject([
    {day:'2026-12-21',expectedContract:'CLF27',rolling:null,specific:{alignment:'other_month'}},
    {day:'2026-12-22',expectedContract:'CLG27',rolling:null,specific:{alignment:'front_month'}},
  ])
  expect(report.series.find(s=>s.target==='oil.wti')).toBeUndefined()
  expect(report.frontMonths.products.map(p=>p.target)).toEqual(['oil.wti'])
  const holiday='2026-12-25'
  save(await windReceipt(['settlement',holiday,holiday,'clg27'],run({...future,startDate:holiday,endDate:holiday,
    dates:['20261225'],series:{'结算价(元)':['55']}})))
  expect(marketChecks(db,holiday,holiday,received).contractChecks[0]).toMatchObject({
    excluded:'no_settlement',specific:{alignment:'calendar_conflict'},
  })
  expect(JSON.stringify(report)).not.toMatch(/101\.0101|13357|13557|"value":/)
  expect(marketDay(db,'2026-12-22',received).rows.find(r=>r.id==='oil.wti')).toBeUndefined()
  expect(()=>save({...result,action:'move:'+start+':'+end})).toThrow()
})

it('拒绝同名不同代码、错交割月、错币、收盘、空值和不完整分页',async()=>{
  for (const patch of [{windCode:'CLG27.NYM'},{windCode:'MCLG27.NYM'},{securityName:'WTI原油2701'},
    {tradeCurrency:'CNY'},{hasMore:true},{startDate:'2026-12-10'},{series:{'收盘价(元)':[1,2]}},
    {series:{'结算价(元)':[null,'2']}},{series:{'结算价(元)':['',0]}}]) {
    expect((await windReceipt(oil,run({...future,...patch}))).outcome).toBe('invalid')
  }
  const invoke=run(future)
  for (const args of [oil.slice(0,3),[...oil,'x'],['settlement',start,end,'clg27e.nym'],
    ['settlement','2026-11-30','2026-12-01','clg27'],['settlement','2026-12-17',end,'clg27']]) {
    expect((await windReceipt(args,invoke)).calls).toBe(0)
  }
  expect(invoke).not.toHaveBeenCalled()
})

it('ISM 编制方原稿与月度候选按各自截点呈现，CLI 及 HTTP 同口径，日频视图不含月值',async()=>{
  const {db,path,save}=fixture()
  const receipt=await windReceipt(ism,run({metrics:survey()}))
  expect(receipt.outcome).toBe('ok')
  expect(save(receipt).repeated).toBe(false)
  expect(save(receipt).repeated).toBe(true)
  const app=buildApi(path)
  try {
    for (const month of ['2026-02','2026-03']) {
      expect(pmiChecks(db,month,early)).toMatchObject({documents:18,vendorTargets:0})
      const result=pmiChecks(db,month,received)
      expect(result).toMatchObject({vendorTargets:8,checkedTargets:20,documents:18})
      for (const row of result.rows) {
        if (row.id.startsWith('us.ism.')) expect(row.vendorCheck).toMatchObject({
          unit:null, vintage:null, periodEnd:month+(month.endsWith('02')?'-28':'-31'), status:'candidate_only',
        })
        else expect(row.vendorCheck).toBeNull()
      }
      const resp=await app.inject({url:'/api/pmi-checks?period='+month+'&asOf='+received})
      expect(resp.json()).toEqual({dataset:'live',...result})
      expect(resp.body).not.toMatch(/41\.23456|94\.12345|"value":/)
    }
    const stdout=execFileSync(process.execPath,['server/collect.ts','pmi-checks',path,'2026-02',received],{encoding:'utf8'})
    expect(JSON.parse(stdout)).toEqual(pmiChecks(db,'2026-02',received))
    expect(marketDay(db,ism[1],received).rows.some(row => row.id.startsWith('us.ism.'))).toBe(false)
    expect(pmiChecks(db,'2026-04',received)).toMatchObject({documents:0,vendorTargets:0})
    for (const qs of ['', 'period=2026-2','period=2026-Q1','period=2026-02-28','period=2026-00',
      'period=2026-03&period=2026-02','period=2026-03&asOf=invalid']) {
      expect((await app.inject({url:'/api/pmi-checks?'+qs})).statusCode).toBe(400)
    }
    for (const table of ['observations','releases','derived_values']) {
      expect(db.prepare('SELECT count(*) AS n FROM '+table).get()?.n).toBe(0)
    }
  } finally { await app.close() }
})

it('仅接纳连续最多两个月末，漏期标部分，环比、异常单位、非月末、越界与伪造完整回执均拒绝',async()=>{
  const {save}=fixture()
  expect(validWindAction(ism)).toBe(true)
  expect(validWindAction(['edb',ism[1],ism[1],'ism'])).toBe(true)
  for(const args of [['edb',ism[1],ism[2],'cn'],['edb','2026-02-27',ism[2],'ism'],
    ['edb','2026-01-31',ism[2],'ism'],['move',ism[1],ism[2],'ism']]) expect(validWindAction(args)).toBe(false)
  const rows=survey()
  const row=rows[0]
  const single=(sample:unknown)=>windReceipt(ism,run({metrics:[sample]}))
  for(const patch of [{unit:'%'},{freq:'日'},{name:row.meta.name+':环比'},{code:'W0002570'}]) {
    expect((await single({...row,meta:{...row.meta,...patch}})).outcome).toBe('invalid')
  }
  for(const value of [[101,12],[null,20],['3',2],[-0.1,1]]) expect((await single({...row,value})).outcome).toBe('invalid')
  expect((await single({...row,date:['20260315','20260228']})).outcome).toBe('invalid')
  const partial=await windReceipt(ism,run({metrics:[{...row,date:['20260228'],value:[10]},...rows.slice(1)]}))
  expect(partial.outcome).toBe('partial')
  expect(()=>save({...partial,outcome:'ok'})).toThrow()
  const edited=structuredClone(partial)
  edited.checks![0].first=edited.checks![0].last=edited.checks![0].points![0].day='2026-03-15'
  expect(()=>save(edited)).toThrow()
  save(partial)
})

it('富途稀疏日线保留准确的已结束日期，旧指纹不能绕过字段限制',()=>{
  const {db,save}=fixture()
  const receipt:Receipt={provider:'futu',action:'daily:equity.sse',outcome:'partial',receivedAt:received,calls:1,checks:[{
    metric:'equity.sse',symbol:'SH.000001',kind:'daily',count:3,first:start,last:end,delay:'unknown',note:'prior_local_days',
    points:[start,'2026-12-21',end].map(day=>({day})),
  }]}
  save(receipt)
  for (const day of ['2026-12-21','2026-12-22']) {
    const checks=marketDay(db,day,received).rows.find(c=>c.id==='equity.sse')!.checks
    expect(checks).toHaveLength(day.endsWith('21') ? 1 : 0)
  }
  expect(()=>save({...receipt,outcome:'ok'})).toThrow('invalid_commercial_record')
  for (const note of ['permission_denied','missing']) {
    expect(()=>save({...receipt,checks:[{...receipt.checks![0],note}]})).toThrow('invalid_commercial_record')
  }
  Object.assign(receipt.checks![0].points![0],{price:1234})
  expect(()=>save(receipt)).toThrow('invalid_commercial_record')
})

it('同一北京时间日期再次读取富途前检查权限停用记录',async()=>{
  const {db}=fixture()
  const reader=vi.fn(async()=>({receipt:{provider:'futu',action:'daily:equity.sse',receivedAt:new Date().toISOString(),
    outcome:'permission',calls:1} as Receipt}))
  expect(await collectCommercial(db,'futu',['cts4','daily','equity.sse'],reader)).toMatchObject({outcome:'permission'})
  expect(await collectCommercial(db,'futu',['cts4','snapshot','equity.csi300'],reader)).toMatchObject({reason:'source_paused'})
  expect(reader).toHaveBeenCalledOnce()
})
