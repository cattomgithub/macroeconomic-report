import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeAll, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { buildApi } from '../../server/api.ts'
import { recordRelease } from '../../server/data/store.ts'
import { openReader, openWriter, transaction } from '../../server/db.ts'
import { postFlash } from '../../server/monitor/flashes.ts'
import type { calendar, eventPage, frontPage, operations } from '../../server/reader/desk.ts'
import type { ReaderSeries } from '../../server/reader/markets.ts'
import type { ReaderItem, ReaderReport } from '../../server/reader/reports.ts'
import { replay } from '../../server/replay.ts'
import { yieldComparison } from '../../web/comparison.ts'

const now = '2026-12-28T12:00:00.000Z'
const april = 'reports/monthly-2026-04'
const nfp = 'events/US-NFP/2026-03'
const seed = fileURLToPath(new URL('../../scripts/phase-6/seed.ts', import.meta.url))
const base = '/api/reader/'
let sample: string

beforeAll(() => {
  const dir = mkdtempSync(join(tmpdir(), 'reader-seed-'))
  sample = join(dir, 'sample.sqlite')
  execFileSync(process.execPath, [seed, sample])
  return () => rmSync(dir, { recursive: true, force: true })
})
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(now)
})
afterEach(() => {
  vi.useRealTimers()
})

function fixture(init?: (db: DatabaseSync) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'reader-api-'))
  const file = join(dir, 'sample.sqlite')
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  copyFileSync(sample, file)
  if (init) {
    const db = openWriter(file, 'replay')
    try {
      transaction(db, () => init(db))
    } finally {
      db.close()
    }
  }
  const app = buildApi(file)
  onTestFinished(() => app.close())
  async function get<T>(path: string, at?: string) {
    const url = base + path + (at ? (path.includes('?') ? '&' : '?') + 'asOf=' + at : '')
    const response = await app.inject(url)
    expect(response.statusCode, url).toBe(200)
    expect(response.headers).toMatchObject({
      'cache-control': 'no-store',
      'x-report-dataset': 'replay',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'cross-origin-resource-policy': 'same-origin',
    })
    const payload = response.json<{ dataset: string; asOf: string; result: T }>()
    expect(payload).toMatchObject({ dataset: 'replay', asOf: at ?? now })
    return payload.result
  }
  return { app, get, file }
}

it('跨资产列表沿用首页走势，不向缺值或未授权指标附加历史数据', async () => {
  const { get } = fixture()
  type Quotes = Pick<ReturnType<typeof frontPage>, 'markets'>
  const early = await get<Quotes>('data', '2026-03-29T12:00:00.000Z')
  expect(early.markets.every((m) => m.value === null && !('spark' in m))).toBe(true)
  const { markets } = await get<Quotes>('data')
  expect(markets).toEqual((await get<Quotes>('home')).markets)
  expect(markets.find((m) => m.id === 'us.ust.10y')?.spark?.at(-1)).toEqual({
    period: '2026-04-13',
    value: 4.3,
  })
  expect(markets.filter((m) => m.value === null).every((m) => !('spark' in m))).toBe(true)
})

