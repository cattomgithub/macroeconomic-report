import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { demo } from '../../server/collect.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { backfill, dailyPlan, runTasks, schedule, schedules, slotToday } from '../../server/collection/schedule.ts'
import { openWriter, type Dataset } from '../../server/db.ts'
import { cpiSample } from './cpi-sample.ts'

function database(kind: Dataset = 'live') {
  const dir = mkdtempSync(join(tmpdir(), 'macro-schedule-'))
  const path = join(dir, 'test.sqlite')
  const db = openWriter(path, kind)
  onTestFinished(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  initializeCatalog(db)
  return { db, path }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] }).setSystemTime('2026-12-10T00:59:59.000Z')
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('unexpected_request') }))
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const targets = (iso: string, feed: string) => dailyPlan(new Date(iso)).filter(t => t.feed === feed).map(t => t.target)
const csv = (current = false) => new Response(current
  ? 'Interest Rate (December 2026),,(Unit : %)\nDate,10Y,30Y\n2026/12/8,2.8,4'
  : 'Interest Rate,,(Unit : %)\nDate,10Y,30Y\n2026/3/13,2,3\n2026/4/10,2.5,3.6\n2026/5/8,2.6,3.7',
{ headers: { 'Content-Type': 'text/csv' } })

it('按北京时间跨闰日、月末、季末和年末切换，前五天补查上月，欧元区从 2026 年起', () => {
  for (const feed of ['treasury', 'ecb', 'jgb', 'rrp']) {
    expect(targets('2028-02-29T15:59:59.999Z', feed)).toEqual(['2028-02'])
    expect(targets('2028-02-29T16:00:00.000Z', feed)).toEqual(['2028-02'])
    expect(targets('2028-03-01T16:00:00.000Z', feed)).toEqual(['2028-02', '2028-03'])
    expect(targets('2028-03-05T15:59:59.999Z', feed)).toEqual(['2028-02', '2028-03'])
    expect(targets('2028-03-05T16:00:00.000Z', feed)).toEqual(['2028-03'])
  }
  expect(targets('2026-03-31T15:59:59Z', 'gdp')).toEqual([])
  expect(targets('2026-03-31T16:00:00Z', 'gdp')).toEqual(['2026-Q1'])
  expect(targets('2026-12-31T16:00:00Z', 'gdp')).toEqual(['2026-Q4', '2026-Q3'])
  expect(targets('2026-12-31T16:00:00Z', 'hicp')).toEqual(['2026-12', '2026-11'])
  vi.setSystemTime('2026-12-31T16:00:00Z')
  expect(slotToday()).toBe('2027-01-01')
})

it('周五检查美联储周报，按周三所在月份判断是否需要补查跨月归档', () => {
  expect(targets('2026-12-31T21:55:00Z', 'fed')).toEqual(['2026-12'])
  expect(targets('2026-04-02T21:55:00Z', 'fed')).toEqual(['2026-03', '2026-04'])
  expect(targets('2026-04-09T21:55:00Z', 'fed')).toEqual(['2026-04'])
  expect(targets('2026-04-10T21:55:00Z', 'fed')).toEqual([])
})

it('按月或季度回填首尾两期，拒绝越界、反向、混频及超长区间', () => {
  expect(backfill('gdp', '2026-Q4', '2027-Q2').map(t => t.target)).toEqual(['2026-Q4', '2027-Q1', '2027-Q2'])
  expect(backfill('treasury', '2026-12', '2027-01').map(t => t.target)).toEqual(['2026-12', '2027-01'])
  expect(backfill('jgb', '2026-01', '2026-12')).toHaveLength(12)
  expect(() => backfill('jgb', '2026-01', '2027-01')).toThrow('split_range_into_12_periods')
  for (const [feed, from, to] of [
    ['gdp', '2026-12'], ['gdp', '2025-Q4', '2026-Q1'], ['hicp', '2025-12'], ['hicp', '2026-Q1'],
    ['treasury', '2026-04-10'], ['ecb', '2026-04', '2026-03'], ['jgb', '2026-13'], ['constructor', '2026-04'],
    ['cpi', '2026-03'], ['fed', '2026-Q1'], ['rrp', '2026-Q2'],
  ]) expect(() => backfill(feed, from, to)).toThrow('invalid_range')
})

