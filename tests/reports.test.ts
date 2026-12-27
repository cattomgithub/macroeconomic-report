import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { indicators, sources } from '../server/data/dictionary.ts'
import { releases } from '../server/data/fixtures.ts'
import { observationAt, recordRelease, registerDictionary } from '../server/data/store.ts'
import { openWriter, type Dataset } from '../server/db.ts'
import { claim, enqueue, getJob } from '../server/jobs.ts'
import { listReports, publish, readReport, saveDraft, saveReview, type Draft } from '../server/reports.ts'

const [flash, full] = releases.filter(r => r.family === 'EA-HICP')
const start = Date.parse(full.knownAt)
const at = (seconds: number) => new Date(start + seconds * 1000).toISOString()
const approved = { reviewer: 'gpt-6.3-astra', reviewedAt: at(3), verdict: 'approved', findings: '' } as const

function scenario(dataset: Dataset = 'replay') {
  const dir = mkdtempSync(join(tmpdir(), 'macro-reports-'))
  const db = openWriter(join(dir, 'test.sqlite'), dataset)
  onTestFinished(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  registerDictionary(db, sources, indicators)
  for (const r of [flash, full]) recordRelease(db, { ...r, firstSeenAt: r.knownAt })
  const id = (time: string) => observationAt(db, 'ea.hicp.yoy', full.period, time)!.observation.id
  const draft: Draft = {
    report: { id: 'hicp', kind: 'event', period: full.period, eventFamily: full.family },
    title: '欧元区 3 月 HICP', author: 'gemini-4-neon-high', changes: '',
    cutoff: full.knownAt, createdAt: at(2),
    parts: [
      { kind: 'summary', content: '初值 2.5%', observations: [id(flash.knownAt)] },
      { kind: 'body', content: '终值 2.6%', observations: [id(full.knownAt)] },
    ],
  }
  let count = 0
  function lease(kind: 'draft' | 'review') {
    const key = kind + ++count
    enqueue(db, { key, kind, now: start })
    return claim(db, key, { worker: kind, now: start, leaseMs: 10_000 })!
  }
  return { db, draft, lease }
}

it('缺少必要章节或末段引用截点后的修订时，整稿和任务完成标记一起回滚', () => {
  const { db, draft, lease } = scenario()
  const job = lease('draft')
  const [summary, body] = draft.parts
  for (const parts of [[summary], [body], [summary, { ...body, observations: [] }]]) {
    expect(() => saveDraft(db, job, { ...draft, parts })).toThrow('incomplete_draft')
  }
  expect(() => saveDraft(db, job, { ...draft, cutoff: flash.knownAt })).toThrow('future_evidence')
  expect(db.prepare('SELECT * FROM reports').all()).toEqual([])
  expect(getJob(db, job.key)?.state).toBe('running')
  saveDraft(db, job, draft)
  expect(getJob(db, job.key)?.state).toBe('succeeded')
})

it('撰写和审阅的租约不可互换，到期时不能落稿', () => {
  const { db, draft, lease } = scenario()
  expect(() => saveDraft(db, lease('review'), draft)).toThrow('wrong_job_kind')
  expect(() => saveDraft(db, lease('draft'), { ...draft, createdAt: at(10) })).toThrow('lease_lost')
  const draftId = saveDraft(db, lease('draft'), draft)
  expect(() => saveReview(db, lease('draft'), { ...approved, draftId })).toThrow('wrong_job_kind')
  expect(listReports(db)).toEqual([])
})

it('正式库按提交时刻判断过期，不能回填稿件时间绕过未回收的租约', () => {
  const { db, draft, lease } = scenario('live')
  const job = lease('draft')
  const clock = vi.spyOn(Date, 'now').mockReturnValue(start + 1_000)
  try {
    expect(() => saveDraft(db, job, draft)).toThrow('future_output')
    clock.mockReturnValue(start + 10_001)
    expect(() => saveDraft(db, job, draft)).toThrow('lease_lost')
  } finally {
    clock.mockRestore()
  }
})

it('正式稿件及审阅不得早于领取时间，发布采用服务器时钟', () => {
  const { db, draft, lease } = scenario('live')
  vi.useFakeTimers()
  vi.setSystemTime(start + 5_000)
  try {
    const job = lease('draft')
    expect(() => saveDraft(db, job, { ...draft, createdAt: at(-1) })).toThrow('backdated_output')
    const draftId = saveDraft(db, job, draft)
    const review = lease('review')
    expect(() => saveReview(db, review, { ...approved, draftId, reviewedAt: at(-1) })).toThrow('backdated_output')
    saveReview(db, review, { ...approved, draftId })
    expect(() => publish(db, draftId, at(4))).toThrow('live_publication_uses_server_clock')
    publish(db, draftId)
    expect(listReports(db, at(4))).toEqual([])
    expect(listReports(db, at(5))).toMatchObject([{ version: 1, publishedAt: at(5) }])
  } finally {
    vi.useRealTimers()
  }
})

it('禁止作者自审、倒签和提前发布，独立审阅通过后重复发布只占一个版本', () => {
  const { db, draft, lease } = scenario()
  const draftId = saveDraft(db, lease('draft'), draft)
  const job = lease('review')
  for (const invalid of [{ reviewer: draft.author }, { reviewer: ' GEMINI-4-NEON-HIGH ' }, { reviewedAt: at(1) }]) {
    expect(() => saveReview(db, job, { ...approved, draftId, ...invalid })).toThrow('invalid_review')
  }
  expect(getJob(db, job.key)?.state).toBe('running')
  expect(() => publish(db, draftId, at(4))).toThrow('approval_required')
  saveReview(db, job, { ...approved, draftId })
  expect(() => publish(db, draftId, at(2))).toThrow('approval_required')
  expect(readReport(db, 'hicp')).toBeNull()
  expect(publish(db, draftId, at(4))).toBe(1)
  expect(publish(db, draftId, at(5))).toBe(1)
  expect(listReports(db)).toMatchObject([{ version: 1, publishedAt: at(4) }])
})

it('退修和阻断不占版号，先完成的旧稿迟发也不能覆盖已发布新版', () => {
  const { db, draft, lease } = scenario()
  for (const verdict of ['revise', 'blocked'] as const) {
    const draftId = saveDraft(db, lease('draft'), draft)
    saveReview(db, lease('review'), { ...approved, draftId, verdict, findings: '缺少反证' })
    expect(() => publish(db, draftId, at(4))).toThrow('approval_required')
  }
  const old = saveDraft(db, lease('draft'), draft)
  const current = saveDraft(db, lease('draft'), { ...draft, changes: '补充反证' })
  saveReview(db, lease('review'), { ...approved, draftId: current })
  expect(publish(db, current, at(4))).toBe(1)
  saveReview(db, lease('review'), { ...approved, draftId: old, reviewedAt: at(5) })
  expect(() => publish(db, old, at(6))).toThrow('stale_publication')
  expect(readReport(db, 'hicp')).toMatchObject({ version: 1, changes: '补充反证' })
})