it('首页区分无报告、迟发日报、附意见稿及最新研究，正文和观点沿用同一版引用', async () => {
  const { get, app } = fixture()
  const empty = await get<ReturnType<typeof frontPage>>('home', '2026-03-29T12:00:00.000Z')
  expect(empty).toMatchObject({ latest: null, reports: [], edition: null, lastDaily: null, calendar: [] })
  expect(empty.markets.every((m) => m.value === null)).toBe(true)
  const page = await get<ReturnType<typeof frontPage>>('home')
  expect(page.edition).toMatchObject({
    report: { period: '2026-04-14' },
    state: 'retryable',
    errorCode: 'cli_timeout',
  })
  expect(page.lastDaily).toMatchObject({ period: '2026-04-13', version: 1 })
  expect(page.markets).toContainEqual(expect.objectContaining({ id: 'us.ust.10y', value: 4.3, stale: true }))
  const index = await get<ReaderItem[]>('reports')
  expect(page.reports).toEqual(index)
  expect(new Set(index.map((i) => i.kind))).toEqual(new Set(['daily', 'weekly', 'monthly', 'quarterly', 'event']))
  const current = await get<ReaderReport>(april)
  expect(page.latest).toEqual(current)
  expect(current).toMatchObject({
    ...index[0],
    id: 'monthly-2026-04',
    version: 1,
    previous: { id: 'monthly-2026-03', version: 1 },
  })
  const previous = await get<ReaderReport>('reports/monthly-2026-03?version=1')
  expect(current.previous?.allocations).toEqual(previous.allocations)
  expect(previous.allocations.find((a) => a.asset === '债券')?.stance).toBe('暂不判断')
  const bond = current.allocations.find((a) => a.asset === '债券')!
  expect(bond).toMatchObject({
    stance: '中性',
    horizon: expect.any(String),
    support: expect.any(String),
    counter: expect.any(String),
    invalidation: expect.any(String),
    outcome: null,
  })
  const section = current.parts.find((p) => p.position === bond.position)!
  expect(section).toMatchObject({ text: bond.text, kind: 'allocation', heading: '债券' })
  expect(section.evidence).toContainEqual(
    expect.objectContaining({ indicatorId: 'us.ust.10y', period: '2026-04-13' }),
  )
  const reserved = await get<ReaderReport>('reports/quarterly-2026-Q1')
  expect(reserved).toMatchObject({
    version: null,
    publishedAt: null,
    versions: [],
    warning: expect.stringContaining('保留意见'),
    findings: expect.stringContaining('制造业'),
  })
  expect((await app.inject(base + 'reports/quarterly-2026-Q1?version=1')).statusCode).toBe(404)
  expect(await get('updates/quarterly-2026-Q1')).toEqual({
    latest: {
      id: reserved.id,
      warning: reserved.warning,
      changes: null,
      availableAt: reserved.availableAt,
      version: null,
    },
    suspended: false,
    progress: null,
  })
  expect((await app.inject(base + 'reports/quarterly-2026-Q1?asOf=2026-04-30T00:59:59.999Z')).statusCode).toBe(404)
})

it('首页收益率只比较本版相同日期和口径的成对观测，保留零值', async () => {
  const { get } = fixture()
  const report = await get<ReaderReport>(april)
  const facts = report.parts.find((p) => p.position === 1)!.evidence
  const [first, ...rest] = facts
  const pair = yieldComparison(facts.toReversed())
  expect(pair?.dates).toEqual(['2026-04-10', '2026-04-13'])
  expect(pair?.points).toHaveLength(3)
  expect(yieldComparison([{ ...first, value: 0 }, ...rest])?.points[0].earlier).toBe(0)
  for (const change of [
    { period: '2026-04-09' },
    { period: '2026-04-13' },
    { value: null },
    { source: '其他来源' },
    { unit: '基点' },
    { basis: '其他口径' },
    { scope: '其他范围' },
  ])
    expect(yieldComparison([{ ...first, ...change }, ...rest])).toBeUndefined()
  expect(yieldComparison(rest)).toBeUndefined()
  expect(yieldComparison([first, ...facts])).toBeUndefined()
})

