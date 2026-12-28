import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { expect, it, onTestFinished, vi } from 'vitest'
import { openWriter } from '../../server/db.ts'
import { buildApi } from '../../server/api.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { calculate } from '../../server/collection/derived.ts'
import { observationAt } from '../../server/data/store.ts'
import { collectCommercial, validRequest } from '../../server/collection/commercial/run.ts'
import { archiveBatch, type Batch } from '../../server/collection/commercial/archive.ts'
import { readFuyao, validFuyao } from '../../server/collection/commercial/fuyao.ts'
import { channelStatus, marketDay, newsLeads } from '../../server/collection/commercial/review.ts'
import { backfill, dailyPlan, schedules } from '../../server/collection/schedule.ts'
import { providers, type Receipt } from '../../server/collection/commercial/types.ts'
import { backupDatabase, restoreDatabase } from '../../server/recovery.ts'

const stamp = '2025-04-29T06:30:00.000Z', before = '2025-04-29T06:29:59.999Z'
const args = ['cts4', 'query', '2025-04-24', '2025-04-27']
const days = ['2025-04-24','2025-04-25']
const times = days.map(p => Date.parse(p + 'T00:00:00+08:00'))
const packet = () => ({ outcome: 'ok', calls: 2, days: times.slice(), groups: ['000300.SH','000001.SH'].map((thscode,i) => ({
  thscode, item: times.map((date_ms,j) => ({ date_ms, close_price: 76543.21 + (i + j) * 4 })),
})) })

function fixture(replay = false) {
  const dir = mkdtempSync(join(tmpdir(), 'p2-'))
  const path = join(dir, 'data.sqlite')
  const db = openWriter(path, replay ? 'replay' : 'live')
  initializeCatalog(db)
  onTestFinished(() => { db.close(); rmSync(dir, { force: true, recursive: true }); vi.useRealTimers() })
  return { db, path, dir }
}

async function sample(at = stamp, input = packet()) {
  const batch = await readFuyao(args, async () => JSON.stringify(input))
  batch.receipt.receivedAt = at
  for (const r of batch.rows) r.knownAt = r.firstSeenAt = at
  return batch
}

it('所有渠道均只允许显式调用，定时器、公开回填和回放库不会消耗额度', async () => {
  const { db } = fixture(true)
  for (const provider of providers) {
    expect(() => backfill(provider,'2025-04')).toThrow('invalid_range')
    expect(dailyPlan(new Date(stamp)).some(t => String(t.feed) === provider)).toBe(false)
    expect(schedules.some(s => s.feeds.includes(provider))).toBe(false)
  }
  const read = vi.fn()
  await expect(collectCommercial(db,'fuyao',args,read)).rejects.toThrow('live_database_required')
  expect(read).not.toHaveBeenCalled()
  expect(() => archiveBatch(db, { receipt: leadReceipt(stamp) })).toThrow('live_database_required')
  expect(validRequest('toString',[])).toBe(false)
})

it('同花顺只查询已结束且不跨月的七日以内区间，主机、品种及日期不可注入', async () => {
  const read = vi.fn()
  for (const invalid of [['other',...args.slice(1)], ['cts4','check', ...args.slice(2)], args.slice(0,3),
    [...args,'000002.SH'], [...args.slice(0,2),'2025-04-10',args[3]], [...args.slice(0,3),'2025-05-01'],
    [...args.slice(0,3),'2025-04-31'], [...args.slice(0,3),'2025-04-01']]) {
    await expect(readFuyao(invalid,read)).rejects.toThrow('invalid_index_range')
  }
  expect(read).not.toHaveBeenCalled()
  expect(validFuyao(args, Date.parse('2025-04-27T15:59:59Z'))).toBe(false)
  expect(validFuyao(args, Date.parse('2025-04-27T16:00:00Z'))).toBe(true)
  const ok = await readFuyao(args,async a => { expect(a).toEqual(['cts4','fuyao-daily',...args.slice(1)]); return JSON.stringify(packet()) })
  expect(ok.rows[0].observations.map(o => o.value)).toEqual([76547.21,76543.21])
  expect(JSON.stringify(ok.receipt)).not.toContain('76543')
})

it('业务拒绝、限流和超时均停止，传输异常不返回响应、密钥或路径', async () => {
  for (const outcome of ['auth','permission','daily_limited','rate_limited','timeout','failed']) {
    const helper = vi.fn(async () => JSON.stringify({ calls: 1, outcome, message: 'SECRET', groups: packet().groups }))
    const result = await readFuyao(args,helper)
    expect(helper).toHaveBeenCalledOnce()
    expect(result).toMatchObject({ receipt: { outcome, calls: 1 }, rows: [], days: [] })
    expect(JSON.stringify(result)).not.toContain('SECRET')
  }
  expect((await readFuyao(args,async () => { throw Error('SECRET') })).receipt).toMatchObject({ outcome: 'unavailable', calls: 2 })
})

