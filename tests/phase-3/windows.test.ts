import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { blockedProviders, dailyPlan, missedBls, runSlot, runTasks, schedule, type Task } from '../../server/collection/schedule.ts'
import { openWriter } from '../../server/db.ts'
import { observationAt } from '../../server/data/store.ts'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] }).setSystemTime('2026-12-10T01:00:00Z')
  vi.stubGlobal('fetch', vi.fn(async () => { throw Error('unexpected_request') }))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

function database() {
  const dir = mkdtempSync(join(tmpdir(), 'macro-windows-'))
  const path = join(dir, 'live.sqlite')
  let db = openWriter(path)
  initializeCatalog(db)
  onTestFinished(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    get db() { return db },
    restart() { db.close(); db = openWriter(path) },
  }
}

const tasksAt = (at: string | number, feed: string) => dailyPlan(new Date(at)).filter(t => t.feed === feed)
const slot = (kind: 'manual' | 'scheduled') => runSlot(new Date(), kind)
const jgb: Task = { feed: 'jgb', target: '2026-12' }
const quotes = (rate: number) => new Response(
  'Interest Rate (December 2026),,(Unit : %)\nDate,10Y,30Y\n2026/12/8,' + rate + ',4',
  { headers: { 'Content-Type': 'text/csv' } })

it('北京时间按 15 分钟向下取整，手动和定时任务隔离，跨年重置', () => {
  const manual = (at: string) => runSlot(new Date(at), 'manual')
  expect(manual('2026-12-31T15:44:59.999Z')).toBe('2026-12-31:manual:2330')
  expect(manual('2026-12-31T15:45:00.000Z')).toBe('2026-12-31:manual:2345')
  expect(manual('2026-12-31T15:59:59.999Z')).toBe('2026-12-31:manual:2345')
  expect(manual('2026-12-31T16:00:00.000Z')).toBe('2027-01-01:manual:0000')
  expect(slot('manual')).not.toBe(slot('scheduled'))
})

it('同日手动空查不消耗同窗口的月末 PMI 定时机会，重复的定时任务只请求一次', async () => {
  const { db } = database()
  vi.setSystemTime('2026-11-30T01:34:59Z')
  const request = vi.fn<typeof fetch>(async () => new Response('', { status: 404 }))
  vi.stubGlobal('fetch', request)
  const task: Task = { feed: 'pmi', target: '2026-11' }
  expect(await runTasks(db, [task], slot('manual'))).toMatchObject([{ status: 'pending' }])
  const emit = vi.fn()
  const watcher = schedule(db, emit)
  try {
    await vi.advanceTimersByTimeAsync(1000)
  } finally {
    await watcher.stop()
  }
  expect(emit).toHaveBeenCalledWith([expect.objectContaining({ ...task, status: 'pending' })])
  expect(await runTasks(db, [task], slot('scheduled'))).toMatchObject([{ status: 'skipped' }])
  expect(request).toHaveBeenCalledTimes(2)
})

it('早先手动查到空表，同一自然日到点后定时写入新数据', async () => {
  const { db } = database()
  vi.setSystemTime('2026-12-10T00:59:59Z')
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response('Interest Rate (December 2026),,(Unit : %)\nDate,10Y,30Y\n2026/12/8,-,-',
      { headers: { 'Content-Type': 'text/csv' } }))
    .mockImplementation(async () => quotes(2.8))
  vi.stubGlobal('fetch', request)
  expect(await runTasks(db, [jgb], slot('manual'))).toMatchObject([{ status: 'pending', inserted: 0 }])
  const emit = vi.fn()
  const watcher = schedule(db, emit)
  try {
    await vi.advanceTimersByTimeAsync(1000)
  } finally {
    await watcher.stop()
  }
  expect(emit).toHaveBeenCalledWith([expect.objectContaining({ ...jgb, status: 'ok', inserted: 1 })])
  expect(request).toHaveBeenCalledTimes(2)
  expect(observationAt(db, 'jp.jgb.10y', '2026-12-08', new Date().toISOString())?.observation.value).toBe(2.8)
})

it('同一个窗口内运行中与完成后均去重，下一窗口取到修订不覆盖旧截点', async () => {
  const { db } = database()
  const response = Promise.withResolvers<Response>()
  const request = vi.fn<typeof fetch>().mockReturnValueOnce(response.promise).mockImplementation(async () => quotes(2.9))
  const run = () => runTasks(db, [jgb], slot('scheduled'), request)
  const first = run()
  try {
    expect(await run()).toMatchObject([{ status: 'skipped' }])
  } finally {
    response.resolve(quotes(2.8))
  }
  expect(await first).toMatchObject([{ status: 'ok', inserted: 1 }])
  vi.setSystemTime('2026-12-10T01:14:59.999Z')
  expect(await run()).toMatchObject([{ status: 'skipped' }])
  expect(request).toHaveBeenCalledOnce()
  vi.setSystemTime('2026-12-10T01:15:00.000Z')
  expect(await run()).toMatchObject([{ status: 'ok', inserted: 1 }])
  expect(request).toHaveBeenCalledTimes(2)
  const read = (at: string) => observationAt(db, 'jp.jgb.10y', '2026-12-08', at)?.observation
  expect(read('2026-12-10T01:14:59.999Z')).toMatchObject({ value: 2.8, before: null })
  expect(read('2026-12-10T01:15:00.000Z')).toMatchObject({ value: 2.9, before: 2.8 })
})

