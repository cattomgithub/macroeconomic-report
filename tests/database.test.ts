import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, onTestFinished } from 'vitest'
import { inspect } from '../server/cli.ts'
import { openWriter, openReader } from '../server/db.ts'
import { replay } from '../server/replay.ts'
import { readReport } from '../server/reports.ts'
import { backupDatabase, restoreDatabase } from '../server/recovery.ts'

function files() {
  const dir = mkdtempSync(join(tmpdir(), 'macro-migrate-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return { file: join(dir, 'replay.sqlite'), backup: join(dir, 'backup.sqlite'), restored: join(dir, 'restore.sqlite') }
}

it('两次重放和隔离恢复保留全部报告版次、引用和任务，恢复库可再次重放', async () => {
  const { file, backup, restored } = files()
  const db = openWriter(file, 'replay')
  const snapshot = (connection: DatabaseSync) => ({
    ...inspect(connection),
    first: readReport(connection, 'EA-HICP-2026-03', 1),
    currentReport: readReport(connection, 'EA-HICP-2026-03'),
    cpi: readReport(connection, 'US-CPI-2026-03'),
  })
  try {
    replay(db)
    const first = snapshot(db)
    expect(first.counts).toMatchObject({ events: 7, releases: 8, observations: 16, forecasts: 3, reports: 2,
      drafts: 4, reviews: 4, citations: 20, publications: 3, jobs: 9, job_attempts: 8 })
    replay(db)
    expect(snapshot(db)).toEqual(first)
    await backupDatabase(file, backup)
    await restoreDatabase(backup, restored)
    const copy = openWriter(restored, 'replay')
    try {
      expect(snapshot(copy)).toEqual(first)
      replay(copy)
      expect(snapshot(copy)).toEqual(first)
    } finally {
      copy.close()
    }
  } finally {
    db.close()
  }
})

it('正式库和回放库双向隔离，拒绝将其他 SQLite 文件当成本项目迁移', () => {
  const { file, backup } = files()
  const live = openWriter(file)
  try {
    expect(() => replay(live)).toThrow('replay_database_required')
    expect(() => openWriter(file, 'replay')).toThrow('dataset_mismatch')
    expect(inspect(live).counts.events).toBe(0)
  } finally {
    live.close()
  }
  const other = new DatabaseSync(backup)
  try {
    other.exec('CREATE TABLE unrelated(id INTEGER)')
    expect(() => openWriter(backup)).toThrow()
    expect(other.prepare('SELECT name FROM sqlite_schema').all()).toEqual([{ name: 'unrelated' }])
    expect(other.prepare('PRAGMA journal_mode').get()?.journal_mode).toBe('delete')
  } finally {
    other.close()
  }
})

it('隔离模拟旧库备份、升级中断，部分 DDL 回滚，消除冲突后可补迁且只迁一次', async () => {
  const { file, backup, restored } = files()
  const old = new DatabaseSync(file)
  const initial = readFileSync(new URL('../server/migrations/001-data.sql', import.meta.url), 'utf8')
  old.exec(initial)
  // The conflicting table causes 003 to fail after 002 has executed.
  old.exec(`CREATE TABLE schema_migrations (
      name TEXT PRIMARY KEY, digest TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) STRICT;
    INSERT INTO project VALUES(1, 'replay');
    CREATE TABLE reports (dummy TEXT);`)
  old.prepare("INSERT INTO schema_migrations (name, digest) VALUES ('001-data.sql', ?)")
    .run(createHash('sha256').update(initial).digest('hex'))
  old.close()
  expect(() => openReader(file)).toThrow('migration_required')
  await backupDatabase(file, backup)
  await restoreDatabase(backup, restored)
  expect(() => openReader(restored)).toThrow('migration_required')
  expect(() => openWriter(file, 'replay')).toThrow(/reports already exists/)
  const check = new DatabaseSync(file)
  try {
    expect(check.prepare("SELECT name FROM sqlite_schema WHERE name = 'jobs'").get()).toBeUndefined()
    expect(check.prepare('SELECT count(*) AS n FROM schema_migrations').get()?.n).toBe(1)
    check.exec('DROP TABLE reports')
  } finally {
    check.close()
  }
  for (let i = 0; i < 2; i++) {
    const db = openWriter(file, 'replay')
    try {
      expect(inspect(db).counts.schema_migrations).toBe(10)
      replay(db)
      expect(inspect(db).counts.publications).toBe(3)
    } finally {
      db.close()
    }
  }
})

it('阅读连接禁止写入，已审阅的原稿和证据不能被替换或追加', () => {
  const { file } = files()
  const db = openWriter(file, 'replay')
  const reader = openReader(file)
  try {
    replay(db)
    expect(() => reader.exec("INSERT INTO events VALUES ('x','2026-01')")).toThrow(/readonly/)
    for (const command of [
      'UPDATE observations SET value = 0', 'DELETE FROM publications', 'UPDATE reviews SET verdict = \'approved\'',
      "UPDATE parts SET content = 'changed'", "INSERT OR REPLACE INTO sources VALUES ('bls','x','x')",
    ]) expect(() => db.exec(command)).toThrow(/immutable_/)
    expect(() => db.exec("INSERT INTO parts VALUES (1,99,'body','late addition')")).toThrow('reviewed_draft')
    expect(() => db.exec('INSERT INTO citations VALUES (1,0,4)')).toThrow('reviewed_draft')
  } finally {
    reader.close()
    db.close()
  }
})