it('不接受非交易日、错时区、重复、顺序异常、数量级非法或符号不符的数据', async () => {
  for (const damage of [
    (p: ReturnType<typeof packet>) => { p.days[0] += 1000 },
    (p: ReturnType<typeof packet>) => { p.days.push(p.days[1]) },
    (p: ReturnType<typeof packet>) => { p.groups[0].item[0].date_ms = times[0] - 86400000 },
    (p: ReturnType<typeof packet>) => { p.groups[1].item.reverse() },
    (p: ReturnType<typeof packet>) => { p.groups[0].thscode = p.groups[1].thscode },
    (p: ReturnType<typeof packet>) => { p.groups[0].thscode = '000001.SZ' },
    (p: ReturnType<typeof packet>) => { p.groups[0].item[1].close_price = 0 },
    (p: ReturnType<typeof packet>) => { p.groups[0].item[1].close_price = NaN },
    (p: ReturnType<typeof packet>) => { p.calls = 1 },
  ]) {
    const p = packet()
    damage(p)
    expect(await sample(stamp,p)).toMatchObject({ receipt: { outcome: 'invalid' }, rows: [] })
  }
})

it('缺失一组或者一个交易日只保留证据，明确休市和缺数分开', async () => {
  const { db } = fixture()
  const p = packet()
  p.groups.pop()
  const partial = await sample(stamp,p)
  expect(partial).toMatchObject({ receipt: { outcome: 'partial' }, rows: [] })
  expect(partial.receipt.checks![0].note).toBe('missing_symbol')
  archiveBatch(db,partial)
  const day = (period: string) => marketDay(db,period,stamp).rows.find(r => r.id === 'equity.sse')
  expect(day('2025-04-26')).toMatchObject({ status: 'closed', value: null })
  expect(day(days[0])).toMatchObject({ status: 'missing', value: null })
  const q = packet()
  q.groups[0].item.pop()
  expect(await sample(stamp,q)).toMatchObject({ receipt: { outcome: 'partial' }, rows: [] })
  expect(channelStatus(db,new Date().toISOString()).receipts).toHaveLength(1)
})

it('真实接收时刻决定可见性，重复和修订保留正确的历史样本及交易日窗口', async () => {
  const { db } = fixture()
  const first = await sample()
  expect(archiveBatch(db, first)).toMatchObject({ inserted: 2 })
  expect(archiveBatch(db, first)).toMatchObject({ inserted: 0, repeated: true })
  expect(archiveBatch(db, await sample('2025-04-30T00:00:00.000Z'))).toMatchObject({ inserted: 0, unchanged: 2 })
  const changed = packet()
  changed.groups[1].item[1].close_price += 2
  const after = '2025-05-01T00:00:00.000Z'
  expect(archiveBatch(db, await sample(after,changed))).toMatchObject({ inserted: 1, unchanged: 1 })
  expect(observationAt(db,'equity.sse',days[1],before)).toBeUndefined()
  const old = observationAt(db,'equity.sse',days[1],stamp)!
  const latest = observationAt(db,'equity.sse',days[1],after)!
  expect(latest.observation.before).toBe(old.observation.value)
  expect(latest.observation.value).toBe(old.observation.value + 2)
  expect(calculate(db,'trend.equity.sse',days[1],stamp,2)).toMatchObject({ value: 4, unit: '点' })
  expect(calculate(db,'trend.equity.sse',days[1],after,2)).toMatchObject({ value: 6 })
})

it('杜绝供应商越权、错误品种、未来可知时间和不完整输入，失败原子回滚', async () => {
  const { db } = fixture()
  for (const alter of [
    (b: Awaited<ReturnType<typeof sample>>) => { b.receipt.provider = 'wind' },
    (b: Awaited<ReturnType<typeof sample>>) => { b.rows[1].knownAt = before },
    (b: Awaited<ReturnType<typeof sample>>) => { b.rows[1].observations.pop() },
    (b: Awaited<ReturnType<typeof sample>>) => { b.rows[1].observations[0].indicatorId = 'fx.eurusd' },
    (b: Awaited<ReturnType<typeof sample>>) => { b.receipt.receivedAt = '2099-12-28T00:00:00.000Z' },
  ]) {
    const batch = await sample()
    alter(batch)
    expect(() => archiveBatch(db,batch)).toThrow()
    for (const table of ['commercial_receipts','observations','commercial_checks','index_sessions']) {
      expect(db.prepare('SELECT count(*) AS n FROM ' + table).get()?.n).toBe(0)
    }
  }
})

