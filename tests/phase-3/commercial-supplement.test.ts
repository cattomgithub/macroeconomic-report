import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { buildApi } from '../../server/api.ts'
import { openWriter } from '../../server/db.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { calculate } from '../../server/collection/derived.ts'
import { coverage, summarize } from '../../server/collection/coverage.ts'
import { archiveBatch } from '../../server/collection/commercial/archive.ts'
import { marketChecks, marketDay, validReviewRange } from '../../server/collection/commercial/review.ts'
import { windReceipt, validWindAction } from '../../server/collection/commercial/wind.ts'
import { details } from '../../server/collection/commercial/windCatalog.ts'
import { collectCommercial } from '../../server/collection/commercial/run.ts'

const start = '2025-04-03', end = '2025-04-09'
const received = '2025-04-10T08:00:00.000Z', early = '2025-04-10T07:59:59.999Z'
const args = ['edb',start,end,'supplement']
const moveArgs = ['move',start,end]
const run = (data: unknown) => vi.fn(async (_args: string[]) => ({code:0, stdout: JSON.stringify(data)}))

function fixture() {
  const dir = mkdtempSync(join(tmpdir(),'p2-supplement-'))
  const file = join(dir,'db.sqlite')
  const db = openWriter(file)
  initializeCatalog(db)
  onTestFinished(() => { db.close(); rmSync(dir,{recursive:true,force:true}) })
  return {db,file}
}

function sample() {
  const tags = [
    ['G1139859','美国:BofA高收益债指数期权调整利差','根据新闻整理','%','日'],
    ['S0031550','波罗的海干散货指数(BDI)','根据新闻整理',undefined,'日'],
    ['S0114089','中国:上海出口集装箱运价指数:综合指数','根据新闻整理','2009年10月16日=1000','周'],
    ['U7437067','世界集装箱运价指数:综合指数','根据新闻整理','美元/标准箱','周','美元'],
    ['S0254694','期货结算价(活跃合约):IPE布油','ICE','美元/桶','日','美元'],
    ['S0180938','期货结算价(活跃合约):NYMEX轻质原油','NYMEX','美元/桶','日','美元'],
    ['S0180946','期货结算价(活跃合约):COMEX铜','纽约金属交易所','美元/磅','日','美元'],
    ['U0382514','期货结算价(连续):ICE荷兰TTF天然气','ICE','欧元/兆瓦时','日','欧元'],
  ]
  return tags.map(([code,name,source,unit,freq,currency])=>{
    const date = freq === '日' ? ['20250403','20250404','20250407','20250408','20250409'] :
      code === 'U7437067' ? ['20250403'] : ['20250404']
    return {meta:{code,name,source,unit,freq,currency},date,value:date.map(()=>45678.123),body:'PRIVATE'}
  })
}

const move = {windCode:'MOVE.GI',securityName:'美林MOVE指数',hasMore:false,
  dates:['20250402','20250403','20250407'],series:{'收盘价(元)':['1234.56','45678.123',32456.789]},
  message:'PRIVATE'}

it('按固定分组一次查询，不请求币种或频率转换，保留真实日期和待核口径', async () => {
  const metrics = sample()
  for (const [group,selected] of [['credit',metrics.slice(0,1)],['shipping',metrics.slice(1,4)],
    ['commodities',metrics.slice(4)],['supplement',metrics]] as const) {
    const invoke = run({metrics:[...selected].reverse()})
    const receipt = await windReceipt(['edb',start,end,group],invoke)
    expect(invoke).toHaveBeenCalledExactlyOnceWith(['scripts/cli.mjs','call','economic_get_indicator_series',
      JSON.stringify({metricCodes:selected.map(s=>s.meta.code),startDate:start,endDate:end})])
    expect(receipt.outcome).toBe('ok')
    expect(receipt.checks).toHaveLength(selected.length)
    for(const c of receipt.checks!) {
      const d = details.get(c.metric)!
      expect(c.symbol).toBe(d.symbol)
      expect(c.count).toBe(d.frequency === '日' ? 5 : 1)
      expect(c.metric.startsWith('candidate.')).toBe(d.candidate)
      expect(c.points).toHaveLength(c.count)
    }
    expect(JSON.stringify(receipt)).not.toMatch(/45678|PRIVATE|value|body/)
  }
  for (const id of ['MOVE.GI','G1139859','constructor','__proto__','arbitrary']) {
    expect(validWindAction(['edb',start,end,id])).toBe(false)
    expect(validWindAction([...moveArgs,id])).toBe(false)
  }
})