it.each([403, 429])('HTTP %i 跨触发来源和重启暂停同一提供方，其他提供方照常，北京次日恢复', async status => {
  const store = database()
  const cpi: Task = { feed: 'cn-cpi', target: '2026-11' }
  const ppi: Task = { feed: 'cn-ppi', target: '2026-11' }
  const denied = vi.fn<typeof fetch>(async () => new Response('blocked', { status }))
  const request: typeof fetch = async (url, opts) => String(url).includes('mof.go.jp') ? quotes(2.8) : denied(url, opts)
  expect(await runTasks(store.db, [cpi], slot('manual'), request))
    .toMatchObject([{ status: 'failed', issues: [{ code: 'http_' + status }] }])
  store.restart()
  vi.setSystemTime('2026-12-10T15:59:59.999Z')
  expect(blockedProviders(store.db, slot('scheduled'))).toEqual(new Set(['nbs']))
  expect(await runTasks(store.db, [ppi, jgb], slot('scheduled'), request)).toMatchObject([
    { status: 'pending', issues: [{ code: 'source_paused' }] }, { status: 'ok', inserted: 1 },
  ])
  expect(denied).toHaveBeenCalledOnce()
  vi.setSystemTime('2026-12-10T16:00:00Z')
  expect(blockedProviders(store.db, slot('scheduled')).size).toBe(0)
  await runTasks(store.db, [ppi], slot('scheduled'), request)
  expect(denied).toHaveBeenCalledTimes(2)
})

it('午夜前发起、次日收到的限流按实际收到时间暂停，兼容旧版仅含日期的时段', async () => {
  const store = database()
  vi.setSystemTime('2026-12-31T15:59:59.500Z')
  const request = vi.fn<typeof fetch>(async () => {
    vi.setSystemTime('2026-12-31T16:00:00.100Z')
    return new Response('', { status: 429 })
  })
  await runTasks(store.db, [{ feed: 'cn-cpi', target: '2026-11' }], '2026-12-31', request)
  store.restart()
  expect(blockedProviders(store.db, '2026-12-31:manual:2345')).toContain('nbs')
  expect(await runTasks(store.db, [{ feed: 'cn-ppi', target: '2026-11' }], slot('scheduled'), request))
    .toMatchObject([{ status: 'pending', issues: [{ code: 'source_paused' }] }])
  expect(request).toHaveBeenCalledOnce()
  expect(blockedProviders(store.db, '2027-01-02:manual:0000').size).toBe(0)
})

it('已核时刻的美国非农和 CPI 从解禁起进入 48 小时窗口，无时刻证据的日期不触发', () => {
  for (const [feed, day] of [['nfp', '08'], ['cpi', '13']]) {
    const at = Date.parse('2027-01-' + day + 'T13:30:00Z')
    const period = [{ feed, target: '2026-12' }]
    expect(tasksAt(at - 1, feed)).toEqual([])
    expect(tasksAt(at, feed)).toEqual(period)
    expect(tasksAt(at + 48 * 3600_000 - 1, feed)).toEqual(period)
    expect(tasksAt(at + 48 * 3600_000, feed)).toEqual([])
  }
  expect(tasksAt('2026-04-10T13:00:00Z', 'cpi')).toEqual([{ feed: 'cpi', target: '2026-03' }])
  expect(tasksAt('2026-02-06T13:30:00Z', 'nfp')).toEqual([])
  expect(tasksAt('2026-02-11T13:30:00Z', 'nfp')).toEqual([{ feed: 'nfp', target: '2026-01' }])
  expect(tasksAt('2026-04-03T13:00:00Z', 'nfp')).toEqual([{ feed: 'nfp', target: '2026-03' }])
})

it('即使手工传递任务，也不能在美国解禁前或仅有日期时请求原稿', async () => {
  const { db } = database()
  vi.stubEnv('BLS_ARCHIVE_ACCESS', 'restored')
  const request = vi.fn<typeof fetch>(async () => new Response('', { status: 404 }))
  vi.setSystemTime('2027-01-08T13:29:59.999Z')
  const nfp: Task = { feed: 'nfp', target: '2026-12' }
  expect(await runTasks(db, [nfp, { feed: 'cpi', target: '2027-12' }], slot('manual'), request)).toMatchObject([
    { status: 'pending', issues: [{ code: 'not_due' }] },
    { status: 'pending', issues: [{ code: 'time_unconfirmed' }] },
  ])
  expect(request).not.toHaveBeenCalled()
  vi.setSystemTime('2027-01-08T13:30:00Z')
  await runTasks(db, [nfp], slot('scheduled'), request)
  expect(request).toHaveBeenCalledExactlyOnceWith('https://www.bls.gov/news.release/archives/empsit_01082027.htm',
    expect.objectContaining({ redirect: 'error' }))
})

