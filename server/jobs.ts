import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { transaction } from './db.ts'

// Epoch milliseconds throughout. A business key identifies one unit of work across retries.
export type Job = {
  key: string
  kind: string
  state: 'queued' | 'running' | 'retryable' | 'succeeded' | 'failed'
  attempts: number
  maxAttempts: number
  createdAt: number
  updatedAt: number
  leaseUntil: number | null
  errorCode: string | null
}

export type Lease = { key: string, attempt: number, token: string, leaseUntil: number }

function millis(value = Date.now()) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('invalid_job_time')
  return value
}

export function getJob(db: DatabaseSync, key: string): Job | undefined {
  return db.prepare('SELECT * FROM job_status WHERE key = ?').get(key) as Job | undefined
}

export function enqueue(db: DatabaseSync, input: {
  key: string, kind: string, maxAttempts?: number, now?: number
}): Job {
  const { key, kind, maxAttempts = 3 } = input
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1) throw new RangeError('invalid_attempt_limit')
  return transaction(db, () => {
    db.prepare(`INSERT INTO jobs (key, kind, max_attempts, created_at)
                VALUES (?, ?, ?, ?) ON CONFLICT (key) DO NOTHING`)
      .run(key, kind, maxAttempts, millis(input.now))
    const job = getJob(db, key)
    if (!job || job.kind !== kind || job.maxAttempts !== maxAttempts) throw new Error('job_key_conflict')
    return job
  })
}

export function recoverExpired(db: DatabaseSync, now?: number, key?: string) {
  return db.prepare(`UPDATE job_attempts
                     SET outcome = 'retryable', error_code = 'lease_expired', finished_at = lease_until
                     WHERE outcome = 'running' AND lease_until <= ? AND (? IS NULL OR job_key = ?)`)
    .run(millis(now), key ?? null, key ?? null).changes
}

// Only claim and finish hold a write lock. Run the worker outside both transactions.
export function claim(db: DatabaseSync, key: string, options: {
  worker: string, leaseMs: number, now?: number
}): Lease | null {
  const { worker, leaseMs } = options
  if (!Number.isSafeInteger(leaseMs) || leaseMs <= 0) throw new RangeError('invalid_lease')
  return transaction(db, () => {
    const now = millis(options.now)
    recoverExpired(db, now, key)
    const job = getJob(db, key)
    if (!job || (job.state !== 'queued' && job.state !== 'retryable') || job.updatedAt > now) return null
    const attempt = job.attempts + 1
    const token = randomUUID()
    const leaseUntil = millis(now + leaseMs)
    db.prepare(`INSERT INTO job_attempts (job_key, attempt, worker, token, started_at, lease_until)
                VALUES (?, ?, ?, ?, ?, ?)`).run(key, attempt, worker, token, now, leaseUntil)
    return { key, attempt, token, leaseUntil }
  })
}

// A worker must commit its output and complete() in the same transaction.
// Losing the lease raises an error so that the caller rolls back the output too.
function finish(db: DatabaseSync, lease: Lease, outcome: 'succeeded' | 'retryable' | 'failed',
                code: string | null, now?: number) {
  transaction(db, () => {
    const at = millis(now)
    const result = db.prepare(`UPDATE job_attempts SET outcome = ?, error_code = ?, finished_at = ?
                               WHERE job_key = ? AND attempt = ? AND token = ? AND outcome = 'running'
                                 AND started_at <= ? AND lease_until > ?`)
      .run(outcome, code, at, lease.key, lease.attempt, lease.token, at, at)
    if (result.changes !== 1) throw new Error('lease_lost')
  })
}

export function complete(db: DatabaseSync, lease: Lease, now?: number) {
  finish(db, lease, 'succeeded', null, now)
}

export function fail(db: DatabaseSync, lease: Lease, options: {
  code: string, retryable: boolean, now?: number
}) {
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(options.code)) throw new Error('invalid_job_error_code')
  finish(db, lease, options.retryable ? 'retryable' : 'failed', options.code, options.now)
}
