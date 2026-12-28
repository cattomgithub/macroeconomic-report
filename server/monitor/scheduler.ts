import type { DatabaseSync } from 'node:sqlite'
import { dataset, transaction } from '../db.ts'
import { instant } from '../data/store.ts'
import { beijingDay, clock, planDue, type Profile } from '../collection/residentPlan.ts'
import { syncCalendar } from './calendar.ts'
import { dispatchChecks } from './checks.ts'
import { publishDue, scheduleEditions } from './editions.ts'
import { processInputs } from './flashes.ts'
import { scheduleRevisions } from './revisions.ts'

function midnight(now: string) {
  return new Date(beijingDay(new Date(now)) + 'T00:00:00+08:00').toISOString()
}

// The resident's collection horizon is separate. Even a much longer outage
// cannot discard an issue or change its historical evidence cutoff.
function tick(db: DatabaseSync, now: string, profile: Profile) {
  const prior = db.prepare('SELECT started_at,through_at FROM monitor_state WHERE id=1').get()
  const start = prior ? String(prior.started_at) : now
  const from = prior ? String(prior.through_at) : midnight(now)
  if (now < from) throw Error('clock_regressed')
  if (!prior || from.slice(0,13) !== now.slice(0,13)) syncCalendar(db, now)
  const scheduled = scheduleEditions(db, from, now)
  const processed = processInputs(db, now, midnight(start))
  const checks = dispatchChecks(db, profile, now)
  const published = publishDue(db, now)
  const revisions = scheduleRevisions(db, now)
  db.prepare(`INSERT INTO monitor_state(id,started_at,through_at) VALUES(1,?,?)
    ON CONFLICT(id) DO UPDATE SET through_at=excluded.through_at,last_failure=NULL`).run(start, now)
  return { through: now, scheduled, checks, processed, published, revisions }
}

export function replayTick(db: DatabaseSync, now: string) {
  if (dataset(db) !== 'replay') throw Error('replay_database_required')
  return transaction(db, () => tick(db, instant(now), 'offline'))
}

// Fence both planning and publishing with the current collector lease. No
// network I/O, external model work or sleep is allowed inside this commit.
export function residentTick(db: DatabaseSync, owner: string) {
  return transaction(db, () => {
    // Plan the original slots first, including those missed during downtime.
    // A calendar-only check must not supersede the scheduled job being audited.
    planDue(db, owner)
    const { profile, heartbeat_at } = clock(db)!
    return tick(db, new Date(heartbeat_at).toISOString(), profile)
  })
}
