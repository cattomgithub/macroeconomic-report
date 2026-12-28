import { createHash } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export type Dataset = 'live' | 'replay'

const dir = new URL('./migrations/', import.meta.url)
const migrations = readdirSync(dir).filter(name => name.endsWith('.sql')).sort().map((name, i) => {
  if (Number(name.split('-')[0]) !== i + 1) throw new Error('invalid_migration_order')
  const sql = readFileSync(new URL(name, dir), 'utf8')
  return { name, sql, digest: createHash('sha256').update(sql).digest('hex') }
})

// Synchronous writes only. Nested operations share the parent's commit or rollback.
export function transaction<T>(db: DatabaseSync, action: () => T): T {
  if (db.isTransaction) return action()
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = action()
    if (result instanceof Promise) throw new Error('async_transaction')
    db.exec('COMMIT')
    return result
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}

export function dataset(db: DatabaseSync): Dataset {
  const kind = db.prepare('SELECT dataset FROM project WHERE id = 1').get()?.dataset
  if (kind !== 'live' && kind !== 'replay') throw new Error('unknown_dataset')
  return kind
}

function appliedCount(db: DatabaseSync) {
  const rows = db.prepare('SELECT name, digest FROM schema_migrations ORDER BY name').all()
  for (const [i, row] of rows.entries()) {
    if (row.name !== migrations[i]?.name || row.digest !== migrations[i].digest) {
      throw new Error('migration_history_mismatch')
    }
  }
  return rows.length
}

function migrate(db: DatabaseSync, kind: Dataset) {
  transaction(db, () => {
    const empty = !db.prepare("SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").get()
    if (empty) {
      db.exec(`CREATE TABLE schema_migrations (
        name TEXT PRIMARY KEY, digest TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      ) STRICT`)
    }
    const start = appliedCount(db)
    if (!empty && dataset(db) !== kind) throw new Error('dataset_mismatch')
    for (const file of migrations.slice(start)) {
      db.exec(file.sql)
      db.prepare('INSERT INTO schema_migrations (name, digest) VALUES (?, ?)').run(file.name, file.digest)
    }
    if (empty) db.prepare('INSERT INTO project (id, dataset) VALUES (1, ?)').run(kind)
  })
}

export function openWriter(path: string, kind: Dataset = 'live'): DatabaseSync {
  if (!path || path === ':memory:') throw new Error('expected_database_file')
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    closeSync(openSync(path, 'wx', 0o600))
  }
  const db = new DatabaseSync(path)
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON; PRAGMA busy_timeout = 5000')
    // Check identity before changing persistent pragmas on an existing file.
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'").get()) {
      if (dataset(db) !== kind) throw new Error('dataset_mismatch')
      appliedCount(db)
    }
    if (db.prepare('PRAGMA journal_mode = WAL').get()?.journal_mode !== 'wal') throw new Error('wal_required')
    db.exec('PRAGMA synchronous = FULL')
    migrate(db, kind)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

// Recovery can copy a recognized older schema without applying any migrations.
// 010–016 are additive. Preserve the offline 009 copy and pre-upgrade 010
// reports without relaxing the schema checks on operational connections.
export function openReader(path: string, mode: 'current' | 'snapshot' | 'report' = 'current'): DatabaseSync {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    db.exec('PRAGMA query_only = ON; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 1000')
    const count = appliedCount(db)
    const compatible = mode === 'report' && [9, 10, 13, 14, 15].includes(count) && migrations.length <= 16
    if (!count || (mode !== 'snapshot' && !compatible && count !== migrations.length)) throw new Error('migration_required')
    dataset(db)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

export function needsMigration(db: DatabaseSync) {
  return appliedCount(db) !== migrations.length
}
