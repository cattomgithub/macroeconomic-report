import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { dataset, transaction } from '../../db.ts'
import { observationAt } from '../../data/store.ts'
import { claim, complete, enqueue, fail, recoverExpired } from '../../jobs.ts'
import { runSlot } from '../schedule.ts'
import { archiveBatch, type Batch } from './archive.ts'
import { readEtfirst, validEtfirst } from './etfirst.ts'
import { readFutu, validFutu } from './futu.ts'
import { readFuyao, validFuyao } from './fuyao.ts'
import { readWind, validWind } from './wind.ts'
import { providers, type Provider } from './types.ts'

const validate = { wind: validWind, etfirst: validEtfirst, futu: validFutu, fuyao: validFuyao }
export function validRequest(provider: string, args: string[]): provider is Provider {
  return Object.hasOwn(validate, provider) && validate[provider as Provider](args)
}

// Deliberately separate from the public feed scheduler. One explicit operation,
// no retry, no automatic fallback to another account.
async function read(db: DatabaseSync, provider: Provider, args: string[], asOf: string): Promise<Batch> {
  if (provider === 'fuyao') return readFuyao(args)
  if (provider === 'wind') return { receipt: await readWind(args, undefined,
    (id, period) => observationAt(db, id, period, asOf)?.observation.value) }
  return { receipt: await (provider === 'futu' ? readFutu : readEtfirst)(args) }
}

export async function collectCommercial(db: DatabaseSync, provider: Provider, args: string[], reader = read) {
  if (dataset(db) !== 'live') throw new Error('live_database_required')
  if (!providers.includes(provider) || !validRequest(provider, args)) throw new Error('invalid_commercial_request')
  const start = new Date()
  const slot = runSlot(start, 'manual')
  const worker = 'commercial-' + provider
  const request = provider === 'fuyao' ? args.slice(2) :
    provider === 'futu' ? [...args.slice(0,2), ...args.slice(2).sort()] : args
  const fingerprint = createHash('sha256').update(JSON.stringify(request)).digest('hex').slice(0, 24)
  const key = ['commercial', provider, slot, fingerprint].join(':')
  const lock = transaction(db, () => {
    const prior = db.prepare(`SELECT outcome FROM commercial_receipts WHERE provider=? AND calls>0
      AND outcome IN ('auth','permission','rate_limited','daily_limited') AND date(received_at,'+8 hours')=?
      ORDER BY received_at DESC LIMIT 1`).get(provider, slot.slice(0, 10))
    if (prior) return { reason: 'source_paused' as const }
    // One active operation per provider across processes using this database.
    const running = db.prepare("SELECT job_key FROM job_attempts WHERE worker=? AND outcome='running'").all(worker)
    for (const row of running) recoverExpired(db, +start, String(row.job_key))
    if (db.prepare("SELECT 1 FROM job_attempts WHERE worker=? AND outcome='running'").get(worker)) {
      return { reason: 'in_progress' as const }
    }
    if (provider === 'etfirst' && db.prepare(`SELECT 1 FROM commercial_receipts WHERE provider='etfirst'
      AND received_at > ? LIMIT 1`).get(new Date(+start - 5000).toISOString())) {
      return { reason: 'cooldown' as const }
    }
    const job = enqueue(db, { key, kind: 'commercial', maxAttempts: 1 })
    // A noninteractive Keychain denial did not send any request. The user can
    // immediately choose the interactive route, but cannot repeat a paid read.
    const jobKey = provider === 'fuyao' && args[1] === 'confirm' && job.errorCode === 'local_auth'
      ? key + ':confirm' : key
    if (jobKey !== key) enqueue(db, { key: jobKey, kind: 'commercial', maxAttempts: 1 })
    const lease = claim(db, jobKey, { worker, leaseMs: 240_000 })
    if (lease) return { lease }
    const previous = db.prepare('SELECT status FROM collection_runs WHERE job_key=?').get(jobKey)
    return previous?.status === 'ok' ? { reason: 'duplicate' as const } : { reason: 'previous_incomplete' as const }
  })
  if (!lock.lease) return { provider, status: 'skipped' as const, reason: lock.reason, calls: 0 }

  const lease = lock.lease
  const target = slot.slice(0, 10)
  const log = (status: string, code: string, at: string, inserted = 0, unchanged = 0) => {
    db.prepare(`INSERT INTO collection_runs (job_key,attempt,feed,target,completed_at,status,inserted,unchanged)
      VALUES (?,?,?,?,?,?,?,?)`).run(lease.key, lease.attempt, provider, target, new Date().toISOString(),
      status, inserted, unchanged)
    if (status !== 'ok') {
      db.prepare(`INSERT INTO quality_issues (job_key, attempt, period, code, detected_at)
        VALUES (?,?,?,?,?)`).run(lease.key, lease.attempt, target, code, at)
    }
  }
  let attempted: Batch | undefined
  try {
    const batch = await reader(db, provider, args, start.toISOString())
    const { receipt } = batch
    if (receipt.provider !== provider) throw new Error('wrong_provider')
    attempted = batch
    const { action, receivedAt, outcome, calls } = receipt
    return transaction(db, () => {
      const archived = archiveBatch(db, batch)
      const status = outcome === 'ok' || outcome === 'partial' ? outcome : outcome === 'empty' ? 'pending' : 'failed'
      if (status === 'failed') fail(db, lease, { code: outcome === 'auth' && !calls ? 'local_auth' : outcome,
        retryable: false })
      else complete(db, lease)
      const issue = receipt.checks?.some(c => c.note === 'sample_differs_from_local_closes')
        ? 'different_index_closes' : 'commercial_' + outcome
      log(status, issue, receivedAt, archived.inserted, archived.unchanged)
      return { provider, action, status, outcome, receivedAt, calls, ...archived,
        checks: receipt.checks?.length ?? 0, leads: receipt.leads?.length ?? 0 } as const
    })
  } catch (err) {
    if (err instanceof Error && err.message === 'lease_lost') throw err
    const code = err instanceof Error && ['conflicting_calendar','conflicting_replay'].includes(err.message)
      ? err.message : 'commercial_failed'
    return transaction(db, () => {
      fail(db, lease, { code, retryable: false })
      const at = new Date().toISOString()
      const max = provider === 'fuyao' ? 2 : 1
      const n = attempted?.receipt.calls
      const calls = n !== undefined && Number.isInteger(n) && n >= 0 && n <= max ? n : max
      const action = provider === 'fuyao' ? 'daily:' + args.slice(2).join(':')
        : provider === 'futu' ? args[1] : args.join(':')
      // This separately timed failure records the cost without persisting a rejected payload.
      if (!db.prepare('SELECT id FROM commercial_receipts WHERE provider=? AND action=? AND received_at=?')
        .get(provider, action, at)) {
        archiveBatch(db, { receipt: { provider, action, receivedAt: at, outcome: 'invalid', calls } })
      }
      log('failed', code, at)
      return { provider, status: 'failed' as const, outcome: code, calls }
    })
  }
}