function leadReceipt(receivedAt: string): Receipt {
  return { provider: 'etfirst', action: 'macro-detail:12', receivedAt, outcome: 'ok', calls: 1,
    leads: [{ kind: 'article', id: '1234', title: '测试线索', listedAt: before }] }
}

it('专题列表和详情按 ID 去重但保留两种时点，未到截点的来源和超额字段不能带入', () => {
  const { db } = fixture()
  const listing = leadReceipt(stamp)
  Object.assign(listing.leads![0], { content: 'DO_NOT_STORE' })
  archiveBatch(db,{ receipt: listing })
  const later = '2025-04-29T07:00:00.000Z'
  archiveBatch(db,{receipt: { ...leadReceipt(later), action:'article-detail:1234', leads: [
    { kind: 'article', id: '1234', title: '测试线索', origin: '机构', createdAt:'2025-04-29T05:00:00.000Z' },
  ] }})
  expect(newsLeads(db,before).rows).toHaveLength(0)
  expect(newsLeads(db,stamp).rows).toMatchObject([{ origin: null, listedAt: before, createdAt: null }])
  expect(newsLeads(db,later).rows).toMatchObject([{ origin: '机构', listedAt: before, createdAt: '2025-04-29T05:00:00.000Z' }])
  expect(JSON.stringify(db.prepare('SELECT * FROM commercial_leads').all())).not.toContain('DO_NOT_STORE')
  expect(() => db.exec('DELETE FROM commercial_leads')).toThrow('immutable_')
})

it('同一供应商并发占用、窗口去重和 5 秒冷却在请求前生效', async () => {
  const { db } = fixture()
  vi.useFakeTimers({toFake:['Date']})
  vi.setSystemTime(new Date(stamp))
  let finish!: (batch: Batch) => void
  const read = vi.fn(() => new Promise<Batch>(resolve => { finish = resolve }))
  const run = () => collectCommercial(db,'etfirst',['macro-detail','12'],read)
  const first = run()
  expect(await run()).toMatchObject({reason:'in_progress'})
  finish({receipt:leadReceipt(stamp)})
  expect(await first).toMatchObject({status:'ok',leads:1})
  expect(await run()).toMatchObject({reason:'cooldown'})
  vi.setSystemTime(Date.parse(stamp)+5000)
  expect(await run()).toMatchObject({reason:'duplicate'})
  expect(read).toHaveBeenCalledOnce()
})

it('认证、权限与限流跨连接暂停同一渠道，只有次日手动任务能重新发起', async () => {
  for (const outcome of ['auth','permission','daily_limited','rate_limited'] as const) {
    const { db,path } = fixture()
    vi.useFakeTimers({toFake:['Date']})
    vi.setSystemTime(new Date(stamp))
    const batch = async (): Promise<Batch> => ({ receipt: { provider: 'wind', action:'edb:2025-04-24:2025-04-25',
      receivedAt:new Date().toISOString(), outcome, calls:1 } })
    const read = vi.fn(batch)
    const params = ['edb',days[0],days[1]]
    expect(await collectCommercial(db,'wind',params,read)).toMatchObject({status:'failed',outcome})
    const other = openWriter(path)
    try {
      vi.setSystemTime(new Date('2025-04-29T15:59:59.000Z'))
      expect(await collectCommercial(other,'wind',[...params,'market'],read)).toMatchObject({reason:'source_paused'})
      expect(read).toHaveBeenCalledOnce()
      vi.setSystemTime(new Date('2025-04-29T16:00:00.000Z'))
      await collectCommercial(other,'wind',params,read)
      expect(read).toHaveBeenCalledTimes(2)
    } finally { other.close(); vi.useRealTimers() }
  }
})

it('相同回执更改内容时拒绝重放，无关的附加键不能影响身份', async () => {
  const {db} = fixture()
  const batch = await sample()
  archiveBatch(db,batch)
  const changed = structuredClone(batch)
  changed.rows[0].observations[0].value++
  expect(() => archiveBatch(db,changed)).toThrow('conflicting_replay')
  const listing = leadReceipt(stamp)
  archiveBatch(db,{receipt:listing})
  Object.assign(listing.leads![0],{content:'ignored'})
  expect(archiveBatch(db,{receipt:listing}).repeated).toBe(true)
  listing.leads![0].title = '不同标题'
  expect(() => archiveBatch(db,{receipt:listing})).toThrow('conflicting_replay')
})

