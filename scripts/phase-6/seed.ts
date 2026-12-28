// Isolated, offline acceptance fixture. Observations come from the existing
// public release samples. All discovery clocks, prose and reviews are simulated.
import { closeSync, existsSync, lstatSync, mkdirSync, openSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { ecbSample } from '../../server/collection/ecb.ts'
import { euBondsSample } from '../../server/collection/euBonds.ts'
import { euWageSample } from '../../server/collection/euWages.ts'
import { jgbSample } from '../../server/collection/jgb.ts'
import { treasurySample } from '../../server/collection/treasury.ts'
import { releases } from '../../server/data/fixtures.ts'
import { recordRelease } from '../../server/data/store.ts'
import { dataset, openReader, openWriter, transaction } from '../../server/db.ts'
import { claim, enqueue, getJob } from '../../server/jobs.ts'
import { syncCalendar } from '../../server/monitor/calendar.ts'
import { claimNextResearch, listEditions, publishDue, scheduleEditions } from '../../server/monitor/editions.ts'
import { processInputs } from '../../server/monitor/flashes.ts'
import { listReports, saveDraft, saveReview } from '../../server/reports.ts'
import { buildEvidence } from '../../server/research/evidence.ts'
import { parseDraft, parseReview } from '../../server/research/templates.ts'
import { slots } from '../../server/research/trial.ts'
import type { Model } from '../../server/research/types.ts'
import { workOnce } from '../../server/research/worker.ts'
import { sampleReview } from '../../tests/phase-5/sample.ts'
import { manuscript } from './manuscript.ts'

const reviewKey = 'phase6:replay:review:US-NFP-2026-03'
const first = '2026-03-30T12:00:00.000Z'
const aprilReport = '2026-05-19T22:00:00.000Z'
const revision = '2026-06-08T00:00:00.000Z'
const iso = (ms: number) => new Date(ms).toISOString()

function prepare(db: DatabaseSync) {
  initializeCatalog(db)
  syncCalendar(db, first)
  const curves = treasurySample.map((r) => ({ ...r, knownAt: r.period + 'T21:00:00.000Z' }))
  for (const r of [...releases, ...curves].sort((a, b) => a.knownAt.localeCompare(b.knownAt))) {
    const seen = Date.parse(r.knownAt) + 45_000
    recordRelease(db, { ...r, firstSeenAt: iso(seen), knownAt: iso(seen) })
    processInputs(db, iso(seen + 2_000), first)
  }
  // Late captures are useful on the cross-asset page, never in the earlier reports.
  for (const row of [...ecbSample, ...euBondsSample, ...jgbSample, ...euWageSample]) recordRelease(db, row)
  for (const kind of ['weekly', 'daily', 'monthly', 'quarterly'] as const) {
    scheduleEditions(db, slots[kind], slots[kind], kind)
  }
  scheduleEditions(db, '2026-04-13T22:00:00.000Z', '2026-04-13T22:00:00.000Z', 'daily')
  scheduleEditions(db, aprilReport, aprilReport, 'monthly')
}

// Use the production worker's replay interface with a local model double.
// The normal validation, immutable packet and publication rules still apply.
async function issue(db: DatabaseSync, id: string, scenario: 'approved' | 'revise' | 'cli_timeout' = 'approved') {
  const task = listEditions(db, revision, id).find((r) => !r.superseded)!
  let now = Date.parse(task.cutoff)
  const model: Model = async (role, prompt) => {
    now += 120_000
    if (scenario === 'cli_timeout') throw Error('cli_timeout')
    if (role === 'writer') return manuscript(JSON.parse(prompt.split('\n').at(-1)!).evidence)
    if (scenario === 'approved') return sampleReview('approved')
    const review = JSON.parse(sampleReview('revise'))
    review.checks.numbers = true
    review.checks.counterevidence = false
    review.findings = '模拟审阅仍有保留意见。制造业调查与社融口径不同，需补充产出和订单，才能判断需求改善能否延续。'
    return JSON.stringify(review)
  }
  const result = await workOnce(db, { now: () => now, key: task.jobKey, model, maxCallsPerRole: 3 })
  if (result?.result !== scenario) throw Error('sample_failed ' + id + ' ' + result?.result)
  if (scenario === 'approved') publishDue(db, task.targetAt, task.jobKey)
}

// Keep the NFP draft invisible between invocations, like the phase 4 demo.
function delayReview(db: DatabaseSync) {
  const row = listEditions(db, revision, 'US-NFP-2026-03')[0]
  const now = Date.parse(row.cutoff)
  const { lease, ...task } = claimNextResearch(db, { worker: 'replay', leaseMs: 300_000, now, only: row.jobKey })!
  const evidence = buildEvidence(db, task)
  db.prepare('INSERT INTO research_packets VALUES(?,?,?)').run(lease.key, now, JSON.stringify(evidence))
  saveDraft(db, lease, {
    ...parseDraft(manuscript(evidence), evidence),
    report: task.report,
    cutoff: task.cutoff,
    createdAt: iso(now + 120_000),
    author: '模拟撰稿',
  })
  enqueue(db, { key: reviewKey, kind: 'review', now: now + 120_000 })
}

function finishReview(db: DatabaseSync) {
  const row = db.prepare("SELECT id,cutoff FROM drafts WHERE job_key='research:US-NFP-2026-03:1'").get()!
  const now = Date.parse(String(row.cutoff)) + 32 * 60_000
  const lease = claim(db, reviewKey, { worker: 'replay-review', leaseMs: 60_000, now })!
  saveReview(db, lease, {
    ...parseReview(sampleReview('approved')),
    draftId: Number(row.id),
    reviewer: '模拟审阅',
    reviewedAt: iso(now),
  })
  publishDue(db, iso(now), 'research:US-NFP-2026-03:1')
}

function checkTarget(db: DatabaseSync) {
  if (dataset(db) !== 'replay' || getJob(db, reviewKey)?.state !== 'queued')
    throw Error('fresh_phase6_replay_required')
}

async function update(db: DatabaseSync) {
  // No network, CLI or timers inside this transaction. Publish both changes
  // atomically so a running acceptance browser can poll the same database.
  db.exec('BEGIN IMMEDIATE')
  try {
    checkTarget(db)
    finishReview(db)
    const key = 'research:monthly-2026-04:2'
    enqueue(db, { key, kind: 'draft', now: Date.parse(revision) })
    db.prepare(
      `INSERT INTO research_queue (job_key,report_id,revision,starts_at,cutoff,target_at)
      SELECT ?,report_id,2,starts_at,?,? FROM research_queue WHERE job_key='research:monthly-2026-04:1'`,
    ).run(key, revision, '2026-06-08T01:00:00.000Z')
    await issue(db, 'monthly-2026-04')
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

process.umask(0o077)
const [file, action, ...extra] = process.argv.slice(2)
if (!file || file === ':memory:' || extra.length || (action !== undefined && action !== 'update'))
  throw Error('node scripts/phase-6/seed.ts FILE [update]')
if (action === 'update') {
  if (!lstatSync(file).isFile()) throw Error('expected_sample_file')
  const reader = openReader(file)
  try {
    checkTarget(reader)
  } finally {
    reader.close()
  }
} else {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  if (['-wal', '-shm', '-journal'].some((suffix) => existsSync(file + suffix))) throw Error('new_file_required')
  closeSync(openSync(file, 'wx', 0o600))
}
const db = openWriter(file, 'replay')
try {
  if (action === 'update') await update(db)
  else {
    transaction(db, () => prepare(db))
    await issue(db, 'US-CPI-2026-03')
    await issue(db, 'weekly-2026-04-12')
    await issue(db, 'daily-2026-04-13')
    await issue(db, 'daily-2026-04-14', 'cli_timeout')
    await issue(db, 'monthly-2026-03')
    await issue(db, 'quarterly-2026-Q1', 'revise')
    await issue(db, 'monthly-2026-04')
    transaction(db, () => delayReview(db))
  }
  console.log(
    JSON.stringify({
      dataset: 'replay',
      simulated: '模拟撰稿、审阅和时钟，未调用模型',
      reports: listReports(db).map(({ id, version, status }) => ({ id, version, status })),
    }),
  )
} finally {
  db.close()
}
