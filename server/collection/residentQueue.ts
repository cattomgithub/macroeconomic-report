import type { DatabaseSync } from 'node:sqlite'
import type { Job } from '../jobs.ts'
import { providerOf } from './feeds.ts'
import { checkActive } from '../monitor/checks.ts'
import { waitForEuBondSlot } from './euBonds.ts'
import { blockedProviders, runSlot, runTasks, type PublicFeed } from './schedule.ts'
import { beijingDay, clock, heartbeat, horizon, planDue, profiles, type Profile } from './residentPlan.ts'

type Row = {
  key: string, feed: PublicFeed, target: string, due: number, state: Job['state'] | null,
  updatedAt: number | null, attempts: number | null, errorCode: string | null, leaseUntil: number | null,
  result: 'ok' | 'pending' | 'partial' | 'failed' | null, completedAt: string | null,
  inserted: number | null, unchanged: number | null, issue: string | null
}

// Provider-level cooling is derived from the committed attempt, not an in-memory
// retry timer. A restart between fail() and the next tick retains the same delay.
const backoff = [60_000, 300_000, 1_800_000]
export function queue(db: DatabaseSync, profile: Profile, now: Date) {
  const allowed = profiles[profile]
  const providers = new Set(allowed.map(providerOf))
  const blocked = [...blockedProviders(db, beijingDay(now))].filter(p => providers.has(p)).sort()
  const operator = db.prepare('SELECT provider FROM resident_pauses ORDER BY provider')
    .all().map(r => String(r.provider)).filter(p => providers.has(p))
  const rows = db.prepare(`SELECT t.job_key AS key,t.feed,t.target,t.due_at AS due,
    j.state,j.updatedAt,j.attempts,j.errorCode,j.leaseUntil,r.status AS result,
    r.completed_at AS completedAt,r.inserted,r.unchanged,
    (SELECT code FROM quality_issues q WHERE q.job_key=t.job_key AND q.attempt=j.attempts ORDER BY q.id LIMIT 1) AS issue
    FROM resident_tasks t LEFT JOIN job_status j ON j.key=t.job_key
    LEFT JOIN collection_runs r ON r.job_key=t.job_key AND r.attempt=j.attempts
    WHERE t.retired IS NULL AND t.due_at BETWEEN ? AND ? ORDER BY t.due_at DESC,t.rowid`)
    .all(+now - horizon, +now) as Row[]
  const cool = new Map<string, number>()
  // Superseding a missed window must not cancel its provider's cooldown.
  const recent = db.prepare(`SELECT r.feed,r.attempt,a.finished_at,a.error_code
    FROM collection_runs r JOIN resident_tasks t USING(job_key) JOIN job_attempts a USING(job_key,attempt)
    WHERE r.status='failed' AND r.completed_at>=?`).all(new Date(+now - backoff[2]).toISOString())
  for (const r of recent) {
    const provider = providerOf(String(r.feed))
    if (!providers.has(provider) || !/^(read_failed|http_5\d\d)$/.test(String(r.error_code))) continue
    const until = Number(r.finished_at) + backoff[Math.min(Number(r.attempt), 3) - 1]
    if (until > +now) cool.set(provider, Math.max(until, cool.get(provider) ?? 0))
  }
  const tasks = rows.filter(r => allowed.includes(r.feed)).map(r => {
    const provider = providerOf(r.feed)
    const readyAt = cool.get(provider)
    const state = r.state === 'succeeded' || r.state === 'failed' ? (r.result ?? 'failed')
      : r.state === 'running' && r.leaseUntil! > +now ? 'running'
      : blocked.includes(provider) ? 'source_paused'
      : operator.includes(provider) ? 'operator_paused'
      : readyAt ? 'backoff' : 'ready'
    return { ...r, provider, state, readyAt }
  })
  return { blocked, operator, tasks, cool }
}

// Claim at most one task at a time. Re-evaluate pauses, leases, profile and
// provider limits between tasks. Check ownership before each network request
// and once more inside the same transaction that commits the observations.
export async function drain(db: DatabaseSync, owner: string, options: {
  request?: typeof fetch, stopping?: () => boolean, pace?: () => Promise<void>,
  emit?: (entry: object) => void,
} = {}) {
  planDue(db, owner)
  const profile = clock(db)!.profile
  let count = 0
  while (count < 12 && !options.stopping?.()) {
    if (count && options.pace) await options.pace()
    if (options.stopping?.()) break
    heartbeat(db, owner)
    const now = new Date()
    const { tasks } = queue(db, profile, now)
    const r = tasks.find(t => t.state === 'ready')
    if (!r) break
    const { feed, target, due } = r
    const suffix = r.key.match(/:calendar:\d+$/)?.[0] ?? ''
    if (suffix && !checkActive(db, r.key)) {
      db.prepare("UPDATE resident_tasks SET retired='superseded' WHERE job_key=?").run(r.key)
      continue
    }
    const slot = runSlot(new Date(due), 'scheduled') + suffix
    if (r.key !== ['collect',feed,target,slot].join(':')) throw Error('invalid_scheduled_key')
    // The original slot determines idempotency. The *actual* Beijing day
    // determines today's 403/429 circuit, including after overnight downtime.
    const verify = () => heartbeat(db, owner)
    const request: typeof fetch = async (url, init) => {
      if (feed === 'eu-bonds' && !options.request) await waitForEuBondSlot()
      verify()
      return (options.request ?? fetch)(url, init)
    }
    const [result] = await runTasks(db, [{ feed, target }], slot, request, undefined,
      { pauseSlot: beijingDay(now), verify })
    heartbeat(db, owner)
    count++
    options.emit?.({ event: 'collection', feed, target, scheduledAt: new Date(due).toISOString(),
      status: result.status, inserted: result.inserted, unchanged: result.unchanged, issue: result.issues[0]?.code })
    if (result.status === 'skipped' || result.issues[0]?.code === 'source_paused') break
  }
  return count
}
