import { lstatSync } from 'node:fs'
import { resolve } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { dataset, openReader, type Dataset } from '../../server/db.ts'
import { assertIntegrity } from '../../server/recovery.ts'

class VerificationError extends Error {
  table?: string
  constructor(code: string, table?: string) {
    super(code)
    this.table = table
  }
}

function schema(db: DatabaseSync, name: 'original' | 'main') {
  const migrations = Number(db.prepare(`SELECT count(*) AS n FROM ${name}.schema_migrations`).get()?.n)
  const tables = db.prepare(`SELECT name FROM ${name}.sqlite_schema
    WHERE type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name`).all().map(r => String(r.name))
  if (migrations < 9 || tables.some(t => !/^[a-z][a-z0-9_]*$/.test(t))) throw new VerificationError('unsupported_schema')
  if (migrations >= 10 && !['resident_state', 'resident_pauses', 'resident_tasks'].every(t => tables.includes(t))) {
    throw new VerificationError('missing_resident_schema')
  }
  return { migrations, tables }
}

function compare(db: DatabaseSync, allowAppend: boolean, exact: boolean) {
  const before = schema(db, 'original')
  const after = schema(db, 'main')
  // Keep the old column definitions, primary keys, immutable-data triggers,
  // views and indexes. Physical page numbers may change during restoration.
  if (db.prepare(`SELECT EXISTS(
      SELECT type,name,tbl_name,sql FROM original.sqlite_schema WHERE name NOT GLOB 'sqlite_*'
      EXCEPT SELECT type,name,tbl_name,sql FROM main.sqlite_schema
    ) AS changed`).get()?.changed) throw new VerificationError('schema_changed')
  if (exact && (after.migrations !== before.migrations || db.prepare(`SELECT EXISTS(
      SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name NOT GLOB 'sqlite_*'
      EXCEPT SELECT type,name,tbl_name,sql FROM original.sqlite_schema
    ) AS changed`).get()?.changed)) throw new VerificationError('schema_changed')

  const tables = []
  const skippedTables = []
  for (const name of before.tables) {
    if (allowAppend && name.startsWith('resident_')) {
      skippedTables.push(name)
      continue
    }
    // Every project table has a primary key. Exact set inclusion plus equal
    // counts proves equality without converting real, int64 or text to JSON.
    const result = db.prepare(`SELECT
      (SELECT count(*) FROM original."${name}") AS source,
      (SELECT count(*) FROM main."${name}") AS target,
      EXISTS(SELECT * FROM original."${name}" EXCEPT SELECT * FROM main."${name}") AS changed`).get()!
    if (result.changed) throw new VerificationError('missing_or_changed_row', name)
    if (!allowAppend && name !== 'schema_migrations' && result.source !== result.target) {
      throw new VerificationError('unexpected_rows', name)
    }
    tables.push({ name, source: result.source, target: result.target })
  }
  return {
    ok: true, allowAppend, sourceMigrations: before.migrations, targetMigrations: after.migrations,
    tables, addedTables: after.tables.filter(name => !before.tables.includes(name)), skippedTables,
  }
}

export function verifyMigration(source: string, target: string, allowAppend = false) {
  return verifyFiles(source, target, 'live', allowAppend, false)
}

// An isolated restore must match the entire snapshot. Require a WAL target,
// no additional schema objects, and exact rows even for operational tables.
export function verifyRestoration(source: string, target: string, kind: Dataset) {
  return verifyFiles(source, target, kind, false, true)
}

function verifyFiles(source: string, target: string, kind: Dataset, allowAppend: boolean, exact: boolean) {
  const input = resolve(source)
  const output = resolve(target)
  const from = lstatSync(input)
  const to = lstatSync(output)
  if (!from.isFile() || !to.isFile() || (from.dev === to.dev && from.ino === to.ino)) {
    throw new VerificationError('distinct_files_required')
  }
  if (['-wal', '-shm', '-journal'].some(s => lstatSync(input + s, { throwIfNoEntry: false }))) {
    throw new VerificationError('standalone_backup_required')
  }
  const original = openReader(input, 'snapshot')
  try {
    original.exec('BEGIN')
    if (original.prepare('PRAGMA journal_mode').get()?.journal_mode !== 'delete') {
      throw new VerificationError('standalone_backup_required')
    }
    if (dataset(original) !== kind) throw new VerificationError(kind + '_database_required')
    assertIntegrity(original)
    const db = openReader(output, 'snapshot')
    try {
      // Both handles are read-only. Pin one committed view of the running
      // target for all comparisons and keep EXCEPT's temporary data in RAM.
      db.exec('PRAGMA temp_store = MEMORY')
      db.prepare('ATTACH DATABASE ? AS original').run(input)
      db.exec('BEGIN')
      if (dataset(db) !== kind) throw new VerificationError(kind + '_database_required')
      if (exact && db.prepare('PRAGMA main.journal_mode').get()?.journal_mode !== 'wal') {
        throw new VerificationError('wal_required')
      }
      assertIntegrity(db)
      return compare(db, allowAppend, exact)
    } finally { db.close() }
  } finally { original.close() }
}

if (import.meta.main) {
  try {
    const [source, target, flag, ...extra] = process.argv.slice(2)
    if (!source || !target || extra.length || (flag !== undefined && flag !== '--allow-append')) {
      throw new VerificationError('expected_source_target_optional_allow_append')
    }
    console.log(JSON.stringify(verifyMigration(source, target, flag === '--allow-append')))
  } catch (error) {
    // Never print SQLite exceptions, raw database values or filesystem paths.
    const failure = error instanceof VerificationError ? error : new VerificationError('migration_check_failed')
    console.error(JSON.stringify({ ok: false, error: failure.message, table: failure.table }))
    process.exitCode = 1
  }
}
