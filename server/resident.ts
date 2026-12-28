import { resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { openReader, openWriter } from './db.ts'
import { verifyResidentDatabase } from './recovery.ts'
import { acquire, beijingDay, heartbeat, preview, profileName, release, setPause, type Profile } from './collection/residentPlan.ts'
import { dailyBackup } from './collection/residentBackup.ts'
import { drain } from './collection/residentQueue.ts'
import { residentStatus } from './collection/residentStatus.ts'
import { residentTick } from './monitor/scheduler.ts'
import { pollBulletins, subscriptions } from './monitor/incidents.ts'

const print = (value: object) => console.log(JSON.stringify(value))
const usage = 'npm run resident -- plan PROFILE | run DB PROFILE | status DB | check DB | pause|resume DB PROVIDER | ack-gap DB THROUGH_UTC'

export async function backupTick(db: DatabaseSync, file: string, owner: string, now: Date, backup = dailyBackup) {
  heartbeat(db, owner)
  let result
  try { result = await backup(file, now) }
  catch {
    db.prepare('UPDATE resident_state SET backup_error_at=? WHERE owner=?').run(Date.now(), owner)
    return { event: 'backup_failed' }
  }
  heartbeat(db, owner)
  db.prepare(`UPDATE resident_state SET backup_day=?,backup_at=?,backup_count=?,backup_error_at=NULL
    WHERE owner=?`).run(result.day, Date.now(), result.retained, owner)
  return { event: 'backup_verified', ...result }
}

export async function runCollector(db: DatabaseSync, file: string, profile: Profile, stop: AbortSignal,
  emit: (value: object) => void = print) {
  const owner = acquire(db, profile)
  let failed = true
  let lost = false
  const stopping = () => stop.aborted || lost
  // Keep the process lease independent of a potentially slow download. The job
  // lease separately fences the data transaction if a worker dies mid-request.
  const pulse = setInterval(() => {
    try { heartbeat(db, owner) } catch { lost = true }
  }, 20_000)
  // Downloads have their own timeouts. Neither a slow file nor a bulletin
  // fetch should postpone the 06:00 cutoff, or block the other collector.
  const requests = new AbortController()
  const inFlight = new Map<string, Promise<void>>()
  const monitor = () => {
    if (stopping() || profile === 'offline') return
    try {
      const result = residentTick(db, owner)
      if (result.processed.flash || result.scheduled || result.published || result.revisions.length) emit({ event: 'monitor', ...result })
    } catch {
      db.prepare(`UPDATE monitor_state SET last_failure=? WHERE EXISTS (SELECT 1 FROM resident_state WHERE owner=?)`)
        .run(new Date().toISOString(), owner)
      emit({ event: 'monitor_failed' })
      return
    }
    if (profile !== 'public') return
    for (const provider of subscriptions) {
      if (inFlight.has(provider)) continue
      const task = pollBulletins(db, owner, provider, (url, init) => fetch(url, { ...init,
        signal: init?.signal ? AbortSignal.any([init.signal, requests.signal]) : requests.signal }))
        .then(result => { if (result) emit({ event: 'bulletin', ...result }) })
        .catch(() => emit({ event: 'bulletin_failed', provider }))
        .finally(() => { inFlight.delete(provider) })
      inFlight.set(provider, task)
    }
  }
  const timer = setInterval(monitor, 15_000)
  const wait = async (ms: number) => {
    try { await delay(ms, undefined, { signal: stop }) }
    catch (error) { if (!stop.aborted) throw error }
  }
  try {
    emit({ event: 'started', profile })
    monitor()
    let verified = '', retryAfter = 0
    while (!stopping()) {
      const now = new Date()
      if (verified !== beijingDay(now) && +now >= retryAfter) {
        const result = await backupTick(db, file, owner, now)
        emit(result)
        if ('day' in result) verified = result.day
        else retryAfter = Date.now() + 15 * 60_000
      }
      if (stopping()) break
      const count = await drain(db, owner, { stopping, pace: () => wait(1000), emit })
      if (!stopping()) await wait(count === 12 ? 1000 : 15_000 - Date.now() % 15_000)
    }
    if (lost) throw Error('collector_lease_lost')
    failed = false
  } finally {
    clearInterval(timer)
    requests.abort()
    await Promise.all(inFlight.values())
    clearInterval(pulse)
    release(db, owner, failed)
    emit({ event: failed ? 'worker_failed' : 'stopped' })
  }
}

async function main() {
  const [action, argument, value, ...extra] = process.argv.slice(2)
  if (!argument || extra.length) throw Error(usage)
  if (action === 'plan' && !value) return print(preview(profileName(argument), new Date()))
  const file = resolve(argument)
  if (['status','check'].includes(action) && !value) {
    const reader = openReader(file, 'report')
    try {
      reader.exec('BEGIN')
      const status = residentStatus(reader)
      print(status)
      if (action === 'check' && !status.healthy) process.exitCode = 2
    } finally { reader.close() }
    return
  }
  if (!['run','pause','resume','ack-gap'].includes(action) || !value) throw Error(usage)
  verifyResidentDatabase(file)
  const db = openWriter(file)
  try {
    if (action === 'ack-gap') {
      const end = Date.parse(value)
      if (!Number.isSafeInteger(end) || new Date(end).toISOString() !== value ||
        !db.prepare('UPDATE resident_state SET gap_from=NULL, gap_to=NULL WHERE gap_to=?').run(end).changes) {
        throw Error('gap_mismatch')
      }
      return print({ acknowledgedThrough: value })
    }
    if (action !== 'run') return print(setPause(db, value, action === 'pause'))
    const controller = new AbortController()
    const stop = () => controller.abort()
    process.on('SIGINT', stop)
    process.on('SIGTERM', stop)
    try { await runCollector(db, file, profileName(value), controller.signal) }
    finally {
      process.off('SIGINT', stop)
      process.off('SIGTERM', stop)
    }
  } finally { db.close() }
}

if (import.meta.main) {
  process.umask(0o077)
  try { await main() }
  catch (error) {
    const message = error instanceof Error ? error.message : ''
    const known = ['collector_already_running', 'collector_lease_lost', 'invalid_profile', 'invalid_provider',
      'database_required', 'unsafe_database', 'live_database_required', 'migration_required', 'wal_required',
      'gap_mismatch', 'clock_regressed', usage]
    console.error(JSON.stringify({ error: known.includes(message) ? message : 'collector_failed' }))
    process.exitCode = 1
  }
}