it('WCI 标准箱、SCFI 综合基期、活跃合约、连续合约、计价单位不能自动映射到其他字段', async () => {
  const corrupt: [number,Record<string,string>][] = [
    [0,{name:'美国:BofA高收益债指数期权调整利差:BB级'}],[0,{unit:'基点'}],[1,{source:'其他'}],
    [2,{freq:'日'}],[2,{unit:'点'}],[2,{name:'中国:上海出口集装箱结算运价指数:欧洲航线'}],
    [3,{unit:'美元/40英尺箱'}],[3,{name:'世界集装箱运价指数:综合指数:同比'}],
    [4,{name:'期货结算价(近月合约):IPE布油'}],[5,{source:'ICE'}],[6,{unit:'美分/磅'}],
    [7,{currency:'美元'}],[7,{name:'期货结算价(活跃合约):ICE荷兰TTF天然气'}],
  ]
  for(const [i,patch] of corrupt) {
    const metrics = sample()
    Object.assign(metrics[i].meta,patch)
    const res = await windReceipt(args,run({metrics}))
    expect(res.outcome).toBe('partial')
    expect(res.checks!.some(c=>c.symbol===metrics[i].meta.code)).toBe(false)
  }
})

it('能源结算可为零或负，空白、字符串、无穷大以及负铜价均拒绝', async () => {
  const oil = sample()[5]
  oil.value[0] = -10
  oil.value[1] = 0
  expect((await windReceipt(args,run({metrics:[oil]}))).checks?.[0].count).toBe(5)
  for(const value of [null,'',false,'0',Infinity]) {
    const bad = {...oil,value:[value,...oil.value.slice(1)]}
    expect((await windReceipt(args,run({metrics:[bad]}))).outcome).toBe('invalid')
  }
  const copper = sample()[6]
  copper.value[0] = -1
  expect((await windReceipt(args,run({metrics:[copper]}))).outcome).toBe('invalid')
})

it('MOVE 只认回显的指定代码、名称及收盘字段，过滤前置日期，拒绝分页、错期及模糊结果', async () => {
  const invoke = run(move)
  const result = await windReceipt(moveArgs,invoke)
  expect(invoke).toHaveBeenCalledExactlyOnceWith(['scripts/cli.mjs','call','securities_get_trend',
    JSON.stringify({windCode:'MOVE.GI',startDate:start,endDate:end})])
  expect(result).toMatchObject({outcome:'ok',checks:[{metric:'candidate.vol.move',note:'move_unit_unverified',
    first:start,last:'2025-04-07',count:2,points:[{day:start},{day:'2025-04-07'}]}]})
  expect(JSON.stringify(result)).not.toMatch(/PRIVATE|45678|32456|1234|收盘价/)
  for (const patch of [{windCode:'MOVE.O'},{securityName:'MOVE 3M'},{windCode:undefined},{hasMore:true},
    {dates:['20250402','20250403','20250403']},{dates:['20250402','20250403','20250410']},
    {series:{'开盘价(元)':[1,2,3]}},{series:{'收盘价(元)':[1,2]}},{series:{'收盘价(元)':[1,null,3]}}]) {
    expect((await windReceipt(moveArgs,run({...move,...patch}))).outcome).toBe('invalid')
  }
  expect((await windReceipt(moveArgs,run({...move,dates:[],series:{'收盘价(元)':[]}}))).outcome).toBe('empty')
  const rejected = run({...move,code:'PERMISSION_DENIED'})
  expect(await windReceipt(moveArgs,rejected)).toMatchObject({outcome:'permission',calls:1})
  expect(rejected).toHaveBeenCalledOnce()
})

it('仅两条境内指数按两位四舍五入，保留原值差异，边界差一分仍报冲突',async () => {
  const cn = ['edb',start,start,'cn']
  const local = () => ({id:1,value:100.01})
  const check = async (value:number) => windReceipt(cn,run({metrics:[
    ['M0020188','上证综合指数'],['M0020209','沪深300指数'],
  ].map(([code,name])=>({meta:{code,name,source:'上海证券交易所',unit:'点',freq:'日'},
    date:['20250403'],value:[value]}))}),local)
  expect((await check(100.005)).outcome).toBe('ok')
  expect((await check(100.01499)).checks![0]).toMatchObject({note:'sample_matches_at_two_decimals',
    points:[{comparison:'different',sameAtTwoDecimals:true}]})
  expect((await check(100.015)).outcome).toBe('partial')
  expect((await check(100.00499)).checks![1].note).toBe('sample_differs_from_local_closes')
  expect((await check(100.01)).checks![1].points).toEqual([{day:start,comparison:'equal',referenceId:1}])
  const lookup = vi.fn(local)
  await windReceipt(args,run({metrics:sample()}),lookup)
  expect(lookup).not.toHaveBeenCalled()
})

