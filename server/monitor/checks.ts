import type { DatabaseSync } from 'node:sqlite'
import { profiles, windows, type Profile } from '../collection/residentPlan.ts'
import { runSlot } from '../collection/schedule.ts'
import { dueChecks, type CalendarEntry } from './calendar.ts'

// Reuse the collector's persisted queue and all its pause, lease, backoff and
// provider checks. A calendar can never introduce a feed or a request URL.
export function dispatchChecks(db: DatabaseSync, profile: Profile, now: string) {
  const at = Date.parse(now)
  const allowed = profiles[profile]
  const due = dueChecks(db, now)
  let added = 0
  for (const entry of due) {
    const { family, period, feed, target, checkAt, id } = entry
    if (!allowed.includes(feed) || !checkAt || db.prepare(`SELECT 1 FROM monitor_decisions m
      JOIN releases r ON m.release_id=r.id WHERE r.family=? AND r.period=? AND m.level IS NOT NULL`)
      .get(family, period)) continue
    // After a successful but empty check, try once more after 15 minutes
    // and once after an hour. A transport failure follows the collector's
    // own retry budget and must not start a fresh budget through the calendar.
    const attempts = db.prepare(`SELECT t.job_key,t.retired,j.state,r.completed_at,r.status FROM calendar_checks c
      JOIN resident_tasks t ON t.job_key=c.job_key LEFT JOIN job_status j ON j.key=t.job_key
      LEFT JOIN collection_runs r ON r.job_key=t.job_key AND r.attempt=j.attempts
      WHERE c.calendar_id=? ORDER BY c.created_at`).all(id)
    const last = attempts.at(-1)
    if (last && (attempts.length >= 3 || last.status === 'failed' ||
      (!last.retired && last.state !== 'succeeded' && last.status !== 'pending'))) continue
    const earliest = last?.completed_at
      ? Date.parse(String(last.completed_at)) + (attempts.length === 1 ? 15 : 60) * 60_000
      : Date.parse(checkAt)
    if (at < earliest) continue

    let key = db.prepare(`SELECT job_key FROM resident_tasks WHERE feed=? AND target=?
      AND retired IS NULL AND due_at>=? AND due_at<=? ORDER BY due_at LIMIT 1`)
      .get(feed, target, earliest, at)?.job_key
    if (key && attempts.some(a => a.job_key === key)) continue
    // A nearby regular run is already authorized. In particular keep the
    // holiday H.4.1 check at 05:55 without adding another one at 05:30.
    if (!key && windows(profile, at - 1, at + 30 * 60_000).some(w =>
      w.feed === feed && w.target === target)) continue
    if (!key) {
      key = ['collect', feed, target, runSlot(new Date(at), 'scheduled'), 'calendar', id].join(':')
      db.prepare('INSERT INTO resident_tasks(job_key,feed,target,due_at) VALUES (?,?,?,?) ON CONFLICT DO NOTHING')
        .run(key, feed, target, at)
    }
    const result = db.prepare(`INSERT INTO calendar_checks(calendar_id,job_key,created_at,dedicated)
      VALUES (?,?,?,?) ON CONFLICT DO NOTHING`).run(id, key, now, Number(String(key).includes(':calendar:')))
    added += Number(result.changes)
  }
  return added
}

// A schedule can be cancelled while a different provider is downloading.
// Retire only tasks that were created specifically for the old calendar.
export function checkActive(db: DatabaseSync, key: string) {
  return !!db.prepare(`SELECT 1 FROM calendar_checks c JOIN calendar_versions v ON v.id=c.calendar_id
    WHERE c.job_key=? AND c.dedicated=1 AND v.status<>'cancelled' AND NOT EXISTS
    (SELECT 1 FROM calendar_versions n WHERE n.family=v.family AND n.period=v.period AND n.version>v.version)`).get(key)
}

export function calendarState(entry: CalendarEntry, now: string, profile: Profile) {
  if (entry.status === 'cancelled') return 'cancelled'
  if (entry.checkAt === null) return entry.precision
  if (entry.checkAt > now) return 'scheduled'
  return profiles[profile].includes(entry.feed) ? 'awaiting_original' : 'outside_collection_profile'
}