it('Croner 按北京时间触发，停止时等候在途读取，停止后不再触发', async () => {
  const { db } = database()
  const waiting = Promise.withResolvers<Response>()
  const request = vi.fn<typeof fetch>(async () => waiting.promise)
  vi.stubGlobal('fetch', request)
  const emit = vi.fn()
  const timer = schedule(db, emit)
  const stopped = vi.fn()
  let stopping: Promise<unknown> | undefined
  try {
    const next = (feed: string) => timer.next[schedules.findIndex(s => s.feeds.includes(feed))]
    expect(next('treasury')).toBe('2026-12-10T21:35:00.000Z')
    expect(next('ecb')).toBe(next('treasury'))
    expect(next('rrp')).toBe(next('treasury'))
    expect(next('fed')).toBe('2026-12-10T21:55:00.000Z')
    expect(next('jgb')).toBe('2026-12-10T01:00:00.000Z')
    expect(next('hicp')).toBe('2026-12-10T11:30:00.000Z')
    expect(next('gdp')).toBe(next('hicp'))
    await vi.advanceTimersByTimeAsync(999)
    expect(request).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(request).toHaveBeenCalledOnce()
    stopping = timer.stop().then(stopped)
    await vi.advanceTimersByTimeAsync(0)
    expect(stopped).not.toHaveBeenCalled()
  } finally {
    waiting.resolve(csv(true))
    await (stopping ?? timer.stop())
  }
  expect(stopped).toHaveBeenCalledOnce()
  expect(emit).toHaveBeenCalledWith(expect.arrayContaining([
    expect.objectContaining({ feed: 'jgb', target: '2026-12', status: 'ok', inserted: 1 }),
  ]))
  const called = request.mock.calls.length
  await vi.advanceTimersByTimeAsync(86_400_000)
  expect(request).toHaveBeenCalledTimes(called)
})

it('同一批多月日债共用历史文件，当月独立读取，重复时段跳过，换时段重新抓取且不增版', async () => {
  const { db } = database()
  const tasks = [...backfill('jgb', '2026-03', '2026-05'), ...backfill('jgb', '2026-12')]
  const request = vi.fn<typeof fetch>(async url => csv(String(url).endsWith('/jgbcme.csv')))
  const first = await runTasks(db, tasks, 'first', request)
  expect(first.map(r => r.inserted)).toEqual([1, 1, 1, 1])
  expect(request).toHaveBeenCalledTimes(2)
  const repeat = await runTasks(db, tasks, 'first', request)
  expect(repeat.every(r => r.status === 'skipped')).toBe(true)
  expect(request).toHaveBeenCalledTimes(2)
  const next = await runTasks(db, tasks, 'next', request)
  expect(next.map(r => r.unchanged)).toEqual([1, 1, 1, 1])
  expect(request).toHaveBeenCalledTimes(4)
})

it.each([403, 429])('HTTP %i 暂停同一时段的全部 Eurostat 请求，其他来源和新时段仍可执行', async status => {
  const { db } = database()
  const blocked = vi.fn<typeof fetch>(async () => new Response('private', { status }))
  const request: typeof fetch = async (url, options) => String(url).includes('mof.go.jp') ? csv() : blocked(url, options)
  const tasks = [...backfill('hicp', '2026-03', '2026-04'), ...backfill('gdp', '2026-Q1'), ...backfill('jgb', '2026-04')]
  const result = await runTasks(db, tasks, 'first', request)
  expect(result[0]).toMatchObject({ status: 'failed', issues: [{ code: 'http_' + status }] })
  expect(result.at(-1)).toMatchObject({ feed: 'jgb', status: 'ok' })
  expect(blocked).toHaveBeenCalledOnce()
  expect(await runTasks(db, backfill('gdp', '2026-Q1'), 'first', request)).toMatchObject([
    { feed: 'gdp', status: 'pending', issues: [{ code: 'source_paused' }] },
  ])
  expect(blocked).toHaveBeenCalledOnce()
  await runTasks(db, tasks, 'next', request)
  expect(blocked).toHaveBeenCalledTimes(2)
})

it('调度器和手动回填拒绝回放库，样本入口拒绝正式库', async () => {
  const replay = database('replay')
  const live = database()
  expect(() => schedule(replay.db, vi.fn())).toThrow('live_database_required')
  await expect(runTasks(replay.db, backfill('jgb', '2026-04'), 'test')).rejects.toThrow('live_database_required')
  await expect(demo(live.db)).rejects.toThrow('replay_database_required')
  expect(fetch).not.toHaveBeenCalled()
})

it('CLI 默认阻止 BLS 联网，允许从标准输入核验模拟原稿，重复提交不增加事件', () => {
  const { db, path } = database()
  // Fail the isolated CLI process immediately on any network attempt.
  const offline = 'data:text/javascript,' + encodeURIComponent('globalThis.fetch = async () => process.exit(88)')
  function cli(action: string) {
    const result = spawnSync(process.execPath, [
      '--import', offline,
      'server/collect.ts', action, path, '2026-04-10', '2026-03',
    ], { encoding: 'utf8', input: cpiSample, env: { BLS_ARCHIVE_ACCESS: '' }, timeout: 10_000 })
    expect(result.status).toBe(action === 'cpi' ? 1 : 0)
    return JSON.parse(result.stdout)[0]
  }
  expect(cli('cpi')).toMatchObject({ status: 'pending', issues: [{ code: 'access_pending' }] })
  expect(cli('cpi')).toMatchObject({ issues: [{ code: 'access_pending' }] })
  expect(cli('cpi-file')).toMatchObject({ status: 'ok', inserted: 1 })
  expect(cli('cpi-file')).toMatchObject({ status: 'skipped' })
  expect(db.prepare('SELECT COUNT(*) AS n FROM events').get()?.n).toBe(1)
})
