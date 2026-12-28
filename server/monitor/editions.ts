import type { DatabaseSync } from 'node:sqlite'
import { Cron } from 'croner'
import { instant } from '../data/store.ts'
import { dataset, transaction } from '../db.ts'
import { claim, enqueue, recoverExpired } from '../jobs.ts'
import { publish, reservedRows, type Report } from '../reports.ts'

const timezone = 'Asia/Shanghai'
const beijing = new Intl.DateTimeFormat('en-CA', { timeZone: timezone })
const hour = 3_600_000
const schedules = [
  { kind: 'daily', cron: new Cron('0 6 * * 1-5', { timezone }) },
  { kind: 'weekly', cron: new Cron('0 6 * * 0', { timezone }) },
  { kind: 'monthly', cron: new Cron('0 6 20 * *', { timezone }), start: new Cron('0 0 1 * *', { timezone }) },
  { kind: 'quarterly', cron: new Cron('0 6 L 1,4,7,10 *', { timezone }), start: new Cron('0 0 1 1,4,7,10 *', { timezone }) },
] as const

type Edition = { report: Report, startsAt: string, cutoff: string, targetAt: string }
type Assignment = Omit<Edition, 'startsAt'> & { startsAt: string | null, level: 'S' | 'A' | null, version: number }

// The caller can replay the last boundary. Day/week use (previous cutoff, cutoff].
// Month/quarter start at the beginning of the reference period and allow
// supplementary evidence up to the later issue-day cutoff.
export function planEditions(from: string, to: string): Edition[] {
  const start = Date.parse(instant(from))
  const end = Date.parse(instant(to))
  if (start > end) throw Error('invalid_edition_range')
  const result: Edition[] = []
  for (const schedule of schedules) {
    const { kind, cron } = schedule
    for (let at = cron.nextRun(new Date(start - 1)); at && +at <= end; at = cron.nextRun(at)) {
      const since = 'start' in schedule ? schedule.start.previousRuns(2, at)[1] : cron.previousRuns(1, at)[0]
      const day = beijing.format(since)
      const period = kind === 'quarterly' ? day.slice(0, 4) + '-Q' + Math.ceil(+day.slice(5, 7) / 3)
        : kind === 'monthly' ? day.slice(0, 7) : beijing.format(at)
      result.push({
        report: { id: kind + '-' + period, kind, period, eventFamily: null },
        startsAt: since.toISOString(), cutoff: at.toISOString(),
        targetAt: new Date(+at + (kind === 'daily' ? 1 : 3) * hour).toISOString(),
      })
    }
  }
  return result.sort((a, b) => a.cutoff.localeCompare(b.cutoff))
}

// Reuse a report identity that predates the scheduler. The report row has
// no public content until a draft has passed independent review and publication.
function schedule(db: DatabaseSync, item: Assignment, now: string) {
  const { report: { id, kind, period, eventFamily }, version, level, startsAt, cutoff, targetAt } = item
  db.prepare('INSERT INTO reports(id,kind,period,event_family) VALUES(?,?,?,?) ON CONFLICT DO NOTHING')
    .run(id, kind, period, eventFamily)
  const report = db.prepare('SELECT id FROM reports WHERE kind=? AND period=? AND event_family IS ?')
    .get(kind, period, eventFamily)
  if (!report) throw Error('report_conflict')
  const key = 'research:' + report.id + ':' + version
  enqueue(db, { key, kind: 'draft', now: Date.parse(now) })
  const inserted = db.prepare(`INSERT INTO research_queue(job_key,report_id,revision,level,starts_at,cutoff,target_at)
    VALUES (?,?,?,?,?,?,?) ON CONFLICT(job_key) DO NOTHING`)
    .run(key, report.id, version, level, startsAt, cutoff, targetAt).changes
  if (!inserted && !db.prepare(`SELECT 1 FROM research_queue WHERE job_key=? AND report_id=? AND revision=?
    AND level IS ? AND starts_at IS ? AND cutoff=? AND target_at=?`)
    .get(key, report.id, version, level, startsAt, cutoff, targetAt)) throw Error('conflicting_research')
  return { key, inserted: !!inserted }
}

export function scheduleEditions(db: DatabaseSync, from: string, now: string, kind?: Report['kind']) {
  const due = planEditions(from, now)
  return transaction(db, () => {
    let added = 0
    for (const item of due) {
      if (kind && item.report.kind !== kind) continue
      if (schedule(db, { ...item, level: null, version: 1 }, now).inserted) added++
    }
    return added
  })
}

export function queueSupplement(db: DatabaseSync, report: Report, startsAt: string, cutoff: string, version: number) {
  if (!db.isTransaction || report.kind === 'event' || version < 2) throw Error('invalid_supplement')
  // A supplementary edition has no second scheduled embargo. The existing
  // queue requires target_at > cutoff. Allow the next clock tick to publish.
  const targetAt = new Date(Date.parse(instant(cutoff)) + 1).toISOString()
  return schedule(db, { report, startsAt, level: null, cutoff, targetAt, version }, cutoff).key
}

