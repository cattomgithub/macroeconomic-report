import type { DatabaseSync } from 'node:sqlite'
import { dataset } from '../db.ts'
import { feedFamilies } from './feeds.ts'
import { sessions } from './historySessions.ts'
import { beijingDay, clock, preview, profiles, staleMs, type Profile } from './residentPlan.ts'
import { queue } from './residentQueue.ts'

const iso = (t?: number | null) => t == null ? null : new Date(t).toISOString()

// Later editions can have unchanged figures. A release may also revise a
// different period. Keep both dates, without exposing prices or credentials.
function changes(db: DatabaseSync, profile: Profile, now: Date) {
  const families = profiles[profile].flatMap(f => feedFamilies[f])
  if (!families.length) return []
  return db.prepare(`SELECT DISTINCT r.id AS releaseId,r.family,r.period AS releasePeriod,r.vintage,
    o.period AS observationPeriod, CASE WHEN o.before IS NOT NULL THEN o.indicator_id END AS revisedIndicator,
    r.first_seen_at AS firstSeenAt,r.known_at AS knownAt
    FROM releases r JOIN observations o ON o.release_id=r.id
    WHERE r.family IN (SELECT value FROM json_each(?)) AND r.known_at BETWEEN ? AND ?
      AND (o.before IS NOT NULL OR EXISTS(SELECT 1 FROM releases prev
        WHERE prev.family=r.family AND prev.period=r.period AND prev.id<r.id AND prev.known_at<=r.known_at))
    ORDER BY r.known_at DESC,r.id DESC LIMIT 30`)
    .all(JSON.stringify(families), iso(+now - 86_400_000), iso(+now))
}

// Inspect the most recent successfully fetched monthly files against known
// local sessions. Use the time of the read, so tomorrow's rows aren't due yet.
function sessionChecks(db: DatabaseSync, tasks: ReturnType<typeof queue>['tasks']) {
  const seen = new Set<string>()
  const rows = []
  const dates = db.prepare(`SELECT DISTINCT period FROM releases WHERE family=?
    AND period BETWEEN ? AND ? AND known_at<=?`)
  for (const t of tasks) {
    if (!t.completedAt || t.target.includes('Q')) continue
    if (!['ok','partial'].includes(t.state) && !['no_data','http_404'].includes(t.issue ?? '')) continue
    for (const family of feedFamilies[t.feed]) {
      const key = family + ':' + t.target
      if (seen.has(key)) continue
      seen.add(key)
      const days = sessions(db, family, t.target, t.completedAt)
      if (!days) continue
      const observed = new Set(dates.all(family, t.target + '-01', t.target + '-31', t.completedAt).map(d => d.period))
      rows.push({ family, target: t.target, asOf: t.completedAt,
        missing: days.expected.filter(d => !observed.has(d)),
        unexpected: days.closed.filter(d => observed.has(d)), unverifiedDays: days.unknown.length })
    }
  }
  return rows
}

export function residentStatus(db: DatabaseSync, now = new Date()) {
  const mode = dataset(db)
  if (mode !== 'live' || !db.prepare("SELECT 1 FROM schema_migrations WHERE name='010-resident.sql'").get()) {
    return { dataset: mode, state: 'unavailable', healthy: false, alerts: [mode !== 'live' ? 'replay' : 'migration_required'] }
  }
  const row = clock(db)
  if (!row) return { dataset: mode, state: 'not_started', healthy: false, alerts: ['not_started'] }
  const state = !row.owner ? 'stopped' : row.heartbeat_at > +now || row.heartbeat_at + staleMs <= +now ? 'stale' : 'running'
  const { tasks, blocked, operator, cool } = queue(db, row.profile, now)
  const latest = new Map<string,typeof tasks[number]>()
  for (const t of tasks) {
    const key = t.feed + ':' + t.target
    if (!latest.has(key)) latest.set(key, t)
  }
  const checks = sessionChecks(db, tasks)
  const alerts = []
  if (state !== 'running') alerts.push(state)
  if (row.last_error) alerts.push(row.last_error)
  if (row.backup_error_at !== null) alerts.push('backup_failed')
  if (row.backup_day !== beijingDay(now)) alerts.push('backup_due')
  if (row.gap_from !== null) alerts.push('catch_up_limit')
  if (+now - row.through_at > 360_000) alerts.push('planner_late')
  if (operator.length) alerts.push('operator_paused')
  if (blocked.length) alerts.push('source_paused')
  if (cool.size) alerts.push('network_backoff')
  if (tasks.some(t => t.state === 'ready' && +now - t.due > 600_000)) alerts.push('queue_late')
  if (checks.some(c => c.missing.length || c.unexpected.length)) alerts.push('session_gap')
  if (checks.some(c => c.unverifiedDays)) alerts.push('calendar_unverified')
  const summary: Record<string, number> = {}
  const results = [...latest.values()].map(t => {
    summary[t.state] = (summary[t.state] ?? 0) + 1
    return { feed: t.feed, target: t.target, state: t.state, scheduledAt: iso(t.due),
      completedAt: t.completedAt, attempts: t.attempts ?? 0, issue: t.issue ?? t.errorCode,
      inserted: t.inserted, unchanged: t.unchanged, retryAt: t.state === 'backoff' ? iso(t.readyAt) : null }
  })
  if (summary.failed) alerts.push('collection_failed')
  if (summary.partial) alerts.push('incomplete_data')
  const plan = preview(row.profile, now)
  return {
    dataset: mode, state, healthy: alerts.length === 0, alerts, asOf: iso(+now),
    profile: row.profile, feeds: plan.feeds, providers: plan.providers, starts: row.starts,
    startedAt: iso(row.started_at), heartbeatAt: iso(row.heartbeat_at), stoppedAt: iso(row.stopped_at),
    plannedThrough: iso(row.through_at), next: plan.next,
    gap: row.gap_from === null ? null : { after: iso(row.gap_from), through: iso(row.gap_to) },
    backup: { day: row.backup_day, verifiedAt: iso(row.backup_at), retained: row.backup_count, failedAt: iso(row.backup_error_at) },
    paused: { blocked, operator }, backoff: [...cool].map(([provider, until]) => ({ provider, until: iso(until) })),
    summary, results, sessionChecks: checks, versionChanges24h: changes(db, row.profile, now),
  }
}
