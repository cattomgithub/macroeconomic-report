import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, onTestFinished } from 'vitest'
import { verifyMigration } from '../../scripts/phase-3/verify-migration.ts'
import { openWriter } from '../../server/db.ts'
import { backupDatabase, restoreDatabase } from '../../server/recovery.ts'

async function files(version: 9 | 10 = 9) {
  const dir = mkdtempSync(join(tmpdir(), 'verify-migration-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const live = join(dir, 'live.sqlite')
  const source = join(dir, "private 'backup'.sqlite")
  const target = join(dir, 'restored.sqlite')
  const db = new DatabaseSync(live)
  try {
    // Build exactly the historical schema, including its original migrations.
    const root = new URL('../../server/migrations/', import.meta.url)
    db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE schema_migrations (
      name TEXT PRIMARY KEY, digest TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP) STRICT`)
    for (const name of readdirSync(root).filter(s => s.endsWith('.sql')).sort().slice(0, version)) {
      const sql = readFileSync(new URL(name, root), 'utf8')
      db.exec(sql)
      db.prepare('INSERT INTO schema_migrations(name,digest) VALUES(?,?)').run(name, createHash('sha256').update(sql).digest('hex'))
    }
    db.exec("INSERT INTO project VALUES(1,'live')")
    if (version === 10) db.exec("INSERT INTO resident_pauses VALUES ('test',10)")
    db.exec(`INSERT INTO events VALUES ('private_series','2026-02');
      INSERT INTO jobs VALUES ('private_job','collect',3,10);
      INSERT INTO job_attempts VALUES ('private_job',1,'worker','private_token',10,200,50,'succeeded',NULL);
      INSERT INTO collection_runs VALUES ('private_job',1,'treasury','2026-02','2026-03-01T00:00:00.000Z','ok',1,0);
      INSERT INTO commercial_receipts VALUES (1,'wind','private_request','2026-02-01','ok',1,hex(zeroblob(32)));
      INSERT INTO commercial_checks VALUES (1,'daily','private_symbol','daily',1,NULL,NULL,NULL,NULL,NULL,NULL);
      INSERT INTO commercial_check_days VALUES (1,'daily','2026-02-01','missing_local',NULL,NULL);
      INSERT INTO derived_values VALUES (1,'test','2026-01','formula',1,'unit',1.0000000000000002,'[]','2026-02-01')`)
    await backupDatabase(live, source)
  } finally { db.close() }
  await restoreDatabase(source, target)
  return { live, source, target }
}

function change(target: string, sql: string) {
  const db = new DatabaseSync(target)
  try { db.exec(sql) } finally { db.close() }
}

it('完整对照 009 备份和恢复库，升级仅增加迁移与新表', async () => {
  const { source, target } = await files()
  const original = readFileSync(source)
  const restored = readFileSync(target)
  const same = verifyMigration(source, target)
  expect(same).toMatchObject({ ok: true, sourceMigrations: 9, targetMigrations: 9, addedTables: [] })
  expect(same.tables).toHaveLength(26)
  for (const name of ['job_attempts', 'collection_runs', 'commercial_check_days', 'derived_values']) {
    expect(same.tables).toContainEqual({ name, source: 1, target: 1 })
  }
  expect(readFileSync(source).equals(original)).toBe(true)
  expect(readFileSync(target).equals(restored)).toBe(true)
  openWriter(target).close()
  const migrated = verifyMigration(source, target)
  expect(migrated).toMatchObject({ sourceMigrations: 9, targetMigrations: 16 })
  expect(migrated.addedTables).toEqual(expect.arrayContaining(['resident_pauses', 'resident_state', 'resident_tasks',
    'calendar_versions', 'research_queue', 'event_flashes']))
  expect(migrated.tables).toContainEqual({ name: 'schema_migrations', source: 9, target: 16 })
})

it('只允许显式追加，运行库正在写入时只比较已提交行', async () => {
  const { source, target } = await files()
  const writer = openWriter(target)
  try {
    writer.exec(`INSERT INTO events VALUES ('new_series','2026-03');
      BEGIN IMMEDIATE; UPDATE jobs SET created_at=99`)
    expect(() => verifyMigration(source, target)).toThrow('unexpected_rows')
    expect(verifyMigration(source, target, true).tables).toContainEqual({ name: 'events', source: 1, target: 2 })
    writer.exec('COMMIT')
    expect(() => verifyMigration(source, target, true)).toThrow('missing_or_changed_row')
  } finally { writer.close() }
})

it.each([
  'DELETE FROM events',
  "UPDATE job_attempts SET token = 'changed'",
  "UPDATE schema_migrations SET applied_at='changed' WHERE name GLOB '001-*'",
  'UPDATE derived_values SET value = 1.0',
  'DELETE FROM collection_runs',
])('即使总数增加也拒绝删除或改写已有数据 %s', async sql => {
  const { source, target } = await files()
  change(target, sql + "; INSERT INTO events VALUES('other','2026-02')")
  expect(() => verifyMigration(source, target, true)).toThrow('missing_or_changed_row')
})

it('010 恢复库只在追加模式下忽略运行状态，仍须保留业务表、旧迁移及不可变约束', async () => {
  const { source, target } = await files(10)
  expect(verifyMigration(source, target).tables).toHaveLength(29)
  change(target, 'DELETE FROM resident_pauses')
  expect(() => verifyMigration(source, target)).toThrow('missing_or_changed_row')
  const result = verifyMigration(source, target, true)
  expect(result.skippedTables).toEqual(['resident_pauses', 'resident_state', 'resident_tasks'])
  expect(result.tables).toHaveLength(26)
  change(target, 'DROP TRIGGER commercial_check_days_no_delete')
  expect(() => verifyMigration(source, target, true)).toThrow('schema_changed')
  change(target, "UPDATE schema_migrations SET digest='changed'")
  expect(() => verifyMigration(source, target, true)).toThrow('migration_history_mismatch')
})

it('拒绝相同文件、活动源库、回放库、残留日志和外键错误', async () => {
  const { live, source, target } = await files()
  expect(() => verifyMigration(source, source)).toThrow('distinct_files_required')
  expect(() => verifyMigration(live, target)).toThrow('standalone_backup_required')
  change(target, "UPDATE project SET dataset='replay'")
  expect(() => verifyMigration(source, target)).toThrow('live_database_required')
  change(target, "UPDATE project SET dataset='live'; PRAGMA foreign_keys=OFF; DELETE FROM jobs")
  expect(() => verifyMigration(source, target, true)).toThrow('foreign_key_check')
  writeFileSync(source + '-wal', 'stale')
  expect(() => verifyMigration(source, target)).toThrow('standalone_backup_required')
})

it('CLI 成功和错误均不显示私有路径、任务、凭据或其他业务值', async () => {
  const { source, target } = await files()
  const run = (...args: string[]) => {
    const cli = spawnSync(process.execPath, ['scripts/phase-3/verify-migration.ts', ...args],
      { encoding: 'utf8', timeout: 10_000 })
    expect(cli.stdout + cli.stderr).not.toMatch(/private|verify-migration-|restored\.sqlite|Error:|\.ts:/)
    return { status: cli.status, result: JSON.parse(cli.stdout || cli.stderr) }
  }
  expect(run(source, target)).toMatchObject({ status: 0, result: { ok: true, allowAppend: false } })
  change(target, "INSERT INTO events VALUES ('private_append','2026-03')")
  expect(run(source, target)).toEqual({ status: 1, result: { ok: false, error: 'unexpected_rows', table: 'events' } })
  expect(run(source, target, '--allow-append')).toMatchObject({ status: 0, result: { ok: true, allowAppend: true } })
  expect(run(source, target, '--incorrect').status).toBe(1)
  expect(run(source, target + '-missing').status).toBe(1)
})

it('开发机保留的 009 库允许只读历史查阅，常驻接口说明需迁移，不自动升级', async () => {
  const { target } = await files()
  const { buildApi } = await import('../../server/api.ts')
  const { openReader } = await import('../../server/db.ts')
  const app = buildApi(target)
  try {
    const quality = await app.inject('/api/quality')
    expect(quality.statusCode).toBe(200)
    expect(quality.json().rows).toHaveLength(1)
    expect((await app.inject('/api/calendar')).statusCode).toBe(503)
    const status = await app.inject('/api/collector')
    expect(status.json()).toEqual({ dataset: 'live', state: 'unavailable', healthy: false, alerts: ['migration_required'] })
  } finally { await app.close() }
  expect(() => openReader(target)).toThrow('migration_required')
})

it('010 原库只读仍可查看常驻状态，升级后新旧任务读同一版，29 张表原有数据保持不变', async () => {
  const { source, target } = await files(10)
  const { buildApi } = await import('../../server/api.ts')
  const app = buildApi(target)
  try {
    expect((await app.inject('/api/collector')).json().state).toBe('not_started')
    expect((await app.inject('/api/monitor')).statusCode).toBe(503)
  } finally { await app.close() }
  openWriter(target).close()
  const diff = verifyMigration(source, target)
  expect(diff.tables).toHaveLength(29)
  expect(diff).toMatchObject({ ok: true, targetMigrations: 16, sourceMigrations: 10 })
  const current = buildApi(target)
  try {
    expect((await current.inject('/api/calendar')).json().calendar).toEqual([])
    expect((await current.inject('/api/collector')).json().state).toBe('not_started')
  } finally { await current.close() }
})
