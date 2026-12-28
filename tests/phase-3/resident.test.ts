import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { buildApi } from '../../server/api.ts'
import { openWriter } from '../../server/db.ts'
import { claim, enqueue, getJob } from '../../server/jobs.ts'
import { backupTick } from '../../server/resident.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { acquire, clock, heartbeat, horizon, planDue, preview, profiles, release,
  setPause, staleMs, windows } from '../../server/collection/residentPlan.ts'
import { drain, queue } from '../../server/collection/residentQueue.ts'
import { residentStatus } from '../../server/collection/residentStatus.ts'
import { observationAt } from '../../server/data/store.ts'

const at = (time: string) => vi.setSystemTime(new Date(time + '+08:00'))
const now = () => new Date()
const csv = (s: string) => new Response(s, { headers: { 'content-type': 'text/csv' } })
const quotes = (price: number) => vi.fn<typeof fetch>(async url => {
  if (String(url).includes('treasury_real')) return csv('Date,"10 YR"\n12/08/2026,1.95')
  if (String(url).includes('treasury.gov')) return csv('Date,"2 Yr","10 Yr"\n12/08/2026,3.81,' + price)
  return new Response('private', { status: 404 })
})
function fixture(mode: 'live' | 'replay' = 'live') {
  const dir = mkdtempSync(join(tmpdir(), 'resident-'))
  const file = join(dir, 'test.sqlite')
  let db = openWriter(file, mode)
  initializeCatalog(db)
  onTestFinished(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  return {
    file, get db() { return db },
    restart() { db.close(); db = openWriter(file, mode) },
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.stubGlobal('fetch', vi.fn(async () => { throw Error('network_forbidden') }))
  at('2026-12-10T05:35:00')
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it('逐项选择已开放的公开接口，包括美联储改期公告，绝不继承商业配置或 BLS 解禁选项', () => {
  vi.stubEnv('BLS_ARCHIVE_ACCESS','restored')
  at('2026-12-29T05:54:59')
  const p = preview('public', now())
  expect(p.feeds).toHaveLength(28)
  expect(p.providers).toHaveLength(16)
  expect(p.next).toContainEqual({ feed: 'fed', target: '2026-12', dueAt: '2026-12-28T21:55:00.000Z' })
  expect(preview('offline', now())).toMatchObject({ feeds: [], next: [], dueToday: [] })
  expect(() => preview('constructor' as 'core', now())).toThrow('invalid_profile')
  const all = new Set<string>()
  for (let i = 0; i < 16; i++) {
    const start = Date.parse('2026-12-27') + i * horizon
    for (const task of windows('public', start, start + horizon)) all.add(task.feed)
  }
  expect(all).toEqual(new Set(profiles.public))
  for (const feed of ['fed-rates','ecb-rates','boj-rates','jp-gdp','pmi','overnight','pbc','gdpnow',
    'cpi','nfp','wind','futu','fuyao','etfirst']) expect(all.has(feed)).toBe(false)
})

it('新库只补北京时间当日到点的计划，崩溃重启后按原时段去重，同月新数值留版及可知时点', async () => {
  at('2026-12-10T05:34:59.999')
  const store = fixture()
  const owner = acquire(store.db, 'core')
  const request = quotes(4.31)
  expect(await drain(store.db, owner, { request })).toBe(0)
  at('2026-12-10T05:35:00')
  expect(planDue(store.db, owner)).toBe(2)
  expect(planDue(store.db, owner)).toBe(0)
  store.restart()
  expect(() => acquire(store.db, 'core')).toThrow('collector_already_running')
  at('2026-12-10T06:00:00')
  expect(residentStatus(store.db).state).toBe('stale')
  const current = acquire(store.db, 'core')
  expect(await drain(store.db, current, { request })).toBe(2)
  expect(request).toHaveBeenCalledTimes(3)
  expect(await drain(store.db, current, { request })).toBe(0)
  expect(() => heartbeat(store.db, owner)).toThrow('collector_lease_lost')
  release(store.db, owner)
  expect(clock(store.db)?.owner).toBe(current)
  const point = (cutoff: string) => observationAt(store.db, 'us.ust.10y', '2026-12-08', cutoff)?.observation
  expect(point('2026-12-09T21:59:59.999Z')).toBeUndefined()
  expect(point(now().toISOString())?.value).toBe(4.31)
  setPause(store.db, 'eurostat', true)
  at('2026-12-11T05:35:00')
  expect(await drain(store.db, current, { request: quotes(4.33) })).toBe(2)
  expect(point('2026-12-10T21:34:59.999Z')?.value).toBe(4.31)
  expect(point(now().toISOString())).toMatchObject({ value: 4.33, before: 4.31 })
  expect(residentStatus(store.db)).toMatchObject({ versionChanges24h: expect.arrayContaining([
    expect.objectContaining({ observationPeriod: '2026-12-08', revisedIndicator: 'us.ust.10y' }),
  ]) })
})

it('补跑越过年末保留原统计期，重复窗口合并，未到点不提前，超过七日的缺口有记录', () => {
  const { db } = fixture()
  at('2026-12-30T03:00:00')
  const owner = acquire(db, 'core')
  planDue(db, owner)
  at('2027-01-01T06:00:00')
  planDue(db, owner)
  const items = queue(db, 'core', now()).tasks
  expect(items.filter(t => t.feed === 'treasury')).toMatchObject([{ target: '2026-12', key: 'collect:treasury:2026-12:2027-01-01:scheduled:0530' }])
  expect(items.filter(t => t.feed === 'gdp').map(t => t.target)).toEqual(['2026-Q3','2026-Q2'])
  expect(items.some(t => t.due > Date.now())).toBe(false)
  expect(clock(db)?.gap_from).toBeNull()
  at('2027-01-19T07:00:00')
  planDue(db, owner)
  const initial = clock(db)!.gap_from
  expect(initial).toBeLessThanOrEqual(Date.parse('2027-01-01T06:00:00+08:00'))
  expect(residentStatus(db).alerts).toContain('catch_up_limit')
  at('2027-02-02T07:00:00')
  planDue(db, owner)
  expect(clock(db)!.gap_from).toBe(initial)
})

it('运行中遇网络错误后保留任务，断电后仍遵守 1、5 分钟退避，其他来源可继续', async () => {
  const store = fixture()
  let owner = acquire(store.db, 'core')
  const request = quotes(4.1).mockRejectedValueOnce(Error('private')).mockResolvedValueOnce(new Response('', { status: 404 }))
  expect(await drain(store.db, owner, { request })).toBe(2)
  expect(residentStatus(store.db)).toMatchObject({ summary: { backoff: 1, pending: 1 } })
  release(store.db, owner)
  store.restart()
  owner = acquire(store.db, 'core')
  at('2026-12-10T05:35:59.999')
  expect(await drain(store.db, owner, { request })).toBe(0)
  at('2026-12-10T05:36:00')
  request.mockResolvedValueOnce(new Response('private', { status: 502 }))
  expect(await drain(store.db, owner, { request })).toBe(1)
  at('2026-12-10T05:40:59.999')
  expect(await drain(store.db, owner, { request })).toBe(0)
  at('2026-12-10T05:41:00')
  expect(await drain(store.db, owner, { request })).toBe(1)
  expect(residentStatus(store.db)).toMatchObject({ summary: { ok: 1, pending: 1 }, backoff: [] })
  expect(store.db.prepare("SELECT attempt,status FROM collection_runs WHERE feed='treasury' ORDER BY attempt").all())
    .toEqual([{ attempt: 1, status: 'failed' }, { attempt: 2, status: 'failed' }, { attempt: 3, status: 'ok' }])
})

it('重试耗尽后结束该任务，格式错误不重试，状态及日志不含响应、凭据和租约', async () => {
  const { db, file } = fixture()
  const owner = acquire(db, 'core')
  const request = vi.fn<typeof fetch>(async url => String(url).includes('treasury')
    ? new Response('private', { status: 503 }) : csv('private'))
  const emit = vi.fn()
  for (const time of ['05:35','05:36','05:41','06:12']) {
    at('2026-12-10T' + time + ':00')
    await drain(db, owner, { request, emit })
  }
  expect(request).toHaveBeenCalledTimes(4)
  const app = buildApi(file)
  try {
    const res = await app.inject('/api/collector')
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.json()).toMatchObject({ state: 'running', healthy: false, summary: { failed: 2 }, backoff: [] })
    expect(res.json().alerts).toContain('collection_failed')
    for (const sensitive of [owner, 'private', file, 'job_key', 'token']) {
      expect(res.body + JSON.stringify(emit.mock.calls)).not.toContain(sensitive)
    }
  } finally { await app.close() }
})

it.each([403,429])('停机补采按实际接收日暂停 HTTP %i，同源跨重启不重试，次日恢复', async status => {
  const store = fixture()
  at('2026-12-10T19:29:00')
  let owner = acquire(store.db, 'core')
  for (const provider of ['treasury','ecb']) setPause(store.db, provider, true)
  planDue(store.db, owner)
  at('2026-12-11T00:05:00')
  const request = vi.fn<typeof fetch>(async () => new Response('', { status }))
  expect(await drain(store.db, owner, { request })).toBe(1)
  release(store.db, owner)
  store.restart()
  owner = acquire(store.db, 'core')
  setPause(store.db, 'eurostat', false)
  expect(await drain(store.db, owner, { request })).toBe(0)
  expect(residentStatus(store.db)).toMatchObject({ paused: { blocked: ['eurostat'] }, summary: { source_paused: 15 } })
  at('2026-12-12T00:00:00')
  expect(await drain(store.db, owner, { request })).toBe(1)
  expect(request).toHaveBeenCalledTimes(2)
})

it('过期租约随新窗口合并，不动同库其他任务，仍在租约内的旧进程无法提交或继续请求', async () => {
  const { db } = fixture()
  const owner = acquire(db, 'core')
  setPause(db, 'ecb', true)
  setPause(db, 'eurostat', true)
  enqueue(db, { key: 'unrelated', kind: 'other' })
  claim(db, 'unrelated', { worker: 'other', leaseMs: 1000 })
  const blocked = Promise.withResolvers<Response>()
  const request = vi.fn<typeof fetch>().mockReturnValue(blocked.promise)
  const old = drain(db, owner, { request })
  expect(request).toHaveBeenCalledOnce()
  vi.setSystemTime(Date.now() + staleMs)
  const next = acquire(db, 'core')
  blocked.resolve(csv('Date,"2 Yr","10 Yr"\n12/08/2026,3.81,4.31'))
  await expect(old).rejects.toThrow('collector_lease_lost')
  expect(request).toHaveBeenCalledOnce()
  expect(await drain(db, next, { request })).toBe(0)
  at('2026-12-11T05:35:00')
  expect(await drain(db, next, { request: quotes(4.2) })).toBe(1)
  expect(getJob(db, 'unrelated')?.state).toBe('running')
  expect(db.prepare("SELECT retired FROM resident_tasks WHERE feed='treasury' ORDER BY due_at").all())
    .toEqual([{ retired: 'superseded' }, { retired: null }])
  expect(db.prepare("SELECT outcome,error_code FROM job_attempts WHERE worker='collection' ORDER BY started_at").all())
    .toEqual([{ outcome: 'retryable', error_code: 'lease_expired' }, { outcome: 'succeeded', error_code: null }])
})

it('切换到联网模式不补离线期间的时段，缩小范围不丢两个配置共同的错过时段', async () => {
  const { db } = fixture()
  const offline = acquire(db, 'offline')
  expect(await drain(db, offline)).toBe(0)
  release(db, offline)
  at('2026-12-10T20:00:00')
  const current = acquire(db, 'public')
  expect(await drain(db, current)).toBe(0)
  release(db, current)
  at('2026-12-11T06:00:00')
  const next = acquire(db, 'core')
  expect(planDue(db, next)).toBe(0)
  expect(queue(db, 'core', now()).tasks.map(t => t.feed)).toEqual(['treasury','ecb'])
  expect(fetch).not.toHaveBeenCalled()
})

it('补采临近新窗口时先前失败的冷却仍持续，人工暂停需显式恢复', async () => {
  const { db } = fixture()
  const owner = acquire(db, 'core')
  for (const provider of ['treasury','ecb','eurostat']) setPause(db, provider, true)
  expect(() => setPause(db, 'bls', false)).toThrow('invalid_provider')
  at('2026-12-11T19:29:50')
  expect(await drain(db, owner)).toBe(0)
  const request = vi.fn<typeof fetch>(async () => { throw Error('offline') })
  setPause(db, 'eurostat', false)
  expect(await drain(db, owner, { request })).toBe(1)
  at('2026-12-11T19:30:00')
  expect(await drain(db, owner, { request })).toBe(0)
  expect(residentStatus(db)).toMatchObject({ summary: { backoff: 16 } })
  at('2026-12-11T19:30:50')
  expect(await drain(db, owner, { request })).toBe(1)
})

it('没有已知交易日的月表不会因 HTTP 404 触发漏报，已有交易日时会报告缺口', async () => {
  const { db } = fixture()
  const owner = acquire(db, 'core')
  await drain(db, owner, { request: async () => new Response('', { status: 404 }) })
  const status = residentStatus(db)
  expect(status.alerts).toContain('session_gap')
  expect(status.sessionChecks).toContainEqual(expect.objectContaining({ family: 'ECB-FX', missing: expect.arrayContaining(['2026-12-08']) }))
})

it('启动备份错误可见，成功后解除告警，进程停止仍可查，回放库不允许调度', async () => {
  const { db, file } = fixture()
  const owner = acquire(db, 'offline')
  await drain(db, owner)
  expect(await backupTick(db, file, owner, now(), async () => { throw Error('secret') })).toEqual({ event: 'backup_failed' })
  expect(residentStatus(db).alerts).toContain('backup_failed')
  await backupTick(db, file, owner, now())
  expect(residentStatus(db)).toMatchObject({ healthy: true, backup: { day: '2026-12-10', retained: 1 } })
  release(db, owner)
  expect(residentStatus(db).state).toBe('stopped')
  const replay = fixture('replay')
  expect(() => acquire(replay.db, 'core')).toThrow('live_database_required')
  expect(residentStatus(replay.db)).toMatchObject({ state: 'unavailable', alerts: ['replay'] })
})

it('计划写入中断时游标和部分任务全部回滚，再次启动不漏同一时刻的第二个源', () => {
  const { db } = fixture()
  const owner = acquire(db, 'core')
  const cursor = clock(db)?.through_at
  db.exec(`CREATE TEMP TRIGGER reject_second BEFORE INSERT ON resident_tasks
    WHEN NEW.feed='ecb' BEGIN SELECT RAISE(ABORT,'interrupted'); END`)
  expect(() => planDue(db, owner)).toThrow('interrupted')
  expect(clock(db)?.through_at).toBe(cursor)
  expect(db.prepare('SELECT count(*) AS n FROM resident_tasks').get()?.n).toBe(0)
  db.exec('DROP TRIGGER reject_second')
  expect(planDue(db, owner)).toBe(2)
  expect(clock(db)?.through_at).toBe(Date.now())
})

it('无新窗口接替的未完成任务跨七天后只标过期并保留待核区间', () => {
  const { db } = fixture()
  at('2026-12-25T17:30:00')
  const owner = acquire(db, 'public')
  planDue(db, owner)
  setPause(db, 'banca-italia', true)
  at('2027-01-01T17:30:00')
  planDue(db, owner)
  const old = () => db.prepare("SELECT retired FROM resident_tasks WHERE feed='it-bonds' AND target='2026-11'").get()
  expect(old()?.retired).toBeNull()
  at('2027-01-01T17:30:00.001')
  planDue(db, owner)
  expect(old()?.retired).toBe('expired')
  expect(clock(db)?.gap_to).toBe(Date.parse('2026-12-25T17:30:00+08:00'))
  expect(residentStatus(db).alerts).toContain('catch_up_limit')
})

it('数据取得后如进程所有权丢失，最后一次请求没有后续请求也不能提交', async () => {
  const { db } = fixture()
  const owner = acquire(db, 'core')
  const delayed = Promise.withResolvers<Response>()
  const request = quotes(4.31)
  request.mockResolvedValueOnce(csv('Date,"2 Yr","10 Yr"\n12/08/2026,3.81,4.31'))
    .mockReturnValueOnce(delayed.promise)
  const work = drain(db, owner, { request })
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2))
  vi.setSystemTime(Date.now() + staleMs)
  acquire(db, 'core')
  delayed.resolve(csv('Date,"10 YR"\n12/08/2026,1.95'))
  await expect(work).rejects.toThrow('collector_lease_lost')
  for (const table of ['releases','observations','collection_runs','derived_values']) {
    expect(db.prepare('SELECT count(*) n FROM ' + table).get()?.n).toBe(0)
  }
})
