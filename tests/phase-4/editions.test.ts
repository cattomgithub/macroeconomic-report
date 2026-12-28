import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { expect, it, onTestFinished, vi } from 'vitest'
import { sources, indicators } from '../../server/data/dictionary.ts'
import { releases } from '../../server/data/fixtures.ts'
import { recordRelease, registerDictionary } from '../../server/data/store.ts'
import { openReader, openWriter, type Dataset } from '../../server/db.ts'
import { claim, enqueue, getJob } from '../../server/jobs.ts'
import { publish, readReport, saveDraft, saveReview, type Draft } from '../../server/reports.ts'
import { claimNextResearch, listEditions, planEditions, publishDue, queueEvent,
  scheduleEditions } from '../../server/monitor/editions.ts'

const sunday = '2026-12-19T22:00:00.000Z' // 12 月 20 日，周报和月报同日
const clock = (seconds = 0) => Date.parse(sunday) + seconds * 1000
const at = (seconds: number) => new Date(clock(seconds)).toISOString()
const worker = (seconds: number) => ({ worker: 'writer', leaseMs: 60_000, now: clock(seconds) })
const event = { family: 'US-CPI', period: '2026-03', level: 'S', cutoff: sunday, now: sunday, version: 1 } as const

function sample(dataset: Dataset = 'replay') {
  const directory = mkdtempSync(join(tmpdir(), 'macro-editions-'))
  const path = join(directory, 'test.sqlite')
  const db = openWriter(path, dataset)
  const reader = openReader(path)
  onTestFinished(() => {
    reader.close()
    db.close()
    rmSync(directory, { recursive: true, force: true })
  })
  registerDictionary(db, sources, indicators)
  for (const r of releases.filter(r => r.family === event.family || r.family === 'JP-GDP')) {
    recordRelease(db, { ...r, firstSeenAt: r.knownAt })
  }
  return { db, reader }
}

function write(db: DatabaseSync, seconds: number) {
  const { lease, report, cutoff } = claimNextResearch(db, worker(seconds))!
  const observations = [Number(db.prepare('SELECT min(id) id FROM observations').get()!.id)]
  const draft: Draft = { report, cutoff, createdAt: at(seconds + 1), title: '回放', author: 'writer', changes: '',
    parts: [{ kind: 'summary', content: '样本', observations }, { kind: 'body', content: '样本', observations }] }
  return { draft, lease }
}

function approve(db: DatabaseSync, draftId: number, seconds: number) {
  const key = 'review:' + draftId
  enqueue(db, { key, kind: 'review', now: clock(seconds) })
  const lease = claim(db, key, { worker: 'reviewer', now: clock(seconds), leaseMs: 60_000 })!
  saveReview(db, lease, { draftId, reviewer: 'reviewer', reviewedAt: at(seconds), verdict: 'approved', findings: '' })
}

it('北京时间日报跨闰日和周末，周一覆盖上周五截点以后的数据', () => {
  const plan = planEditions('2024-02-28T22:00:00.000Z', '2024-03-03T22:00:00.000Z')
  expect(plan.map(e => e.report.id)).toEqual([
    'daily-2024-02-29', 'daily-2024-03-01', 'weekly-2024-03-03', 'daily-2024-03-04',
  ])
  expect(plan.at(-1)).toMatchObject({ startsAt: plan[1].cutoff, cutoff: '2024-03-03T22:00:00.000Z',
    targetAt: '2024-03-03T23:00:00.000Z' })
  expect(planEditions(at(-1), at(-0.001))).toEqual([])
  expect(() => planEditions(sunday, at(-1))).toThrow('invalid_edition_range')
})