it('归档拒绝未来日期、伪造样本数量、外部链接、错误标识与未过滤的线索', async () => {
  const {db} = fixture()
  const wind: Receipt = { provider:'wind', action:'edb:2025-04-24:2025-04-25', receivedAt:stamp,
    outcome:'partial', calls:1, checks:[{ metric:'vol.vix', symbol:'G0003892', kind:'series', count:2,
      first:days[0], last:days[1], delay:'unknown', note:'unit_and_time_unverified' }] }
  for (const patch of [{count:3},{last:'2025-05-02'},{symbol:'12345.67'},{metric:'fx.usdcnh'}]) {
    expect(() => archiveBatch(db,{receipt:{...wind,checks:[{...wind.checks![0],...patch}]}})).toThrow()
  }
  expect(() => archiveBatch(db,{receipt:{...wind,receivedAt:'2025-04-22T00:00:00.000Z'}})).toThrow()
  const b = await sample()
  b.rows[0].url = 'https://example.invalid/?token=SIMULATED'
  expect(() => archiveBatch(db,b)).toThrow()
  const lead = leadReceipt(stamp)
  lead.leads![0].title = '<b>unsafe</b>'
  expect(() => archiveBatch(db,{receipt:lead})).toThrow()
  expect(channelStatus(db,stamp).receipts).toHaveLength(0)
  archiveBatch(db,{receipt:wind})
  const row = (period:string) => marketDay(db,period,stamp).rows.find(r => r.id === 'vol.vix')
  expect(row(days[1])).toMatchObject({status:'checked_only',value:null})
  expect(row('2025-04-26')).toMatchObject({status:'restricted',value:null})
})

it('后续完整日线可纠正早期空日历，更晚冲突保留旧价格并记入质检和调用记录', async () => {
  const {db} = fixture()
  const closed = await readFuyao(args,async () => JSON.stringify({ outcome:'empty',days:[],calls:1 }))
  closed.receipt.receivedAt = before
  archiveBatch(db,closed)
  archiveBatch(db,await sample())
  const status = (at:string) => marketDay(db,days[0],at,true).rows.find(r => r.id === 'equity.sse')!.status
  expect(status(before)).toBe('closed')
  expect(status(stamp)).toBe('observed')
  closed.receipt.receivedAt = new Date().toISOString()
  expect(await collectCommercial(db,'fuyao',args,async () => closed)).toMatchObject({status:'failed',
    outcome:'conflicting_calendar',calls:1})
  expect(db.prepare('SELECT code FROM quality_issues').get()?.code).toBe('conflicting_calendar')
  const at = new Date().toISOString()
  expect(channelStatus(db,at).receipts[0]).toMatchObject({outcome:'invalid',calls:1})
  expect(status(at)).toBe('observed')
})

it('交互授权与静默读取只认一次成功请求，失败的重复任务不得报成功', async () => {
  const {db} = fixture()
  const read = vi.fn(async () => sample())
  const confirm = ['cts4','confirm',...args.slice(2)]
  expect(await collectCommercial(db,'fuyao',args,read)).toMatchObject({status:'ok'})
  expect(await collectCommercial(db,'fuyao',confirm,read)).toMatchObject({reason:'duplicate'})
  expect(read).toHaveBeenCalledOnce()
  const retry = vi.fn(async (): Promise<Batch> => ({receipt:{provider:'futu',action:'state',receivedAt:stamp,
    calls:1,outcome:'timeout'}}))
  const group = ['equity.hsi','equity.sse']
  await collectCommercial(db,'futu',['cts4','state',...group],retry)
  expect(await collectCommercial(db,'futu',['cts4','state',...group.reverse()],retry))
    .toMatchObject({reason:'previous_incomplete'})
  expect(retry).toHaveBeenCalledOnce()
})

it('本机钥匙串无提示失败未发起业务查询，允许显式确认一次', async () => {
  const {db} = fixture()
  const failed: Receipt = {provider:'fuyao',action:'daily:2025-04-24:2025-04-27',receivedAt:before,calls:0,outcome:'auth'}
  await collectCommercial(db,'fuyao',args,async () => ({receipt:failed}))
  const confirm = ['cts4','confirm',...args.slice(2)]
  const read = vi.fn(async () => sample())
  expect(await collectCommercial(db,'fuyao',confirm,read)).toMatchObject({status:'ok'})
  expect(await collectCommercial(db,'fuyao',confirm,read)).toMatchObject({reason:'duplicate'})
  expect(read).toHaveBeenCalledOnce()
})

