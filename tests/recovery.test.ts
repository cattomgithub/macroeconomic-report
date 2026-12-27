import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { openReader, openWriter } from '../server/db.ts'
import { assertIntegrity, backupDatabase, restoreDatabase } from '../server/recovery.ts'

let dir: string
let live: string
let saved: string
let target: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'macro-recovery-'))
  live = join(dir, 'live.sqlite')
  saved = join(dir, 'backup.sqlite')
  target = join(dir, 'restored.sqlite')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

it('captures committed WAL pages only and restores a separate writable WAL database', async () => {
  const periods = (db: DatabaseSync) =>
    db.prepare("SELECT period FROM events WHERE family = 'US-CPI' ORDER BY period").all().map(row => row.period)
  const writer = openWriter(live)
  try {
    writer.exec(`
      PRAGMA wal_autocheckpoint = 0;
      INSERT INTO events (family, period) VALUES ('US-CPI', '2026-03');
      BEGIN IMMEDIATE;
      INSERT INTO events (family, period) VALUES ('US-CPI', '2026-04');
    `)
    expect(statSync(live + '-wal').size).toBeGreaterThan(0)
    const pending = backupDatabase(live, saved)
    writer.exec('COMMIT')
    await pending
    await restoreDatabase(saved, target)
    expect(periods(writer)).toEqual(['2026-03', '2026-04'])
  } finally {
    writer.close()
  }

  expect(readdirSync(dir).sort()).toEqual(['backup.sqlite', 'live.sqlite', 'restored.sqlite'])
  for (const path of [saved, target]) expect(statSync(path).mode & 0o777).toBe(0o600)
  const reader = openReader(target)
  try {
    assertIntegrity(reader)
    expect(reader.prepare('PRAGMA journal_mode').get()?.journal_mode).toBe('wal')
    expect(periods(reader)).toEqual(['2026-03'])
  } finally {
    reader.close()
  }
  const restored = openWriter(target)
  try {
    restored.exec("INSERT INTO events (family, period) VALUES ('US-CPI', '2026-05')")
    expect(periods(restored)).toEqual(['2026-03', '2026-05'])
  } finally {
    restored.close()
  }
  const original = openReader(saved)
  try {
    expect(original.prepare('PRAGMA journal_mode').get()?.journal_mode).toBe('delete')
    expect(periods(original)).toEqual(['2026-03'])
  } finally {
    original.close()
  }
})

it('never replaces an existing or concurrently created target', async () => {
  openWriter(live).close()
  const pending = backupDatabase(live, saved)
  writeFileSync(saved, 'occupied', { flag: 'wx' })
  await expect(pending).rejects.toThrow()
  await expect(backupDatabase(live, saved)).rejects.toThrow(/already exists/)
  expect(readFileSync(saved, 'utf8')).toBe('occupied')
  expect(readdirSync(dir).some(name => name.startsWith('.snapshot-'))).toBe(false)
})

it('rejects stale journals next to the backup or restore target without deleting them', async () => {
  openWriter(live).close()
  await backupDatabase(live, saved)
  await expect(restoreDatabase(saved, live)).rejects.toThrow(/already exists/)
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const path = target + suffix
    writeFileSync(path, 'stale')
    await expect(restoreDatabase(saved, target)).rejects.toThrow(/already exists/)
    expect(readFileSync(path, 'utf8')).toBe('stale')
    rmSync(path)
  }
  writeFileSync(saved + '-wal', 'stale')
  await expect(restoreDatabase(saved, target)).rejects.toThrow(/already exists/)
  expect(readdirSync(dir)).not.toContain('restored.sqlite')
})

it('rejects a missing source or unreadable backup and removes the partial copy', async () => {
  await expect(backupDatabase(live, saved)).rejects.toThrow()
  expect(readdirSync(dir)).toEqual([])
  writeFileSync(saved, 'truncated SQLite file')
  await expect(restoreDatabase(saved, target)).rejects.toThrow()
  expect(readdirSync(dir)).toEqual(['backup.sqlite'])
})

it('preserves replay isolation and refuses a snapshot with a changed migration history', async () => {
  openWriter(live, 'replay').close()
  await backupDatabase(live, saved)
  await restoreDatabase(saved, target)
  expect(() => openWriter(target, 'live')).toThrow('dataset_mismatch')
  openWriter(target, 'replay').close()

  const bad = new DatabaseSync(saved)
  try {
    bad.exec("UPDATE schema_migrations SET digest = 'changed'")
  } finally {
    bad.close()
  }
  await expect(restoreDatabase(saved, join(dir, 'unknown.sqlite'))).rejects.toThrow('migration_history_mismatch')
  expect(readdirSync(dir)).not.toContain('unknown.sqlite')
})

it('detects broken foreign keys even if the SQLite file opens and integrity_check succeeds', async () => {
  openWriter(live).close()
  await backupDatabase(live, saved)
  const bad = new DatabaseSync(saved)
  try {
    bad.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE parent(id INTEGER PRIMARY KEY);
      CREATE TABLE child(id INTEGER REFERENCES parent(id));
      INSERT INTO child VALUES (1);
    `)
    expect(bad.prepare('PRAGMA integrity_check').get()?.integrity_check).toBe('ok')
  } finally {
    bad.close()
  }
  await expect(restoreDatabase(saved, target)).rejects.toThrow(/foreign_key_check/)
  expect(readdirSync(dir).some(name => name.startsWith('.snapshot-') || name === 'restored.sqlite')).toBe(false)
})
