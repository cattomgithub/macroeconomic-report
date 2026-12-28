import { Cron } from 'croner'
import type { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { dataset, transaction } from '../db.ts'
import { recoverExpired } from '../jobs.ts'
import { providerOf } from './feeds.ts'
import { dailyPlan, runSlot, schedules, type PublicFeed } from './schedule.ts'

// Opt in by feed, not by provider. The ECB reference-rate API and decision
// pages, for example, have different automation reviews. Never inherit a new
// feed, a commercial integration or the interactive BLS override.
const core: PublicFeed[] = ['treasury', 'ecb', 'hicp', 'eu-prices', 'eu-unemployment',
  'eu-retail', 'eu-confidence', 'eu-trade', 'de-output', 'gdp']
const extended: PublicFeed[] = ['eu-bonds', 'it-bonds', 'ea-wages', 'rrp', 'us-budget',
  'jgb', 'fed', 'claims', 'pce', 'us-gdp', 'us-trade', 'us-retail', 'cn-trade',
  'jp-cpi', 'jp-tokyo', 'jp-wages', 'jp-trade', 'jp-spending']
export const profiles = { core, public: [...core, ...extended], offline: [] as PublicFeed[] }
export type Profile = keyof typeof profiles

export function profileName(name: string): Profile {
  if (!Object.hasOwn(profiles, name)) throw Error('invalid_profile')
  return name as Profile
}

const timers = schedules.map(({ time, feeds }) => ({ feeds, cron: new Cron(time, { timezone: 'Asia/Shanghai' }) }))
const day = 86_400_000
export const horizon = 7 * day
export const staleMs = 90_000
export const beijingDay = (now: Date) => runSlot(now, 'scheduled').slice(0, 10)
const midnight = (now: Date) => Date.parse(beijingDay(now) + 'T00:00:00+08:00')
export type Window = { feed: PublicFeed, target: string, dueAt: number, key: string }

// Croner is the one source of truth both for live triggers and catch-up.
// Evaluate the data period at the original instant, even after a month change.
export function windows(profile: Profile, after: number, through: number): Window[] {
  const allowed = profiles[profileName(profile)]
  if (through < after || through - after > horizon) throw Error('invalid_plan_range')
  const rows: Window[] = []
  for (const { feeds, cron } of timers) {
    if (!allowed.some(feed => feeds.includes(feed))) continue
    for (let at = cron.nextRun(new Date(after)); at && +at <= through; at = cron.nextRun(at)) {
      for (const { feed, target } of dailyPlan(at)) {
        if (!feeds.includes(feed) || !allowed.includes(feed)) continue
        const key = ['collect', feed, target, runSlot(at, 'scheduled')].join(':')
        rows.push({ key, feed, target, dueAt: +at })
      }
    }
  }
  return rows.sort((a, b) => a.dueAt - b.dueAt)
}

export function preview(profile: Profile, now: Date) {
  const render = ({ feed, target, dueAt }: Window) => ({ feed, target, dueAt: new Date(dueAt).toISOString() })
  const upcoming = windows(profile, +now, +now + day * 2)
  return {
    profile, timezone: 'Asia/Shanghai', feeds: profiles[profile],
    providers: [...new Set(profiles[profile].map(providerOf))].sort(),
    dueToday: windows(profile, midnight(now) - 1, +now).map(render),
    next: upcoming.filter(w => w.dueAt === upcoming[0].dueAt).map(render),
  }
}

export type Clock = {
  profile: Profile, owner: string | null, started_at: number, heartbeat_at: number,
  stopped_at: number | null, starts: number, through_at: number,
  gap_from: number | null, gap_to: number | null,
  backup_day: string | null, backup_at: number | null, backup_error_at: number | null,
  backup_count: number | null, last_error: string | null
}

export function clock(db: DatabaseSync) {
  return db.prepare('SELECT * FROM resident_state WHERE id=1').get() as Clock | undefined
}

export function acquire(db: DatabaseSync, profile: Profile) {
  if (dataset(db) !== 'live') throw Error('live_database_required')
  const allowed = profiles[profileName(profile)]
  const owner = randomUUID()
  return transaction(db, () => {
    const now = Date.now()
    const prior = clock(db)
    if (prior?.owner && prior.heartbeat_at + staleMs > now) throw Error('collector_already_running')
    // Start at Beijing midnight on first use. Changing profiles must not
    // retroactively authorize dispatch during an offline interval.
    const through = prior?.through_at ?? midnight(new Date(now)) - 1
    if (through > now) throw Error('clock_regressed')
    db.prepare(`INSERT INTO resident_state(id,profile,owner,started_at,heartbeat_at,through_at)
      VALUES(1,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET profile=excluded.profile,
      owner=excluded.owner, started_at=excluded.started_at, heartbeat_at=excluded.heartbeat_at,
      through_at=excluded.through_at, stopped_at=NULL, starts=starts+1, last_error=NULL`)
      .run(profile, owner, now, now, through)
    if (prior && prior.profile !== profile) {
      db.prepare(`UPDATE resident_tasks SET retired='disabled' WHERE retired IS NULL
        AND feed NOT IN (SELECT value FROM json_each(?))`).run(JSON.stringify(allowed))
      recordPlan(db, owner, prior.profile)
    }
    return owner
  })
}

export function heartbeat(db: DatabaseSync, owner: string) {
  const now = Date.now()
  const result = db.prepare('UPDATE resident_state SET heartbeat_at=? WHERE owner=? AND heartbeat_at<=?')
    .run(now, owner, now)
  if (!result.changes) throw Error('collector_lease_lost')
}

export function release(db: DatabaseSync, owner: string, failed = false) {
  db.prepare('UPDATE resident_state SET owner=NULL,stopped_at=?,last_error=? WHERE owner=?')
    .run(Date.now(), failed ? 'worker_failed' : null, owner)
}

// A crash can only leave both the intent and the watermark, or neither.
// Re-reading the same monthly table repeatedly cannot recreate a missed vintage.
// Coalesce only work which has not finished. Never retime a received observation.
export function planDue(db: DatabaseSync, owner: string) {
  return transaction(db, () => recordPlan(db, owner))
}

function recordPlan(db: DatabaseSync, owner: string, previous?: Profile) {
  heartbeat(db, owner)
  const state = clock(db)!
  const now = state.heartbeat_at
  const from = Math.max(now - horizon, state.through_at)
  const gap = db.prepare(`UPDATE resident_state SET gap_from=min(coalesce(gap_from,:start),:start),
    gap_to=max(coalesce(gap_to,:end),:end)`)
  if (from !== state.through_at && state.profile !== 'offline' && previous !== 'offline') {
    gap.run({ start: state.through_at, end: from })
  }
  const planned = windows(state.profile, from, now).filter(w => !previous || profiles[previous].includes(w.feed))
  // Recover only this collector's leases. A crash can leave a running
  // attempt even after a newer window has taken over the same target.
  const expired = db.prepare(`SELECT a.job_key FROM job_attempts a
    JOIN resident_tasks t ON a.job_key=t.job_key WHERE a.outcome='running' AND a.lease_until<=?`).all(now)
  for (const row of expired) recoverExpired(db, now, String(row.job_key))
  const insert = db.prepare(`INSERT INTO resident_tasks(job_key,feed,target,due_at) VALUES(?,?,?,?)
    ON CONFLICT(job_key) DO UPDATE SET retired=NULL WHERE retired='disabled'`)
  for (const w of planned) insert.run(w.key, w.feed, w.target, w.dueAt)
  if (planned.length || expired.length || previous || from !== state.through_at) {
    db.prepare(`UPDATE resident_tasks AS t SET retired='superseded'
      WHERE retired IS NULL AND due_at>=? AND EXISTS(SELECT 1 FROM resident_tasks newer
        WHERE newer.feed=t.feed AND newer.target=t.target AND newer.due_at>t.due_at AND newer.retired IS NULL)
      AND NOT EXISTS(SELECT 1 FROM job_status j WHERE j.key=t.job_key
          AND j.state IN ('running','succeeded','failed'))`).run(now - horizon)
  }
  // Only inspect the interval that just aged out. Re-scanning all completed
  // jobs every 15 seconds would make idle ticks costlier every day.
  const missed = db.prepare(`UPDATE resident_tasks SET retired='expired' WHERE retired IS NULL AND due_at>=? AND due_at<?
    AND NOT EXISTS(SELECT 1 FROM job_status j WHERE j.key=resident_tasks.job_key
      AND j.state IN ('succeeded','failed')) RETURNING due_at`).all(state.through_at - horizon, now - horizon)
  for (const row of missed) gap.run({ start: Number(row.due_at) - 1, end: Number(row.due_at) })
  db.prepare('UPDATE resident_state SET through_at=?').run(now)
  return planned.length
}

export function setPause(db: DatabaseSync, provider: string, paused: boolean) {
  if (dataset(db) !== 'live') throw Error('live_database_required')
  if (!profiles.public.some(f => providerOf(f) === provider) && !['fed-bulletins', 'ofac'].includes(provider)) {
    throw Error('invalid_provider')
  }
  if (paused) db.prepare('INSERT OR IGNORE INTO resident_pauses VALUES(?,?)').run(provider, Date.now())
  else db.prepare('DELETE FROM resident_pauses WHERE provider=?').run(provider)
  return { provider, operatorPaused: paused }
}