it('PMI 计划覆盖闰月最后四天和跨年补查，不将下月的采集日误作统计期', () => {
  const pmi = (at: string) => tasksAt(at, 'pmi').map(t => t.target)
  expect(pmi('2028-02-25T15:59:59.999Z')).toEqual([])
  expect(pmi('2028-02-25T16:00:00Z')).toEqual(['2028-02'])
  expect(pmi('2028-02-29T01:35:00Z')).toEqual(['2028-02'])
  expect(pmi('2026-12-31T16:00:00Z')).toEqual(['2026-12'])
  expect(pmi('2026-03-04T01:35:00Z')).toEqual(['2026-02'])
  expect(pmi('2026-03-05T15:59:59Z')).toEqual(['2026-02'])
  expect(pmi('2026-03-05T16:00:00Z')).toEqual([])
  expect(pmi('2027-01-10T01:35:00Z')).toEqual([])
})

it('2026 年 12 月 PMI 有明确的 09:30 计划，提前一毫秒不查，到点可查', () => {
  expect(tasksAt('2026-12-28T08:35:00Z', 'pmi')).toEqual([])
  expect(tasksAt('2026-12-31T01:29:59.999Z', 'pmi')).toEqual([])
  expect(tasksAt('2026-12-31T01:30:00Z', 'pmi')).toEqual([{ feed: 'pmi', target: '2026-12' }])
})

it('三家央行按决议月读取，季度、跨年和意债按月发布的检查窗口分开', () => {
  const periods = (date: string, feed: string) => tasksAt(date + 'T01:40:00Z', feed).map(r => r.target)
  expect(periods('2027-01-01', 'fed-rates')).toEqual(['2026-12'])
  expect(periods('2027-01-02', 'ecb-rates')).toEqual(['2026-12', '2027-01'])
  expect(periods('2027-01-03', 'boj-rates')).toEqual(['2027-01'])
  expect(periods('2027-01-15', 'cn-afre-ytd')).toEqual(['2026-Q4'])
  expect(periods('2027-02-15', 'cn-afre-ytd')).toEqual([])
  expect(periods('2027-02-15', 'jp-gdp')).toEqual(['2026-Q4'])
  expect(periods('2027-03-09', 'jp-gdp')).toEqual(['2026-Q4'])
  expect(periods('2027-01-20', 'it-bonds')).toEqual(['2026-12'])
  expect(periods('2027-01-16', 'it-bonds')).toEqual([])
  expect(periods('2027-01-12', 'us-budget')).toEqual(['2026-12'])
})

it('恢复后按已核时刻及当日通知补取遗漏，忽略 JEC、错日和通知中的其他网址', async () => {
  const { db } = database()
  const add = (kind: string, period: string, date: string) => db.prepare(
    "INSERT INTO release_evidence (family,period,kind,source,observed_at,details) VALUES ('US-CPI',?,?,?,?,?)"
  ).run(period, kind, 'https://example.invalid/' + date, date + 'T13:35:00.000Z', JSON.stringify({ noticeDateET: date }))
  add('cross_check', '2026-09', '2026-10-14')
  add('notice', '2026-10', '2026-11-09')
  add('notice', '2026-11', '2026-12-10')
  expect(missedBls(db, new Date('2026-12-12T13:29:59Z'))).toEqual([])
  expect(missedBls(db, new Date('2026-12-12T13:30:00Z'))).toEqual([{ feed: 'cpi', target: '2026-11' }])
  const request = vi.fn<typeof fetch>(async () => new Response('denied', { status: 403 }))
  vi.stubGlobal('fetch', request)
  for (const [day, mode] of [['27', ''], ['28', 'restored']]) {
    vi.stubEnv('BLS_ARCHIVE_ACCESS', mode)
    vi.setSystemTime('2026-12-' + day + 'T15:39:59Z')
    const timer = schedule(db, vi.fn())
    try {
      await vi.advanceTimersByTimeAsync(1000)
    } finally { await timer.stop() }
    if (!mode) expect(request).not.toHaveBeenCalled()
  }
  expect(request).toHaveBeenCalledExactlyOnceWith('https://www.bls.gov/news.release/archives/cpi_12102026.htm',
    expect.objectContaining({ redirect: 'error' }))
  expect(blockedProviders(db, slot('scheduled'))).toContain('bls')
})