it('运行中发布新版与逾期点评，同一链接显示进展，切换版本不改变旧稿和历史时间序列', async () => {
  const { app, get, file } = fixture()
  type Event = NonNullable<ReturnType<typeof eventPage>>
  const event = (at?: string) => get<Event>(nfp, at)
  expect(await event('2026-04-03T12:30:46.999Z')).toMatchObject({ flash: null, analysis: null })
  const delayed = await event()
  expect(delayed).toMatchObject({ status: 'reviewing', analysis: null, research: { overdue: true } })
  expect(delayed.flash?.content.facts).toContainEqual(
    expect.objectContaining({
      value: 178000,
      previous: -133000,
      period: '2026-03',
      consensus: null,
      surprise: null,
    }),
  )
  expect(JSON.stringify(delayed)).not.toContain('非农就业由减转增')
  expect((await app.inject(base + 'reports/US-NFP-2026-03')).statusCode).toBe(404)
  const rows = await get<ReturnType<typeof calendar>>('calendar')
  expect(rows.filter((r) => r.family === 'US-NFP' && r.period === '2026-03')).toMatchObject([
    { state: 'reviewing', flash: true, overdue: true },
  ])
  expect(rows.some((r) => !r.flash && r.state === 'scheduled')).toBe(true)
  const first = await get<ReaderReport>(april)
  const series = 'series/jp.gdp.annualized'
  const old = await get<ReaderSeries>(series, first.cutoff)
  expect(old.points).toMatchObject([{ period: '2026-Q1', value: 2.1, alternatives: [] }])
  expect((await get<ReaderSeries>(series)).points).toMatchObject([{ value: 1.8, alternatives: [{ value: 2.1 }] }])
  execFileSync(process.execPath, [seed, file, 'update'])
  expect(await event('2026-04-03T13:01:47.000Z')).toMatchObject({ analysis: null, status: 'reviewing' })
  const final = await event()
  expect(final).toMatchObject({
    status: 'published',
    flash: delayed.flash,
    analysis: { id: 'US-NFP-2026-03', version: 1 },
  })
  expect(final.analysis).toEqual(await get('reports/US-NFP-2026-03?version=1'))
  const latest = await get<ReaderReport>(april)
  expect(latest).toMatchObject({ version: 2, versions: [{ version: 1 }, { version: 2 }] })
  expect(latest.summary).not.toBe(first.summary)
  const pinned = await get<ReaderReport>(april + '?version=1')
  expect(pinned.parts).toEqual(first.parts)
  expect(pinned.summary).toEqual(first.summary)
  for (const report of [pinned, latest]) {
    expect(report.parts.flatMap((p) => p.evidence).every((f) => f.knownAt <= report.cutoff)).toBe(true)
    for (const part of [
      report.parts.find((p) => p.heading === '日本'),
      report.parts.find((p) => p.kind === 'chart'),
    ]) {
      expect(part?.evidence.find((f) => f.indicatorId === 'jp.gdp.annualized')).toMatchObject({
        value: report.version === 1 ? 2.1 : 1.8,
        basis: '2020 年基准，季调环比折年',
        unit: '%',
        source: '日本内阁府 ESRI',
      })
    }
  }
  expect(await get(april, first.availableAt)).toEqual(first)
  expect(await get('updates/monthly-2026-04', first.availableAt)).toMatchObject({ latest: { version: 1 } })
  expect(await get('updates/monthly-2026-04')).toMatchObject({ latest: { version: 2 } })
  expect((await app.inject(base + april + '?version=2&asOf=' + first.availableAt)).statusCode).toBe(404)
  expect(await get(series, first.cutoff)).toEqual(old)
})

it('任务只读，保留认证错误与最后成功时间，隐藏供应商原值、请求细节和凭据', async () => {
  const { file, get, app } = fixture((db) => {
    db.exec(`INSERT INTO commercial_receipts VALUES
      (1,'fuyao','private-action','2026-12-27T02:00:00.000Z','ok',1,hex(zeroblob(32))),
      (2,'fuyao','private-action','2026-12-27T03:00:00.000Z','auth',1,hex(zeroblob(32)))`)
    recordRelease(db, {
      family: 'CN-INDICES',
      sourceId: 'fuyao',
      period: '2026-12-25',
      zone: 'Asia/Shanghai',
      vintage: 'daily',
      locator: 'private-locator',
      url: 'https://example.org/private-price',
      releasedAt: now,
      timeBasis: 'valuation',
      firstSeenAt: now,
      knownAt: now,
      plannedAt: null,
      observations: [
        { indicatorId: 'equity.csi300', period: '2026-12-25', value: 1234567, previous: 3456789, before: null },
      ],
    })
  })
  const observer = openReader(file)
  onTestFinished(() => observer.close())
  const generation = () => observer.prepare('PRAGMA data_version').get()?.data_version
  const before = generation()
  const tasks = await get<ReturnType<typeof operations>>('tasks')
  expect(tasks.channels.find((c) => c.provider === 'fuyao')).toMatchObject({
    outcome: 'auth',
    at: '2026-12-27T03:00:00.000Z',
    lastSuccess: '2026-12-27T02:00:00.000Z',
  })
  expect(tasks.jobs.some((j) => j.state === 'retryable' && j.errorCode === 'cli_timeout')).toBe(true)
  const privateSeries = await get<ReaderSeries>('series/equity.csi300')
  expect(privateSeries).toMatchObject({ points: [], reason: expect.stringContaining('授权') })
  for (const data of [privateSeries, tasks, await get('data'), await get('home')]) {
    expect(JSON.stringify(data)).not.toMatch(/1234567|3456789|private-|leaseUntil|token|research_packets|draftId/)
  }
  expect((await app.inject({ method: 'POST', url: base + 'tasks', payload: { action: 'retry' } })).statusCode).toBe(
    404,
  )
  const historic = await app.inject(base + 'tasks?asOf=2026-04-01T00:00:00.000Z')
  expect(historic.statusCode).toBe(400)
  expect(historic.json()).toEqual({ error: 'current_status_only' })
  expect(generation()).toBe(before)
})