it('月报与周报同一时刻各有一期，季报按次季首月末及上季口径出刊', () => {
  expect(planEditions(sunday, sunday)).toMatchObject([
    { report: { id: 'weekly-2026-12-20' }, startsAt: '2026-12-12T22:00:00.000Z', targetAt: at(10_800) },
    { report: { id: 'monthly-2026-11' }, startsAt: '2026-10-31T16:00:00.000Z', targetAt: at(10_800) },
  ])
  const plan = planEditions('2026-12-30T00:00:00.000Z', '2027-05-01T00:00:00.000Z')
  expect(plan.filter(e => e.report.kind === 'quarterly')).toMatchObject([
    { report: { period: '2026-Q4' }, startsAt: '2026-09-30T16:00:00.000Z', targetAt: '2027-01-31T01:00:00.000Z' },
    { report: { period: '2027-Q1' }, startsAt: '2026-12-31T16:00:00.000Z', targetAt: '2027-04-30T01:00:00.000Z' },
  ])
  expect(plan.filter(e => e.report.kind === 'monthly')[0].report.period).toBe('2026-12')
})

it('重启后补齐漏项而不补造实际发布时间，重叠重跑不增新任务', () => {
  const { db, reader } = sample()
  const monday = at(86_400)
  expect(scheduleEditions(db, sunday, monday)).toBe(3)
  expect(scheduleEditions(db, sunday, at(86_401))).toBe(0)
  expect(listEditions(reader, sunday)).toEqual([])
  const tasks = listEditions(reader, monday)
  expect(tasks[0]).toMatchObject({ cutoff: monday, state: 'queued', overdue: false })
  expect(tasks.slice(1)).toMatchObject([{}, {}].map(() =>
    ({ queuedAt: monday, cutoff: sunday, targetAt: at(10_800), state: 'queued', overdue: true, publishedAt: null })))
  expect(publishDue(db, monday)).toBe(0)
})

it('S、A 优先于已排队的长稿，过期研究可重领，采集租约互不干扰', () => {
  const { db } = sample()
  scheduleEditions(db, sunday, sunday)
  const { family, period } = releases.find(r => r.family === 'JP-GDP')!
  const a = queueEvent(db, { ...event, level: 'A', family, period })
  const s = queueEvent(db, event)
  expect(queueEvent(db, { ...event, now: at(1) })).toBe(s)
  expect(() => queueEvent(db, { ...event, level: 'A' })).toThrow('conflicting_research')
  enqueue(db, { key: 'other', kind: 'collect', now: clock() })
  claim(db, 'other', worker(0))
  const keys = Array.from({ length: 4 }, () => claimNextResearch(db, worker(1))!.jobKey)
  expect(keys).toEqual([s, a, 'research:weekly-2026-12-20:1', 'research:monthly-2026-11:1'])
  expect(claimNextResearch(db, worker(60))).toBeNull()
  expect(claimNextResearch(db, worker(61))?.lease).toMatchObject({ key: s, attempt: 2 })
  expect(getJob(db, 'other')?.state).toBe('running')
  expect(listEditions(db, sunday).map(t => t.state)).toEqual(Array(4).fill('queued'))
  expect(listEditions(db, at(2)).map(t => t.state)).toEqual(Array(4).fill('writing'))
})

it('截点与报告不可换绑，定期稿审后待钟，到点幂等发布', () => {
  const { db, reader } = sample()
  scheduleEditions(db, sunday, sunday)
  const { draft, lease } = write(db, 1)
  expect(() => saveDraft(db, lease, { ...draft, cutoff: at(1) })).toThrow('wrong_research_assignment')
  const report = { ...draft.report, id: 'monthly-2026-11', kind: 'monthly' as const, period: '2026-11' }
  expect(() => saveDraft(db, lease, { ...draft, report })).toThrow('wrong_research_assignment')
  const id = saveDraft(db, lease, draft)
  approve(db, id, 3)
  expect(() => publish(db, id, at(4))).toThrow('research_not_publishable')
  expect(publishDue(db, at(10_799))).toBe(0)
  expect(readReport(reader, draft.report.id)).toBeNull()
  expect(publishDue(db, at(10_800))).toBe(1)
  expect(publishDue(db, at(10_801))).toBe(0)
  const status = (offset: number) => listEditions(reader, at(offset), draft.report.id)[0]
  expect(status(1)).toMatchObject({ state: 'writing', draftedAt: null, reviewedAt: null, publishedAt: null })
  expect(status(2)).toMatchObject({ state: 'reviewing', reviewedAt: null, publishedAt: null })
  expect(status(3)).toMatchObject({ state: 'ready', publishedAt: null })
  expect(status(10_801)).toMatchObject({ state: 'published', publishedAt: at(10_800), overdue: false })
})

