import { readFileSync } from 'node:fs'
import { privatePath, publishReport } from './private-report.ts'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { openReader } from '../../server/db.ts'
import { verifyResidentDatabase } from '../../server/recovery.ts'
import { fedEarliest } from '../../server/collection/fed.ts'
import { verifyDailyBackup } from '../../server/collection/residentBackup.ts'
import { beijingDay, windows } from '../../server/collection/residentPlan.ts'
import { residentStatus } from '../../server/collection/residentStatus.ts'

// One independent check. launchd may also invoke us at login. Never advance
// the collector's cursor, take a job, run a download or rewrite a prior report.
const scheduledAt = '2026-12-29T09:15:00+08:00'
const start = Date.parse('2026-12-28T20:00:00+08:00')
const end = Date.parse(scheduledAt)
const report = 'overnight-20261229-0915.json'
const period = '2026-12-23'
const planned = () => windows('public', start, end)

function inspect(file: string, now: Date) {
  verifyResidentDatabase(file)
  const db = openReader(file)
  try {
    db.exec('BEGIN')
    const status = residentStatus(db, now)
    const find = db.prepare(`SELECT t.retired,j.state,j.attempts,r.status,r.completed_at AS completedAt,
        r.inserted,r.unchanged,(SELECT min(started_at) FROM job_attempts WHERE job_key=t.job_key) AS startedAt,
        coalesce((SELECT code FROM quality_issues q WHERE q.job_key=t.job_key AND q.attempt=j.attempts
          ORDER BY q.id LIMIT 1), j.errorCode) AS issue
      FROM resident_tasks t LEFT JOIN job_status j ON j.key=t.job_key
      LEFT JOIN collection_runs r ON r.job_key=t.job_key AND r.attempt=j.attempts WHERE t.job_key=?`)
    const tasks = planned().map(w => {
      const t = find.get(w.key)
      const lag = typeof t?.startedAt === 'number' ? t.startedAt - w.dueAt : null
      return { feed: w.feed, target: w.target, dueAt: new Date(w.dueAt).toISOString(),
        state: t?.retired ?? t?.status ?? t?.state ?? (t ? 'queued' : 'not_planned'),
        attempts: t?.attempts ?? 0, startDelaySeconds: lag === null ? null : Math.floor(lag / 1000),
        completedAt: t?.completedAt ?? null, issue: t?.issue ?? null,
        inserted: t?.inserted ?? 0, unchanged: t?.unchanged ?? 0 }
    })
    const fed = db.prepare(`SELECT DISTINCT r.family,r.period,r.first_seen_at AS firstSeenAt,r.known_at AS knownAt
      FROM releases r JOIN observations o ON o.release_id=r.id
      WHERE r.period=? AND r.source_id='fed' AND r.vintage='weekly'
        AND o.period=r.period AND ((r.family='US-FED' AND o.indicator_id='us.fed.assets')
          OR (r.family='US-TGA' AND o.indicator_id='us.tga'))
        AND r.known_at BETWEEN ? AND ? ORDER BY r.family`).all(period, fedEarliest(period), now.toISOString())
    return { state: status.state, profile: status.profile, heartbeatAt: status.heartbeatAt, starts: status.starts,
      plannedThrough: status.plannedThrough, alerts: status.alerts, paused: status.paused, backoff: status.backoff,
      lastBackup: status.backup, gap: status.gap, sessionChecks: status.sessionChecks, tasks, fed }
  } finally { db.close() }
}

export async function overnightAudit(file: string, now: Date) {
  const issues: string[] = []
  const checkedAt = now.toISOString()
  if (+now >= end + 300_000) issues.push('late_audit')
  let collector
  try {
    collector = inspect(file, now)
    issues.push(...collector.alerts)
    if (collector.profile !== 'public') issues.push('unexpected_profile')
    if (collector.tasks.some(t => t.state !== 'ok' && t.state !== 'pending')) issues.push('incomplete_windows')
    if (collector.tasks.some(t => t.startDelaySeconds !== null && (t.startDelaySeconds < 0 || t.startDelaySeconds > 600))) {
      issues.push('window_timing')
    }
    if (collector.fed.length !== 2) issues.push('fed_20261223_unconfirmed')
  } catch { issues.push('database_unavailable') }
  const backups = []
  for (const day of ['2026-12-28','2026-12-29']) {
    try {
      await verifyDailyBackup(file, day)
      backups.push({ day, verified: true })
    } catch {
      backups.push({ day, verified: false })
      issues.push('backup_unavailable_' + day)
    }
  }
  return { scheduledAt, checkedAt, outcome: issues.length ? 'attention' : 'ok', issues, backups, collector }
}

export async function runOnce(root: string, now: Date, run: boolean) {
  privatePath(root, true)
  const path = join(root, report)
  if (privatePath(path, false)) {
    const saved = JSON.parse(readFileSync(path, 'utf8'))
    if (saved?.scheduledAt !== scheduledAt || !['ok','attention','missed'].includes(saved.outcome)) {
      throw Error('unknown_report')
    }
    return saved
  }
  if (+now < end || !run) return { scheduledAt, outcome: +now < end ? 'not_due' : 'no_report' }
  const result = beijingDay(now) === '2026-12-29'
    ? await overnightAudit(join(root, 'resident.sqlite'), now)
    : { scheduledAt, checkedAt: now.toISOString(), outcome: 'missed' }
  publishReport(root, report, result)
  return result
}

if (import.meta.main) {
  try {
    const [action, ...extra] = process.argv.slice(2)
    if (extra.length || !['run','show'].includes(action)) throw Error()
    const root = join(userInfo().homedir, 'Library/Application Support/macroeconomic-report')
    const result = await runOnce(root, new Date(), action === 'run')
    if (action === 'show') console.log(JSON.stringify(result, null, 2))
    else if (result.outcome !== 'not_due') {
      const { retireAuditAgent } = await import('./audit-agent.ts')
      await retireAuditAgent()
    }
  } catch {
    console.error('audit_unavailable')
    process.exitCode = 1
  }
}