it('所有候选与正式观测隔离，按日和周精确列明，查询可复查但无报价', async () => {
  const {db,file} = fixture()
  const receipt = await windReceipt(args,run({metrics:sample()}))
  receipt.receivedAt = received
  archiveBatch(db,{receipt})
  const response = await windReceipt(moveArgs,run(move))
  response.receivedAt = received
  archiveBatch(db,{receipt:response})
  const report = marketChecks(db,start,end,received)
  expect(report.series.filter(c=>c.status==='candidate_only')).toHaveLength(7)
  expect(report.series.filter(c=>c.status==='checked_only')).toHaveLength(2)
  expect(report.series.reduce((sum,c)=>sum+c.dates.length,0)).toBe(34)
  expect(report.series.find(s=>s.target==='shipping.scfi')?.dates).toEqual(['2025-04-04'])
  expect(report.series.find(s=>s.target==='shipping.wci')?.dates).toEqual([start])
  expect(marketChecks(db,start,end,early).series).toHaveLength(0)
  const day = marketDay(db,start,received)
  expect(day.rows).toHaveLength(18)
  expect(day.rows.find(r=>r.id==='metals.copper_gold')).toBeUndefined()
  for (const {target} of details.values()) {
    expect(coverage.find(c=>c.id===target)).toBeUndefined()
    expect(day.rows.find(r=>r.id===target)).toBeUndefined()
  }
  expect(summarize(coverage).connected).toBe(111)
  for(const table of ['observations','derived_values','forecasts','releases']) {
    expect(db.prepare('SELECT count(*) AS n FROM '+table).get()?.n).toBe(0)
  }
  expect(calculate(db,'metals.copper_gold',start,received)).toMatchObject({value:null})
  const cli = JSON.parse(execFileSync(process.execPath,['server/collect.ts','market-checks',file,start,end,received],{encoding:'utf8'}))
  expect(cli).toEqual(report)
  const app=buildApi(file)
  try {
    const resp = await app.inject({url:'/api/market-checks?from='+start+'&to='+end+'&asOf='+received})
    expect(resp.json()).toEqual({dataset:'live',...report})
    expect(resp.body).not.toMatch(/PRIVATE|45678|32456|1234\.56|close_price|"value":/)
    for (const qs of ['', 'from=2025-04-03&to=2025-04-02','from=2025-04-03&to=2025-04-31',
      'from=2025-04-03&to=2025-04-04&asOf=unknown','from=2025-04-03&to=2025-05-04',
      'from=2025-04-03&from=2025-04-04&to=2025-04-05']) {
      expect((await app.inject({url:'/api/market-checks?'+qs})).statusCode).toBe(400)
    }
  } finally { await app.close() }
  expect(validReviewRange('2025-04-01','2025-05-01')).toBe(true)
})

it('禁止将借用的身份、未验证口径、错误动作或原始数值重放进候选核验',async ()=>{
  const {db}=fixture()
  const receipt=await windReceipt(args,run({metrics:sample()}))
  receipt.receivedAt=received
  for (const patch of [{metric:'oil.wti'},{note:'near_contract'},{symbol:'G1139859'},{points:undefined},{value:123}]) {
    const batch=structuredClone(receipt)
    Object.assign(batch.checks![5],patch)
    expect(()=>archiveBatch(db,{receipt:batch})).toThrow('invalid_commercial_record')
  }
  expect(()=>archiveBatch(db,{receipt:{...receipt,action:'move:'+start+':'+end}})).toThrow('invalid_commercial_record')
  expect(db.prepare('SELECT count(*) n FROM commercial_receipts').get()?.n).toBe(0)
})

it('已移除指标的手动请求在入队和调用供应商之前拒绝',async ()=>{
  const {db}=fixture()
  const reader=vi.fn(async()=>({receipt:await windReceipt(args,run({metrics:sample()}))}))
  for (const params of [args,moveArgs,['edb',start,end],...['market','equity','metals','credit','shipping','commodities']
    .map(group=>['edb',start,end,group]),['edb','2026-02-28','2026-03-31','ism'],
    ['settlement','2026-12-21','2026-12-22','clg27']]) {
    await expect(collectCommercial(db,'wind',params,reader)).rejects.toThrow('invalid_commercial_request')
  }
  await expect(collectCommercial(db,'futu',['cts4','state','equity.sse','vol.vix'],reader))
    .rejects.toThrow('invalid_commercial_request')
  expect(reader).not.toHaveBeenCalled()
  expect(db.prepare('SELECT count(*) n FROM commercial_receipts').get()?.n).toBe(0)
})