it('租约到期即失效，重启回收不会改变当时的任务状态', () => {
  const { db, reader } = sample()
  queueEvent(db, event)
  const status = (seconds: number) => listEditions(reader, at(seconds))[0].state
  for (const [attempt, begin] of [0, 61, 122].entries()) {
    expect(claimNextResearch(db, worker(begin))?.lease.attempt).toBe(attempt + 1)
    expect(status(begin + 59)).toBe('writing')
    expect(status(begin + 60)).toBe(attempt === 2 ? 'failed' : 'retryable')
  }
  expect(claimNextResearch(db, worker(185))).toBeNull()
  expect([60, 121, 182].map(status)).toEqual(['retryable', 'retryable', 'failed'])
})

it('快讯更正阻止已审旧稿发布和待写旧版领取，审阅迟到时旧发布版仍可读取', () => {
  const { db, reader } = sample()
  const update = (version: number, seconds: number) =>
    queueEvent(db, { ...event, version, cutoff: at(seconds), now: at(seconds) })
  update(1, 0)
  const first = write(db, 1)
  approve(db, saveDraft(db, first.lease, first.draft), 3)
  expect(publishDue(db, at(3))).toBe(1)
  update(2, 4)
  const stale = write(db, 5)
  const staleId = saveDraft(db, stale.lease, stale.draft)
  approve(db, staleId, 7)
  const obsolete = update(3, 8)
  update(4, 9)
  expect(() => claim(db, obsolete, worker(10))).toThrow('superseded_research')
  expect(publishDue(db, at(10))).toBe(0)
  expect(() => publish(db, staleId, at(10))).toThrow('research_not_publishable')
  const newest = write(db, 10)
  expect(newest.draft.cutoff).toBe(at(9))
  const id = saveDraft(db, newest.lease, newest.draft)
  expect(claimNextResearch(db, worker(12))).toBeNull()
  expect(publishDue(db, at(1900))).toBe(0)
  expect(readReport(reader, newest.draft.report.id)).toMatchObject({ version: 1 })
  approve(db, id, 2000)
  expect(publishDue(db, at(2100))).toBe(1)
  expect(listEditions(reader, at(7))[0]).toMatchObject({ version: 2, state: 'ready', superseded: false })
  expect(listEditions(reader, at(1900))[0]).toMatchObject({ state: 'reviewing', overdue: true, publishedAt: null })
  expect(listEditions(reader, at(2101))).toMatchObject([
    { version: 4, state: 'published', overdue: true, publishedVersion: 2, publishedAt: at(2100) },
    { version: 3, state: 'superseded' }, { version: 2, state: 'superseded' },
    { version: 1, state: 'published', superseded: true, publishedVersion: 1, publishedAt: at(3) },
  ])
})

it('正式发布采用服务时钟，即使补跑按较早截止时间扫描', () => {
  const { db } = sample('live')
  vi.useFakeTimers()
  try {
    vi.setSystemTime(clock(4))
    queueEvent(db, event)
    const { draft, lease } = write(db, 1)
    const id = saveDraft(db, lease, draft)
    vi.setSystemTime(clock(6))
    approve(db, id, 5)
    vi.setSystemTime(clock(3600))
    expect(publishDue(db, at(10))).toBe(1)
    // A worker can finish its text before returning it. Do not expose
    // progress before the server accepted the draft or the verdict.
    expect(listEditions(db, at(3))[0]).toMatchObject({ state: 'writing', draftedAt: null, reviewedAt: null })
    expect(listEditions(db, at(5))[0]).toMatchObject({ state: 'reviewing', reviewedAt: null })
    expect(listEditions(db, at(6))[0].state).toBe('ready')
    expect(listEditions(db, at(3600))[0].publishedAt).toBe(at(3600))
  } finally {
    vi.useRealTimers()
  }
})
