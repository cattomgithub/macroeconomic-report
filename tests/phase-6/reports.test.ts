import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { expect, it, onTestFinished } from 'vitest'
import { releases } from '../../server/data/fixtures.ts'
import { recordRelease } from '../../server/data/store.ts'
import { openReader, openWriter, transaction } from '../../server/db.ts'
import { listEditions, publishDue, scheduleEditions } from '../../server/monitor/editions.ts'
import { postFlash, processInputs } from '../../server/monitor/flashes.ts'
import { readerIndex, readerReport } from '../../server/reader/reports.ts'
import { replay } from '../../server/replay.ts'
import { prepareTrial, slots, verified } from '../../server/research/trial.ts'
import type { Model } from '../../server/research/types.ts'
import { workOnce } from '../../server/research/worker.ts'
import { sampleDraft, sampleReview } from '../phase-5/sample.ts'

const later = '2026-12-01T00:00:00.000Z'
const cpi = 'US-CPI-2026-03'
const prose = '偏有利。期限：短期；变化：维持原判断；依据：价格回落；反证：成本上升；失效条件：供应再度紧张。'

function fixture(init: (db: DatabaseSync) => void = prepareTrial) {
  const dir = mkdtempSync(join(tmpdir(), 'reader-'))
  const file = join(dir, 'reports.sqlite')
  const db = openWriter(file, 'replay')
  const reader = openReader(file, 'report')
  onTestFinished(() => {
    reader.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  init(db)
  return { db, reader }
}

// The offline worker still performs all publication, cutoff and source checks.
async function run(
  db: DatabaseSync,
  id: string,
  verdict: 'approved' | 'revise' | 'blocked' = 'approved',
  limit: 2 | 3 = 3,
) {
  const task = listEditions(db, later, id)[0]
  let clock = Date.parse(task.cutoff)
  const model: Model = async (role, prompt) => {
    clock += 1000
    if (role === 'reviewer') return sampleReview(verdict)
    const sample = JSON.parse(sampleDraft(JSON.parse(prompt.split('\n').at(-1)!).evidence))
    for (const block of sample.sections) if (block.heading === '股票') block.text = prose
    return JSON.stringify(sample)
  }
  const job = await workOnce(db, { now: () => clock, model, key: task.jobKey, maxCallsPerRole: limit })
  expect(job?.result).toBe(verdict)
  if (!task.level) publishDue(db, task.targetAt)
  return task
}

it('keeps issue, chart, summary, citation and change log on one published version at the requested instant', () => {
  const { reader } = fixture(replay)
  const id = 'EA-HICP-2026-03'
  const at = '2026-04-16T09:01:00.000Z'
  expect(readerIndex(reader, '2026-03-01T00:00:00.000Z')).toEqual([])
  expect(readerReport(reader, id, 2, at)).toBeNull()
  const first = readerReport(reader, id, undefined, at)!
  expect(first).toMatchObject({
    version: 1,
    summary: '全项目同比初值为 2.5%。',
    changes: '首版',
    versions: [{ version: 1 }],
    topics: expect.arrayContaining(['通胀']),
    warning: null,
    findings: null,
  })
  expect(first.parts.find((p) => p.kind === 'chart')?.evidence).toMatchObject([
    { value: 2.5, unit: '%', source: 'Eurostat', releasePeriod: '2026-03', period: '2026-03' },
  ])
  const next = readerReport(reader, id, undefined, later)!
  expect(next).toMatchObject({
    version: 2,
    versions: [{ version: 1 }, { version: 2 }],
    summary: '全项目同比终值为 2.6%。',
  })
  expect(next.parts.find((p) => p.kind === 'chart')?.evidence.map((f) => f.value)).toEqual([2.5, 2.6])
  expect(readerReport(reader, id, 1, later)?.parts).toEqual(first.parts)
  expect(readerIndex(reader, later)[0]).toMatchObject({ id, version: 2, availableAt: next.publishedAt })
  expect(JSON.stringify([next, readerIndex(reader, later)])).not.toMatch(
    /退修样本|请补充|模拟通过|jobKey|draftId|research_packets/,
  )
})

it('shows the reservation and last review only after three valid rounds and the target time', async () => {
  const { db, reader } = fixture()
  const id = 'daily-2026-04-13'
  const task = await run(db, id, 'blocked')
  expect(readerIndex(reader, slots.daily)).toEqual([])
  expect(readerReport(reader, id, undefined, slots.daily)).toBeNull()
  const [entry] = readerIndex(reader, task.targetAt)
  expect(entry).toMatchObject({
    availableAt: task.targetAt,
    version: null,
    publishedAt: null,
    warning: expect.stringContaining('关键事实未核实'),
    findings: '请核查数字。',
  })
  expect(readerReport(reader, id, undefined, later)).toMatchObject({ ...entry, versions: [] })
  expect(readerReport(reader, id, 1, later)).toBeNull()
})

it('keeps unresolved two-review drafts and findings out of both endpoints', async () => {
  const { db, reader } = fixture()
  await run(db, cpi, 'revise', 2)
  expect(readerIndex(reader, later)).toEqual([])
  expect(readerReport(reader, cpi, undefined, later)).toBeNull()
})

it('projects the exact cited source, preserves historical allocations and never invents an outcome or fills a gap', async () => {
  const { db, reader } = fixture()
  await run(db, 'monthly-2026-03')
  const march = readerReport(reader, 'monthly-2026-03', 1, later)!
  expect(march.previous).toBeNull()
  expect(march.allocations).toHaveLength(5)
  expect(march.allocations[0]).toMatchObject({
    asset: '股票',
    stance: '偏有利',
    horizon: '短期',
    change: '维持原判断',
    support: '价格回落',
    counter: '成本上升',
    invalidation: '供应再度紧张。',
    outcome: null,
  })
  expect(march.allocations[1].stance).toBe('暂不判断')
  const section = march.parts.find((p) => p.position === march.allocations[0].position)!
  expect(section.text).toBe(march.allocations[0].text)
  expect(section.evidence.every((f) => f.knownAt <= march.cutoff)).toBe(true)
  expect(section.evidence.every((f) => f.url?.startsWith('https://'))).toBe(true)
  expect(section.evidence.find((f) => f.indicatorId === 'cn.afre.stock')).toMatchObject({
    period: '2026-03',
    releasePeriod: '2026-Q1',
    basis: '月末余额',
    source: '中国人民银行',
  })
  for (const month of ['05', '07']) {
    const time = '2026-' + month + '-19T22:00:00.000Z'
    scheduleEditions(db, time, time, 'monthly')
  }
  await run(db, 'monthly-2026-04')
  expect(readerIndex(reader, later)[0].previous).toEqual({
    id: march.id,
    period: march.period,
    version: 1,
    allocations: march.allocations,
  })
  await run(db, 'monthly-2026-06')
  expect(readerIndex(reader, later)[0].previous).toBeNull()
})

it('does not invent a predecessor if a backfilled edition was absent from the frozen research history', async () => {
  const { db, reader } = fixture()
  const next = '2026-05-19T22:00:00.000Z'
  scheduleEditions(db, next, next, 'monthly')
  await run(db, 'monthly-2026-04')
  await run(db, 'monthly-2026-03')
  expect(readerIndex(reader, later)).toHaveLength(2)
  expect(readerReport(reader, 'monthly-2026-04', 1, later)?.previous).toBeNull()
})

it('suspends corrected commentary, permits explicitly requested history, and retains its original observations', async () => {
  const { db, reader } = fixture()
  await run(db, cpi)
  const at = '2026-04-10T13:00:00.000Z'
  const source = releases.find((r) => r.family === 'US-CPI')!
  const first = readerReport(reader, cpi, undefined, at)!
  recordRelease(db, {
    ...source,
    vintage: 'correction',
    firstSeenAt: at,
    knownAt: at,
    observations: source.observations.map((o) => ({ ...o, value: o.value + 1 })),
  })
  transaction(db, () => processInputs(db, at, verified))
  expect(readerIndex(reader, at)).toEqual([])
  expect(readerReport(reader, cpi, undefined, at)).toBeNull()
  expect(readerReport(reader, cpi, 1, at)).toMatchObject({ suspended: true, parts: first.parts })
  expect(readerReport(reader, cpi, undefined, '2026-04-10T12:59:59.000Z')).toEqual(first)
  await run(db, cpi)
  expect(readerIndex(reader, later)).toMatchObject([{ version: 2, suspended: false }])
  expect(readerReport(reader, cpi, 1, later)?.parts).toEqual(first.parts)
})

it('uses the latest flash version when two corrections share a verification clock', async () => {
  const { db, reader } = fixture()
  const source = releases.find((r) => r.family === 'US-CPI')!
  const at = '2026-04-10T13:00:00.000Z'
  for (const i of [1, 2]) {
    const knownAt = '2026-04-10T12:59:0' + i + '.000Z'
    recordRelease(db, {
      ...source,
      vintage: 'correction.v' + i,
      firstSeenAt: knownAt,
      knownAt,
      observations: source.observations.map((o) => ({ ...o, value: o.value + i })),
    })
    transaction(db, () => processInputs(db, at, verified))
  }
  expect((await run(db, cpi)).version).toBe(3)
  const report = readerReport(reader, cpi, undefined, later)!
  expect(report.suspended).toBe(false)
  expect(report.parts[0].evidence.every((f) => f.vintage === 'correction.v2')).toBe(true)
})

it('hides disputed analysis only from the moment the conflict was identified', async () => {
  const { db, reader } = fixture()
  await run(db, cpi)
  const at = '2026-04-10T13:00:00.000Z'
  const source = releases.find((r) => r.family === 'US-CPI')!
  const id = recordRelease(db, { ...source, vintage: 'correction', firstSeenAt: at, knownAt: at })
  db.prepare("INSERT INTO monitor_decisions VALUES(?,?,NULL,'rejected','source_conflict','[]')").run(id, at)
  expect(readerIndex(reader, '2026-04-10T12:59:59.000Z')).toHaveLength(1)
  expect(readerIndex(reader, at)).toHaveLength(0)
  expect(readerReport(reader, cpi, undefined, at)).toBeNull()
  expect(readerReport(reader, cpi, 1, at)).toMatchObject({ suspended: true, version: 1 })
})

it('returns the bound original without fabricating numerical evidence for announcements', async () => {
  const { db, reader } = fixture()
  const family = 'NEWS-FED-SWAPS'
  const period = '2023-03-19'
  const at = period + 'T21:17:00.000Z'
  const url = 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20230319a.htm'
  transaction(db, () => {
    db.prepare('INSERT INTO events VALUES(?,?)').run(family, period)
    const { lastInsertRowid } = db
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
      incidentId: Number(lastInsertRowid),
      content: { title: '公告', source: '美联储', impact: '美元互换', url, private: 'secret' },
    })
  })
  const id = family + '-' + period
  await run(db, id)
  const report = readerReport(reader, id, 1, later)!
  expect(report.original).toEqual({ title: '公告', source: '美联储', url })
  expect(report.parts.every((p) => !p.evidence.length)).toBe(true)
  expect(JSON.stringify(report)).not.toContain('secret')
})
