import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { buildApi } from '../../server/api.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { collectBatch } from '../../server/collection/pipeline.ts'
import { acquire, planDue, release, setPause } from '../../server/collection/residentPlan.ts'
import { drain, queue } from '../../server/collection/residentQueue.ts'
import { runSlot } from '../../server/collection/schedule.ts'
import { releases } from '../../server/data/fixtures.ts'
import { recordRelease } from '../../server/data/store.ts'
import { openWriter, type Dataset } from '../../server/db.ts'
import { upsertCalendar } from '../../server/monitor/calendar.ts'
import { demo } from '../../server/monitor/demo.ts'
import { listEditions } from '../../server/monitor/editions.ts'
import { listFlashes, rulesAt, setRules } from '../../server/monitor/flashes.ts'
import { readEvent } from '../../server/monitor/reading.ts'
import { replayTick, residentTick } from '../../server/monitor/scheduler.ts'
import { backupDatabase, restoreDatabase } from '../../server/recovery.ts'

const cpi = releases.find(r => r.family === 'US-CPI')!
const now = '2026-04-10T12:31:00.000Z'
const later = '2026-04-10T13:32:00.000Z'
const path = '/api/events/US-CPI/2026-03'
const input = { ...cpi, firstSeenAt: now, knownAt: now }
const freeze = (at: string) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(at) }
afterEach(() => vi.useRealTimers())