export function queueEvent(db: DatabaseSync, input: {
  family: string, period: string, level: 'S' | 'A', cutoff: string, now: string, version: number
}) {
  const { family, period, level, cutoff, now, version } = input
  if (instant(cutoff) > instant(now) || !Number.isSafeInteger(version) || version < 1) throw Error('invalid_event_task')
  return transaction(db, () => schedule(db, {
    report: { id: family + '-' + period, kind: 'event', period, eventFamily: family },
    startsAt: null, cutoff, targetAt: new Date(Date.parse(cutoff) + hour / 2).toISOString(), level, version,
  }, now).key)
}

const fields = `r.id, r.kind, r.period, r.event_family AS eventFamily,
  q.job_key AS jobKey, q.revision AS version, q.level, q.starts_at AS startsAt, q.cutoff, q.target_at AS targetAt`
type Row = Report & Omit<Assignment, 'report'> & { jobKey: string }
function unpack({ id, kind, period, eventFamily, jobKey, level, startsAt, cutoff, targetAt, version }: Row) {
  return { report: { id, kind, period, eventFamily }, jobKey, level, startsAt, cutoff, targetAt, version }
}

// Serialize selection with lease acquisition. An unrelated collector or
// review must never lose its lease to this queue's recovery pass.
export function claimNextResearch(db: DatabaseSync, options: { worker: string, leaseMs: number, now?: number, only?: string }) {
  return transaction(db, () => {
    const now = options.now ?? Date.now()
    const expired = db.prepare(`SELECT a.job_key FROM job_attempts a JOIN research_queue q ON q.job_key=a.job_key
      WHERE a.outcome='running' AND a.lease_until<=? AND (? IS NULL OR a.job_key=?)`).all(now, options.only ?? null, options.only ?? null)
    for (const job of expired) recoverExpired(db, now, String(job.job_key))
    const row = db.prepare(`SELECT ${fields} FROM research_queue q
      JOIN reports r ON r.id=q.report_id JOIN job_status j ON j.key=q.job_key
      WHERE j.state IN ('queued','retryable') AND j.updatedAt<=? AND (? IS NULL OR q.job_key=?)
        AND NOT EXISTS (SELECT 1 FROM research_queue newer
          WHERE newer.report_id=q.report_id AND newer.revision>q.revision)
      ORDER BY CASE q.level WHEN 'S' THEN 0 WHEN 'A' THEN 1 ELSE 2 END, q.target_at,
        CASE r.kind WHEN 'weekly' THEN 0 ELSE 1 END, q.job_key LIMIT 1`).get(now, options.only ?? null, options.only ?? null) as Row | undefined
    if (!row) return null
    const lease = claim(db, row.jobKey, { ...options, now })
    return lease ? { ...unpack(row), lease } : null
  })
}

// Retain the database's final guard. Exclude private citations here too so
// a blocked draft cannot roll back other issues, new flashes or the clock.
const privateEvidence = `EXISTS (SELECT 1 FROM citations c JOIN observations o ON o.id=c.observation_id
  JOIN releases evidence ON evidence.id=o.release_id WHERE c.draft_id=d.id AND evidence.source_id='fuyao')`

const sourceDispute = `EXISTS (SELECT 1 FROM citations c JOIN observations o ON o.id=c.observation_id
          JOIN releases r ON r.id=o.release_id JOIN releases disputed
            ON disputed.family=r.family AND disputed.period=r.period
          JOIN monitor_decisions m ON m.release_id=disputed.id
          WHERE c.draft_id=d.id AND m.reason='source_conflict' AND m.checked_at BETWEEN q.cutoff AND :asOf)`

// A late tick uses the actual clock, never the intended publication time.
export function publishDue(db: DatabaseSync, now: string, only?: string) {
  instant(now)
  return transaction(db, () => {
    const replay = dataset(db) === 'replay'
    const ready = db.prepare(`SELECT d.id FROM research_queue q
      JOIN drafts d ON d.job_key=q.job_key JOIN reviews v ON v.draft_id=d.id
      WHERE (? IS NULL OR q.job_key=?) AND v.verdict='approved' AND v.reviewed_at<=? AND (q.level IS NOT NULL OR q.target_at<=?)
        AND NOT ${privateEvidence}
        AND NOT ${sourceDispute}
        AND NOT EXISTS (SELECT 1 FROM research_queue newer
          WHERE newer.report_id=q.report_id AND newer.revision>q.revision)
        AND NOT EXISTS (SELECT 1 FROM publications p JOIN drafts old ON old.id=p.draft_id
          WHERE p.report_id=q.report_id AND (old.id>=d.id OR old.cutoff>d.cutoff OR old.created_at>d.created_at))
      ORDER BY d.id`).all({asOf:now}, only ?? null, only ?? null, now, now)
    for (const row of ready) publish(db, Number(row.id), replay ? now : undefined)
    return ready.length
  })
}