it('本机 CLI 可按日复查，阅读 API 隐藏原始值、衍生查询和资讯，恢复库保持一致', async () => {
  const {db,path,dir} = fixture()
  archiveBatch(db,await sample())
  archiveBatch(db,{receipt:leadReceipt(stamp)})
  const copy = join(dir,'backup.sqlite'), restored = join(dir,'restored.sqlite')
  await backupDatabase(path,copy)
  await restoreDatabase(copy,restored)
  const api = buildApi(restored)
  const call = (url:string) => api.inject({url})
  const run = (action:string,...args:string[]) => JSON.parse(execFileSync(process.execPath,
    ['server/collect.ts',action,restored,...args],{encoding:'utf8'}))
  try {
    const local = run('market',days[1],stamp)
    expect(local.rows).toContainEqual(expect.objectContaining({id:'equity.sse',status:'observed',value:76551.21}))
    expect(run('leads',stamp).rows[0].title).toBe('测试线索')
    expect(run('channels',stamp).checks).toHaveLength(2)
    const url = '/api/market?period=' + days[1]
    expect((await call(url + '&asOf=' + before)).json().rows).toContainEqual(
      expect.objectContaining({id:'equity.sse',status:'missing',value:null}))
    const panel = (await call(url + '&asOf=' + stamp)).json()
    expect(panel).toMatchObject({alignment:'local_trading_date',simultaneous:false})
    expect(panel.rows).toContainEqual(expect.objectContaining({id:'equity.sse',status:'local_only',value:null}))
    expect((await call('/api/market?period=2025-04')).statusCode).toBe(400)
    expect((await call('/api/channels?asOf=never')).statusCode).toBe(400)
    for (const endpoint of ['/api/leads','/api/observations/equity.sse?period=' + days[1],
      '/api/derived/trend.equity.csi300?period=' + days[1] + '&window=2']) {
      expect((await call(endpoint)).statusCode).toBe(404)
    }
    for (const endpoint of [url,'/api/events/CN-INDICES/'+days[1],'/api/channels','/api/quality']) {
      const res = await call(endpoint)
      expect(res.statusCode).toBe(200)
      expect(res.body).not.toMatch(/765(43|47|51)|测试线索|close_price":/)
    }
  } finally { await api.close() }
})

it('历史窗口不能跳过日历未知的整段或已确认开市的漏采日', async () => {
  const {db} = fixture()
  archiveBatch(db,await sample())
  const extra = packet()
  extra.days = [Date.parse('2025-04-28T00:00:00+08:00')]
  for (const g of extra.groups) g.item = [{date_ms: extra.days[0],close_price:2345}]
  const next = await readFuyao([...args.slice(0,2),'2025-04-28','2025-04-28'],async () => JSON.stringify(extra))
  archiveBatch(db,next)
  const now = new Date().toISOString()
  expect(calculate(db,'trend.equity.sse','2025-04-28',now,2)).toMatchObject({unit:'点'})
  const gap = packet()
  gap.days = [Date.parse('2025-04-30T00:00:00+08:00')]
  for (const g of gap.groups) g.item = [{date_ms: gap.days[0],close_price:2468}]
  const later = await readFuyao([...args.slice(0,2),'2025-04-30','2025-04-30'],async () => JSON.stringify(gap))
  archiveBatch(db,later)
  expect(calculate(db,'trend.equity.sse','2025-04-30',new Date().toISOString(),2))
    .toMatchObject({reason:'incomplete_window'})
})

it('含本地行情引用的草稿即使有审阅记录也不能进入阅读 API', async () => {
  const {db} = fixture()
  const {claim,enqueue} = await import('../../server/jobs.ts')
  const {saveDraft,saveReview,publish,listReports} = await import('../../server/reports.ts')
  archiveBatch(db,await sample())
  const id = observationAt(db,'equity.sse',days[0],stamp)!.observation.id
  const lease = (kind: string) => {
    enqueue(db,{kind,key:kind})
    return claim(db,kind,{worker:kind,leaseMs:60000})!
  }
  const draftId = saveDraft(db,lease('draft'),{
    report:{id:'research',kind:'daily',period:days[0],eventFamily:null},cutoff:stamp,createdAt:new Date().toISOString(),
    title:'本机试稿',changes:'',author:'author',parts:[
      {kind:'summary',content:'76547.21',observations:[id]},{kind:'body',content:'样本',observations:[id]}],
  })
  saveReview(db,lease('review'),{draftId,reviewedAt:new Date().toISOString(),reviewer:'reviewer',verdict:'approved',findings:''})
  expect(() => publish(db,draftId)).toThrow('private_market_citations')
  expect(listReports(db)).toEqual([])
})
