import { closeSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { dataset, openReader } from './db.ts'

export function assertIntegrity(db: DatabaseSync): void {
  if (db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') {
    throw new Error('SQLite integrity_check failed')
  }
  if (db.prepare('PRAGMA foreign_key_check').get()) {
    throw new Error('SQLite foreign_key_check failed')
  }
}

function assertAbsent(path: string): void {
  // lstat also catches a dangling symlink.
  if (lstatSync(path, { throwIfNoEntry: false })) throw new Error(`Path already exists: ${path}`)
}

function assertNoJournals(path: string): void {
  for (const suffix of ['-wal', '-shm', '-journal']) assertAbsent(path + suffix)
}

async function snapshot(source: string, target: string, operation: 'backup' | 'restore'): Promise<void> {
  const input = resolve(source)
  const output = resolve(target)
  assertAbsent(output)
  assertNoJournals(output)
  if (operation === 'restore') assertNoJournals(input)
  mkdirSync(dirname(output), { recursive: true, mode: 0o700 })
  const dir = mkdtempSync(join(dirname(output), '.snapshot-'))
  const file = join(dir, 'copy.sqlite')
  try {
    const reader = openReader(input, 'snapshot')
    try {
      // Pin one committed snapshot even if a worker updates the source while pages are copied.
      reader.exec('BEGIN; SELECT count(*) FROM sqlite_schema')
      if (operation === 'restore' && reader.prepare('PRAGMA journal_mode').get()?.journal_mode !== 'delete') {
        throw new Error('Restore requires a standalone backup')
      }
      closeSync(openSync(file, 'wx', 0o600))
      await backup(reader, file)
    } finally {
      reader.close()
    }

    const copy = new DatabaseSync(file)
    try {
      const mode = operation === 'restore' ? 'wal' : 'delete'
      if (copy.prepare(`PRAGMA journal_mode = ${mode}`).get()?.journal_mode !== mode) {
        throw new Error(`Could not enable SQLite journal mode ${mode}`)
      }
      assertIntegrity(copy)
    } finally {
      copy.close()
    }

    // Publishing a closed file via a hard link cannot replace a racing writer's target.
    assertNoJournals(file)
    assertNoJournals(output)
    linkSync(file, output)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export function backupDatabase(source: string, target: string): Promise<void> {
  return snapshot(source, target, 'backup')
}

export function restoreDatabase(source: string, target: string): Promise<void> {
  return snapshot(source, target, 'restore')
}

// Never create an empty replacement DB because the intended volume disappeared.
// Migrations and initialization are deliberate, separate CLI operations.
export function verifyResidentDatabase(file: string) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const stat = lstatSync(file + suffix, { throwIfNoEntry: false })
    if (!stat && !suffix) throw Error('database_required')
    if (stat && (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o777) !== 0o600 ||
      (process.getuid && stat.uid !== process.getuid()))) throw Error('unsafe_database')
  }
  const db = openReader(file)
  try {
    if (dataset(db) !== 'live') throw Error('live_database_required')
    if (db.prepare('PRAGMA journal_mode').get()?.journal_mode !== 'wal') throw Error('wal_required')
    assertIntegrity(db)
  } finally { db.close() }
}