type Progress = Row & {
  supplement: number,
  queuedAt: number, publishedAt: string | null, publishedVersion: number | null, superseded: number,
  draftedAt: string | null, reviewedAt: string | null, verdict: 'approved' | 'revise' | 'blocked' | null,
  activeRole: string | null, round: number | null, errorCode: string | null,
  attempt: number | null, maxAttempts: number, leaseUntil: number | null, finishedAt: number | null, outcome: string | null
}

function stateAt(row: Progress, clock: number) {
  if (row.publishedAt) return 'published'
  if (row.superseded) return 'superseded'
  if (row.verdict) return row.verdict === 'approved' ? 'ready' : row.verdict
  if (row.draftedAt) return 'reviewing'
  if (!row.attempt) return 'queued'
  // Lease loss is effective at expiry even if the worker hasn't restarted.
  const running = row.finishedAt === null || row.finishedAt > clock
  if (running && row.leaseUntil !== null && row.leaseUntil > clock) {
    if (row.activeRole === 'reviewer') return 'reviewing'
    return row.round && row.round > 1 ? 'revising' : 'writing'
  }
  return (running || row.outcome === 'retryable') && row.attempt < row.maxAttempts ? 'retryable' : 'failed'
}

// Reconstruct progress as of the requested instant. job_status alone describes
// the latest attempt and would reveal later reviews or a future correction.
export function listEditions(db: DatabaseSync, asOf: string, reportId?: string) {
  const clock = Date.parse(instant(asOf))
  const rows = db.prepare(`SELECT ${fields}, j.created_at AS queuedAt, j.max_attempts AS maxAttempts,
    EXISTS(SELECT 1 FROM report_revisions u WHERE u.job_key=q.job_key) AS supplement,
    current.role AS activeRole,current.round,
    CASE WHEN a.finished_at<=:clock THEN a.error_code END AS errorCode,
    a.attempt, a.outcome, a.lease_until AS leaseUntil, a.finished_at AS finishedAt, d.created_at AS draftedAt,
    v.reviewed_at AS reviewedAt, CASE WHEN v.verdict='approved' AND p.published_at IS NULL AND (${privateEvidence} OR ${sourceDispute})
      THEN 'blocked' ELSE v.verdict END AS verdict, p.published_at AS publishedAt, p.version AS publishedVersion,
    EXISTS (SELECT 1 FROM research_queue newer JOIN jobs n ON n.key=newer.job_key
      WHERE newer.report_id=q.report_id AND newer.revision>q.revision AND n.created_at<=:clock) AS superseded
    FROM research_queue q JOIN reports r ON r.id=q.report_id JOIN jobs j ON j.key=q.job_key
    LEFT JOIN job_attempts a ON a.job_key=j.key AND a.attempt=(
      SELECT max(attempt) FROM job_attempts WHERE job_key=j.key AND started_at<=:clock)
    LEFT JOIN research_calls current ON current.id=(
      SELECT max(id) FROM research_calls WHERE job_key=j.key AND started_at<=:clock)
    LEFT JOIN drafts d ON d.job_key=q.job_key AND d.created_at<=:asOf AND a.finished_at<=:clock
    LEFT JOIN reviews v ON v.draft_id=d.id AND v.reviewed_at<=:asOf
      AND EXISTS (SELECT 1 FROM job_attempts reviewer WHERE reviewer.job_key=v.job_key
        AND reviewer.outcome='succeeded' AND reviewer.finished_at<=:clock)
    LEFT JOIN publications p ON p.draft_id=d.id AND p.published_at<=:asOf
    WHERE j.created_at<=:clock AND (:id IS NULL OR r.id=:id)
    ORDER BY q.cutoff DESC, q.revision DESC, q.job_key`).all({ asOf, clock, id: reportId ?? null }) as Progress[]
  const reserved = new Map(reservedRows(db, asOf, reportId).map(r=>[r.jobKey,r]))
  return rows.map(row => {
    const note = reserved.get(row.jobKey)
    const state = note ? 'with_reservations' : stateAt(row, clock)
    return { ...unpack(row), state, superseded: !!row.superseded, round: note ? 3 : row.round,
      ...(note && { availableAt: String(note.availableAt), verdict: note.verdict }), errorCode: row.errorCode,
      overdue: !row.supplement && state !== 'superseded' && (row.publishedAt ?? String(note?.availableAt ?? asOf)) > row.targetAt,
      queuedAt: new Date(row.queuedAt).toISOString(), draftedAt: row.draftedAt, reviewedAt: row.reviewedAt,
      publishedAt: row.publishedAt, publishedVersion: row.publishedVersion }
  })
}