it('公告快讯和时间线仅返回公开的内容字段', async () => {
  const family = 'NEWS-FED-SWAPS'
  const period = '2023-03-19'
  const at = period + 'T21:17:00.000Z'
  const url = 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20230319a.htm'
  const { get } = fixture((db) => {
    db.prepare('INSERT INTO events VALUES(?,?)').run(family, period)
    const row = db
      .prepare(
        `INSERT INTO incident_evidence (family,period,kind,url,observed_at)
      VALUES (?,?,'original',?,?)`,
      )
      .run(family, period, url, at)
    postFlash(db, {
      family,
      period,
      level: 'S',
      firstSeenAt: at,
      releasedAt: null,
      verifiedAt: at,
      incidentId: Number(row.lastInsertRowid),
      content: {
        type: 'incident',
        title: '央行公告',
        source: '美联储',
        impact: '美元互换',
        url,
        private: 'nonpublic-note',
      },
    })
  })
  const result = await get('events/' + family + '/' + period)
  const entry = { content: { title: '央行公告', source: '美联储', url } }
  expect(result).toMatchObject({ flash: entry, timeline: [entry], analysis: null })
  expect(JSON.stringify(result)).not.toContain('nonpublic-note')
})

it('拒绝无效或未来截点、重复参数和无效版号，未知资源与私有路径无内容可读', async () => {
  const { app } = fixture()
  for (const [suffix, error] of [
    ['asOf=2026-02-29T12:00:00.000Z', 'invalid_cutoff'],
    ['asOf=' + now + '&asOf=' + now, 'invalid_cutoff'],
    ['asOf=2026-12-28T12:00:00.001Z', 'future_cutoff'],
    ['version=1&version=2', 'invalid_version'],
    ['version=0', 'invalid_version'],
    ['version=1.5', 'invalid_version'],
    ['version=9007199254740992', 'invalid_version'],
  ]) {
    const response = await app.inject(base + april + '?' + suffix)
    expect(response.statusCode, suffix).toBe(400)
    expect(response.json()).toEqual({ error })
  }
  for (const url of [
    base + 'events/US-CPI/2026-13',
    base + 'series/unknown',
    base + 'reports/unknown',
    base + april + '?version=99',
    '/.local/private.sqlite',
    '/server/db.ts',
    '/assets/private.sqlite',
  ]) {
    const response = await app.inject(url)
    expect(response.statusCode, url).toBe(404)
    expect(response.json()).toEqual({ error: 'not_found' })
  }
})

it('009 版本仍可通过原报告接口查正式版本，阅读站说明迁移要求且不升级数据库', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'reader-old-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'old.sqlite')
  const root = new URL('../../server/migrations/', import.meta.url)
  const db = new DatabaseSync(file)
  try {
    db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE schema_migrations (
      name TEXT PRIMARY KEY, digest TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP) STRICT`)
    for (const name of readdirSync(root)
      .filter((f) => f.endsWith('.sql'))
      .sort()
      .slice(0, 9)) {
      const sql = readFileSync(new URL(name, root), 'utf8')
      db.exec(sql)
      db.prepare('INSERT INTO schema_migrations(name,digest) VALUES(?,?)').run(
        name,
        createHash('sha256').update(sql).digest('hex'),
      )
    }
    db.exec("INSERT INTO project VALUES(1,'replay')")
    replay(db)
  } finally {
    db.close()
  }
  const app = buildApi(file)
  try {
    const report = await app.inject('/api/reports/EA-HICP-2026-03?version=1')
    expect(report.json().report).toMatchObject({ version: 1, changes: '首版' })
    for (const path of ['home', 'calendar', 'tasks', 'reports']) {
      const response = await app.inject(base + path)
      expect(response.statusCode).toBe(503)
      expect(response.json()).toEqual({ error: 'migration_required' })
    }
  } finally {
    await app.close()
  }
  expect(() => openReader(file)).toThrow('migration_required')
})