function scenario(mode: Dataset = 'replay') {
  const dir = mkdtempSync(join(tmpdir(), 'macro-monitor-'))
  const file = join(dir, 'monitor.sqlite')
  const db = openWriter(file, mode)
  initializeCatalog(db)
  const app = buildApi(file)
  onTestFinished(async () => {
    await app.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { db, app, file, get: (url: string) => app.inject(url) }
}

it('同一链接从计划、核验、超时到定稿，始终按当时可见的完整版本读取', async () => {
  const { db, get, app } = scenario()
  demo(db)
  demo(db)
  const event = async (time: string) => (await get(path + '?asOf=2026-04-10T' + time + 'Z')).json()
  expect(await event('12:29:59')).toMatchObject({ status: 'scheduled', flash: null, analysis: null, releases: [] })
  expect((await event('12:30:46')).flash).toBeNull()
  const flash = await event('12:30:47')
  expect(flash.flash).toMatchObject({ version: 1, href: path, level: 'S', discoveryLagMs: 45000,
    firstSeenAt: '2026-04-10T12:30:45.000Z', verifiedAt: '2026-04-10T12:30:47.000Z' })
  expect(flash.flash.content.facts).toHaveLength(4)
  expect(flash.flash.content.facts.every((f: { surprise: number | null }) => f.surprise === null)).toBe(true)
  const delayed = await event('13:02:00')
  expect(delayed).toMatchObject({ status: 'reviewing', analysis: null, research: { overdue: true } })
  expect(JSON.stringify(delayed)).not.toMatch(/模拟撰稿|模拟独立审阅|draftId|模拟复核|token|findings/)
  expect((await event('13:02:51')).analysis).toBeNull()
  expect(await event('13:02:52')).toMatchObject({ status: 'published', analysis: { version: 1 },
    research: { overdue: true, publishedAt: '2026-04-10T13:02:52.000Z' } })
  const editions = (await get('/api/editions')).json().editions
  expect(editions.filter((t: { report: { eventFamily: string | null } }) => t.report.eventFamily === 'US-CPI')).toHaveLength(1)
  expect((await get('/api/flashes')).json().flashes).toHaveLength(6)
  expect((await get('/api/events/US-UST/2026-04-10')).json()).toMatchObject({ status: 'recorded', flash: null, research: null })
  const japan = (await get('/api/events/JP-GDP/2026-Q1')).json()
  expect(japan.flash.content.signals).toContainEqual(expect.objectContaining({ code: 'revision', change: -0.3 }))
  const flow = (await get('/api/events/CN-AFRE/2026-Q1')).json().flash.content.facts
  expect(flow).toMatchObject([{ period: '2026-Q1', indicatorId: 'cn.afre.ytd' }, { period: '2026-03', indicatorId: 'cn.afre.stock' }])
  for (const route of ['calendar','flashes','editions','monitor']) {
    const response = await get('/api/' + route)
    expect(response.statusCode).toBe(200)
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.headers['x-report-dataset']).toBe('replay')
    expect(response.payload).not.toMatch(/leaseUntil|token|worker|findings|模拟独立审阅|draftId/)
    if (route !== 'monitor') expect((await get('/api/' + route + '?asOf=0')).statusCode).toBe(400)
    expect((await app.inject({ method: 'POST', url: '/api/' + route })).statusCode).toBe(404)
  }
})

it('快讯落库中断会回滚队列和游标，隔离恢复、时钟回退和旧版重放均不重复', async () => {
  const { db, file, get } = scenario()
  replayTick(db, '2026-04-09T15:59:59.000Z')
  recordRelease(db, input)
  db.exec("CREATE TEMP TRIGGER stop_flash BEFORE INSERT ON event_flashes BEGIN SELECT raise(ABORT,'interrupted'); END")
  expect(() => replayTick(db, now)).toThrow('interrupted')
  expect(listEditions(db, now).some(t => t.level)).toBe(false)
  expect(db.prepare('SELECT through_at FROM monitor_state').get()?.through_at).toBe('2026-04-09T15:59:59.000Z')
  expect(db.prepare('SELECT 1 FROM monitor_decisions').get()).toBeUndefined()
  db.exec('DROP TRIGGER stop_flash')
  db.exec('BEGIN IMMEDIATE')
  expect(replayTick(db, now).processed.flash).toBe(1)
  expect((await get('/api/flashes')).json().flashes).toEqual([])
  db.exec('COMMIT')
  expect((await get('/api/flashes')).json().flashes).toHaveLength(1)
  await backupDatabase(file, file + '.backup')
  await restoreDatabase(file + '.backup', file + '.restored')
  const copy = openWriter(file + '.restored', 'replay')
  try {
    expect(replayTick(copy, later).processed.flash).toBe(0)
    expect(listEditions(copy, later).filter(q => q.level)).toHaveLength(1)
    expect(() => replayTick(copy, now)).toThrow('clock_regressed')
    expect(listFlashes(copy, later)).toEqual(listFlashes(db, later))
    expect(() => db.exec("UPDATE event_flashes SET level='A'")).toThrow('immutable_flash')
  } finally { copy.close() }
})

it('同一份数据重复收到不发第二条，官方更正保留原值并暂停旧判断，按时间回看不串版', async () => {
  const { db, get } = scenario()
  demo(db)
  const first = (await get(path)).json()
  const duplicate = '2026-06-09T01:00:00.000Z'
  recordRelease(db, { ...input, vintage: 'revision', firstSeenAt: duplicate, knownAt: duplicate })
  expect(replayTick(db, duplicate).processed.recorded).toBe(1)
  const corrected = '2026-06-09T02:00:00.000Z'
  recordRelease(db, { ...input, vintage: 'correction', firstSeenAt: corrected, knownAt: corrected,
    observations: input.observations.map((o, i) => i ? o : { ...o, before: o.value, value: o.value + 0.1 }) })
  expect(replayTick(db, corrected).processed.flash).toBe(1)
  const result = (await get(path)).json()
  expect(result).toMatchObject({ status: 'queued', analysis: null, flash: { href: path, version: 2 } })
  expect(result.timeline).toHaveLength(2)
  expect(result.timeline[0]).toEqual(first.flash)
  expect(result.flash.content.facts[0].revision).toBe(0.1)
  expect((await get(path + '?asOf=' + duplicate)).json().analysis).toEqual(first.analysis)
  expect((await get('/api/reports/US-CPI-2026-03?version=1')).json().report).toEqual(first.analysis)
})

it('正式库只处理定时采集的新增版本，跨进程补查真实写入时间，回填、通知和快照不发快讯', async () => {
  freeze(now)
  const { db } = scenario('live')
  const owner = acquire(db, 'public')
  expect(() => replayTick(db, now)).toThrow('replay_database_required')
  expect(() => demo(db)).toThrow('replay_database_required')
  residentTick(db, owner)
  const nfp = releases.find(r => r.family === 'US-NFP')!
  const manual = await collectBatch(db, 'nfp', nfp.period, runSlot(new Date(), 'manual'), async () => [{ ...nfp, knownAt: now, firstSeenAt: now }])
  expect(manual.inserted).toBe(1)
  db.prepare('INSERT INTO release_evidence VALUES (?,?,?,?,?,?)').run('US-CPI', '2026-03', 'notice',
    'https://www.bls.gov/', now, '{}')
  expect(residentTick(db, owner).processed.flash).toBe(0)
  const run = await collectBatch(db, 'cpi', cpi.period, runSlot(new Date(), 'scheduled'), async () => [input])
  expect(run.inserted).toBe(1)
  release(db, owner)
  vi.setSystemTime(later)
  const second = acquire(db, 'public')
  expect(() => residentTick(db, owner)).toThrow('collector_lease_lost')
  expect(residentTick(db, second).processed.flash).toBe(1)
  expect(residentTick(db, second).processed.flash).toBe(0)
  expect(listFlashes(db, now)).toEqual([])
  expect(listFlashes(db, later)).toMatchObject([{ family: 'US-CPI', firstSeenAt: now, verifiedAt: later, publishedAt: later }])
  expect(listEditions(db, later).filter(t => t.level)).toHaveLength(1)
  expect(readEvent(db, 'US-NFP', nfp.period, later)).toBeUndefined()
})

it('发布时规则被冻结，后来更改阈值不会倒推旧版', () => {
  freeze('2026-06-01T00:00:00.000Z')
  const { db } = scenario()
  setRules(db, { 'jp.gdp.annualized': { revision: 0.4 } })
  vi.setSystemTime('2026-07-01T00:00:00.000Z')
  setRules(db, { 'jp.gdp.annualized': { revision: 0.2 } })
  expect(() => setRules(db, { invalid: { reversal: 0 } })).toThrow('invalid_signal_rules')
  expect(rulesAt(db, '2026-06-15T00:00:00.000Z').overrides).toEqual({ 'jp.gdp.annualized': { revision: 0.4 } })
  replayTick(db, '2026-05-01T00:00:00.000Z')
  for (const r of releases.filter(r => r.family === 'JP-GDP')) recordRelease(db, r)
  expect(replayTick(db, new Date().toISOString()).processed.flash).toBe(0)
})

it('美联储节日改期复用已有 05:55 检查，未获持续访问的来源不加入常驻队列', () => {
  freeze('2026-12-28T12:30:00.000Z')
  const { db } = scenario('live')
  const owner = acquire(db, 'public')
  residentTick(db, owner)
  vi.setSystemTime('2026-12-28T21:30:00.000Z')
  expect(residentTick(db, owner).checks).toBe(0)
  vi.setSystemTime('2026-12-28T21:55:01.000Z')
  expect(residentTick(db, owner).checks).toBe(1)
  planDue(db, owner)
  expect(residentTick(db, owner).checks).toBe(0)
  expect(db.prepare("SELECT job_key FROM resident_tasks WHERE feed='fed'").all()).toEqual([
    { job_key: 'collect:fed:2026-12:2026-12-29:scheduled:0545' },
  ])
  vi.setSystemTime('2027-01-13T14:00:00.000Z')
  residentTick(db, owner)
  expect(db.prepare("SELECT 1 FROM resident_tasks WHERE feed IN ('pmi','cpi','pbc','nfp','jp-gdp')").get()).toBeUndefined()
})

it('专用核查受暂停、取消与重启约束，核查只能使用固定采集器', async () => {
  freeze('2026-04-09T16:01:00.000Z')
  const { db } = scenario('live')
  const owner = acquire(db, 'public')
  const calendar = { family: 'US-PCE', period: '2026-03', date: '2026-04-09', zone: 'America/New_York',
    time: '12:02', source: 'https://example.invalid/calendar', observedAt: new Date().toISOString() }
  upsertCalendar(db, calendar)
  expect(residentTick(db, owner).checks).toBe(0)
  vi.setSystemTime('2026-04-09T16:03:00.000Z')
  expect(residentTick(db, owner).checks).toBe(1)
  setPause(db, 'bea', true)
  expect(queue(db, 'public', new Date()).tasks[0].state).toBe('operator_paused')
  upsertCalendar(db, { ...calendar, status: 'cancelled', observedAt: new Date().toISOString() })
  setPause(db, 'bea', false)
  const request = vi.fn<typeof fetch>()
  await drain(db, owner, { request })
  expect(request).not.toHaveBeenCalled()
  expect(db.prepare('SELECT retired FROM resident_tasks').get()?.retired).toBe('superseded')
  expect(listFlashes(db, now)).toEqual([])
})

it('未发布的 404 与网络失败分开处理，重启后按 15 和 60 分钟复查，三次空查后停止', async () => {
  freeze('2026-04-09T16:01:00.000Z')
  const { db } = scenario('live')
  let owner = acquire(db, 'public')
  upsertCalendar(db, { family: 'US-PCE', period: '2026-03', date: '2026-04-09', zone: 'America/New_York',
    time: '12:02', source: 'https://example.invalid/calendar', observedAt: new Date().toISOString() })
  for (const [minute, due] of [[2,1], [16,0], [17,1], [76,0], [77,1], [150,0]]) {
    vi.setSystemTime(Date.parse('2026-04-09T16:00:00.000Z') + minute * 60_000)
    expect(residentTick(db, owner).checks).toBe(due)
    if (due) {
      const key = String(db.prepare('SELECT job_key FROM calendar_checks ORDER BY created_at DESC').get()!.job_key)
      const result = await collectBatch(db, 'pce', '2026-03', key.slice('collect:pce:2026-03:'.length),
        async () => { throw Error('http_404') })
      expect(result.status).toBe('pending')
      release(db, owner)
      owner = acquire(db, 'public')
    }
  }
  expect(listFlashes(db, now)).toHaveLength(0)
})
