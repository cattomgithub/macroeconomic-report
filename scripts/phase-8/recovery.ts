import { createHash } from 'node:crypto'
import {
  constants, copyFileSync, createReadStream, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { verifyDailyBackup } from '../../server/collection/residentBackup.ts'
import { validPeriod } from '../../server/data/store.ts'
import { dataset, openReader, type Dataset } from '../../server/db.ts'
import { recoveryStats } from '../../server/operations/recoveryStats.ts'
import { backupDatabase, restoreDatabase } from '../../server/recovery.ts'
import { privatePath, publishReport } from '../phase-3/private-report.ts'
import { verifyRestoration } from '../phase-3/verify-migration.ts'

const snapshot = 'snapshot.sqlite'
const restored = 'restored.sqlite'
const receipt = 'recovery.json'
// The four private, write-once results in the resident directory. Never scan
// the user's home, copy LaunchAgents, model config or arbitrary adjacent files.
const reports = [
  'overnight-20261229-0915.json',
  'release-cn-pmi-202612.json',
  'release-us-nfp-202612.json',
  'release-us-cpi-202612.json',
]

function checkDatabase(file: string) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const entry = lstatSync(file + suffix, { throwIfNoEntry: false })
    if (!entry && suffix) continue
    if (!entry || !entry.isFile() || entry.nlink !== 1 || entry.uid !== process.getuid?.()
      || (entry.mode & 0o777) !== 0o600) throw Error('unsafe_database')
  }
}

async function digest(path: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

function sidecars(dir: string, destination?: string) {
  privatePath(dir, true)
  const files: Record<string, string> = {}
  for (const name of reports) {
    const file = join(dir, name)
    if (!privatePath(file, false)) continue
    const bytes = readFileSync(file)
    const result = JSON.parse(bytes.toString('utf8'))
    if (!result?.checkedAt || !result.scheduledAt || (name.startsWith('overnight-')
      ? !['ok', 'attention', 'missed'].includes(result.outcome)
      : !result.status || result.period !== '2026-12' || name !== 'release-' + result.family?.toLowerCase() + '-202612.json')) {
      throw Error('invalid_attachment')
    }
    if (destination) writeFileSync(join(destination, name), bytes, { mode: 0o600, flag: 'wx', flush: true })
    files[name] = createHash('sha256').update(bytes).digest('hex')
  }
  return files
}

function requireDay(day: string) {
  if (!validPeriod(day) || day.length !== 10) throw Error('invalid_backup_day')
}

async function inspect(dir: string, kind: Dataset, day: string | null) {
  const before = join(dir, snapshot)
  const after = join(dir, restored)
  checkDatabase(before)
  checkDatabase(after)
  const copy = verifyRestoration(before, after, kind)
  const files = sidecars(join(dir, 'files'))
  const recovered = sidecars(join(dir, 'restored-files'))
  if (JSON.stringify(files) !== JSON.stringify(recovered)
    || [join(dir, 'files'), join(dir, 'restored-files')].some(d => readdirSync(d).length !== Object.keys(files).length)) {
    throw Error('attachment_mismatch')
  }
  const sha256 = await digest(before)
  const reader = openReader(after, 'snapshot')
  try {
    reader.exec('BEGIN')
    return {
      format: 1, sha256, files,
      summary: { ok: true, dataset: kind, daily: day, attachments: Object.keys(files).length,
        tables: copy.tables.length, ...recoveryStats(reader) },
    }
  } finally { reader.close() }
}

// The receipt is the final commit marker. Missing, damaged or unexpected
// members of an interrupted drill must never look like a successful restore.
export async function verifyRecovery(directory: string, kind: Dataset) {
  const dir = resolve(directory)
  privatePath(dir, true)
  const path = join(dir, receipt)
  if (!privatePath(path, false)) throw Error('missing_receipt')
  const saved = readFileSync(path, 'utf8')
  const day = JSON.parse(saved)?.summary?.daily
  if (day !== null) requireDay(day)
  const result = await inspect(dir, kind, day)
  if (saved !== JSON.stringify(result, null, 2) + '\n') throw Error('receipt_mismatch')
  return result.summary
}

export async function recover(source: string, directory: string, kind: Dataset, day: string | null = null) {
  const file = resolve(source)
  const dir = resolve(directory)
  const before = join(dir, snapshot)
  const files = join(dir, 'files')
  const recovered = join(dir, 'restored-files')
  if (dir === file || dir.startsWith(file + '.backups' + sep)
    || ['.backups', '-wal', '-shm', '-journal'].some(s => dir === file + s)) throw Error('invalid_destination')
  privatePath(dirname(dir), true)
  if (day === null) {
    checkDatabase(file)
    const reader = openReader(file, 'snapshot')
    try {
      if (dataset(reader) !== kind) throw Error('dataset_mismatch')
    } finally { reader.close() }
  } else {
    if (kind !== 'live') throw Error('live_database_required')
    requireDay(day)
    // This works even when the original database is unavailable.
    await verifyDailyBackup(file, day)
  }
  mkdirSync(dir, { mode: 0o700 })
  mkdirSync(files, { mode: 0o700 })
  mkdirSync(recovered, { mode: 0o700 })
  if (day === null) {
    const resident = kind === 'live' && basename(file) === 'resident.sqlite'
    const initial = resident && sidecars(dirname(file), files)
    await backupDatabase(file, before)
    // A one-shot report appeared or changed during the copy. Start again at
    // a stable boundary instead of mixing a newer file with an older database.
    if (resident && JSON.stringify(initial) !== JSON.stringify(sidecars(dirname(file)))) throw Error('backup_changed')
  } else {
    const from = join(file + '.backups', day)
    const expected = readFileSync(join(from, 'resident-v1.json'), 'utf8')
    copyFileSync(join(from, snapshot), before, constants.COPYFILE_EXCL)
    if (expected !== JSON.stringify({ source: basename(file), day, sha256: await digest(before) }) + '\n') {
      throw Error('invalid_backup')
    }
  }
  await restoreDatabase(before, join(dir, restored))
  sidecars(files, recovered)
  const result = await inspect(dir, kind, day)
  publishReport(dir, receipt, result)
  return result.summary
}

async function main() {
  const [action, first, second, third, ...extra] = process.argv.slice(2)
  if (!first || !second || extra.length) throw Error('invalid_command')
  if (action === 'verify' && third === undefined && (second === 'live' || second === 'replay')) return verifyRecovery(first, second)
  if (action === 'capture' && (third === 'live' || third === 'replay')) return recover(first, second, third)
  if (action === 'daily' && third) return recover(first, second, 'live', third)
  throw Error('invalid_command')
}

if (import.meta.main) {
  process.umask(0o077)
  try { console.log(JSON.stringify(await main())) }
  catch (error) {
    // SQLite and filesystem messages may contain private paths or row values.
    const code = error instanceof Error ? error.message : ''
    const safe = ['invalid_command', 'invalid_destination', 'unsafe_database', 'unsafe_audit_path',
      'unsafe_backup_entry', 'invalid_backup_day', 'invalid_backup', 'backup_changed', 'invalid_attachment',
      'attachment_mismatch', 'receipt_mismatch', 'missing_receipt', 'invalid_report_history', 'dataset_mismatch',
      'live_database_required', 'replay_database_required', 'schema_changed', 'migration_history_mismatch',
      'missing_or_changed_row', 'unexpected_rows', 'standalone_backup_required', 'wal_required']
    console.error(JSON.stringify({ ok: false, error: safe.includes(code) ? code : 'recovery_failed' }))
    process.exitCode = 1
  }
}
