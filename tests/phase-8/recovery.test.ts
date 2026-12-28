import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  chmodSync, closeSync, linkSync, mkdtempSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync,
  symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { recover, verifyRecovery } from '../../scripts/phase-8/recovery.ts'
import { dailyBackup } from '../../server/collection/residentBackup.ts'
import { openReader, openWriter } from '../../server/db.ts'
import { claim, complete, enqueue } from '../../server/jobs.ts'
import { claimNextResearch, publishDue, scheduleEditions } from '../../server/monitor/editions.ts'
import { replay } from '../../server/replay.ts'
import { readReport, saveDraft, saveReview } from '../../server/reports.ts'
import { buildEvidence } from '../../server/research/evidence.ts'

let dir: string
let source: string
let target: string
const overnight = 'overnight-20261229-0915.json'
const record = JSON.stringify({ scheduledAt: '2026-12-29T09:15:00+08:00', checkedAt: '2026-12-29T01:15:00.000Z',
  outcome: 'ok', collector: { tasks: ['private_record'] } })
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'private-drill-'))
  source = join(dir, 'resident.sqlite')
  target = join(dir, 'restore')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it('恢复已提交的旧版和在途任务，租约过期后继续同一输入，漏发补一次，全年重放不重复出刊', async () => {
  const from = '2025-04-12T22:00:00.000Z'
  const end = '2026-04-12T22:00:00.000Z'
  const now = Date.parse(end)
  const report = 'daily-2026-04-13'
  const key = 'research:' + report + ':1'
  const writer = openWriter(source, 'replay')
  try {
    replay(writer)
    const due = scheduleEditions(writer, from, end)
    expect(due).toBeGreaterThan(300)
    const old = claimNextResearch(writer, { worker: 'private_worker', leaseMs: 60000, only: key, now })!
    const evidence = buildEvidence(writer, old)
    writer.prepare('INSERT INTO research_packets VALUES(?,?,?)').run(key, now, JSON.stringify(evidence))
    writer.prepare(`INSERT INTO research_calls(job_key,attempt,round,role,model,started_at)
      VALUES(?,1,1,'writer','private_model',?)`).run(key, now)
    writer.exec("BEGIN IMMEDIATE; INSERT INTO jobs VALUES('uncommitted','verify',1,100)")
    const summary = await recover(source, target, 'replay')
    expect(summary).toMatchObject({
      ok: true, dataset: 'replay', attachments: 0,
      archive: { reports: due + 2, publishedReports: 2, publishedVersions: 3, reservations: 0, reviews: 4,
        charts: 4, publishedCharts: 3, allocations: 4, callsWithoutResult: 1, modelCalls: 1,
        publishedCitations: 16 },
      tasks: { pendingResearch: due, running: 1, queued: due, approvedUnpublished: 0 },
    })
    expect(await verifyRecovery(target, 'replay')).toEqual(summary)
    expect(writer.isTransaction).toBe(true)
    writer.exec('ROLLBACK')
    const db = openWriter(join(target, 'restored.sqlite'), 'replay')
    try {
      for (const version of [1, 2]) {
        expect(readReport(db, 'EA-HICP-2026-03', version)).toEqual(readReport(writer, 'EA-HICP-2026-03', version))
      }
      expect(db.prepare("SELECT 1 FROM jobs WHERE key='uncommitted'").get()).toBeUndefined()
      expect(scheduleEditions(db, from, end)).toBe(0)
      const resume = (ms: number) => claimNextResearch(db, { worker: 'restored', leaseMs: 60000, only: key, now: now + ms })
      expect(resume(59_999)).toBeNull()
      const resumed = resume(60_000)!
      expect(resumed.lease.attempt).toBe(2)
      expect(() => complete(db, old.lease, now + 60_001)).toThrow('lease_lost')
      expect(db.prepare('SELECT count(*) AS n FROM research_calls WHERE job_key=?').get(key)?.n).toBe(1)
      const cite = evidence.facts[0].id
      const draftId = saveDraft(db, resumed.lease, { report: resumed.report, cutoff: end,
        createdAt: new Date(now + 61_000).toISOString(), title: '试验', changes: '首版', author: '模拟',
        parts: [{ kind: 'summary', content: '摘要', observations: [cite] },
          { kind: 'body', content: '全文', observations: [cite] }] })
      const review = enqueue(db, { key: 'review:' + key, kind: 'review', now: now + 62_000 })
      saveReview(db, claim(db, review.key, { worker: 'reviewer', now: now + 62_000, leaseMs: 60_000 })!, {
        draftId, verdict: 'approved', findings: '模拟', reviewer: '独立', reviewedAt: new Date(now + 63_000).toISOString(),
      })
      const second = await recover(join(target, 'restored.sqlite'), join(dir, 'ready'), 'replay')
      expect(second.tasks.approvedUnpublished).toBe(1)
      const restored = openWriter(join(dir, 'ready', 'restored.sqlite'), 'replay')
      try {
        const later = new Date(now + 3600_000 * 12).toISOString()
        expect(publishDue(restored, later)).toBe(1)
        expect(publishDue(restored, later)).toBe(0)
        expect(readReport(restored, report)).toMatchObject({ version: 1, publishedAt: later })
        expect(scheduleEditions(restored, from, end)).toBe(0)
      } finally { restored.close() }
    } finally { db.close() }
    expect(readReport(writer, report)).toBeNull()
  } finally { writer.close() }
})

it('采集库只带四项约定文件中的现存结果，拒绝多余或损坏的恢复附件', async () => {
  const db = openWriter(source)
  db.exec("INSERT INTO resident_tasks VALUES ('future','treasury','2026-03',1,NULL)")
  db.close()
  const check = 'release-us-cpi-202612.json'
  writeFileSync(join(dir, overnight), record, { mode: 0o600 })
  writeFileSync(join(dir, check), JSON.stringify({ family: 'US-CPI', period: '2026-12', status: 'notice_only',
    scheduledAt: '2027-01-13T21:40:00+08:00', checkedAt: '2027-01-13T13:40:00.000Z' }), { mode: 0o600 })
  writeFileSync(join(dir, 'private-token.json'), 'private_secret', { mode: 0o600 })
  expect(await recover(source, target, 'live')).toMatchObject({ attachments: 2, tasks: { unclaimedWindows: 1 } })
  for (const name of ['files', 'restored-files']) {
    const folder = join(target, name)
    expect(statSync(folder).mode & 0o777).toBe(0o700)
    expect(readdirSync(folder).sort()).toEqual([overnight, check])
    expect(readFileSync(join(folder, overnight), 'utf8')).toBe(record)
  }
  for (const name of ['snapshot.sqlite', 'restored.sqlite', 'recovery.json', 'files/' + overnight, 'restored-files/' + check]) {
    expect(statSync(join(target, name)).mode & 0o777).toBe(0o600)
  }
  expect(readFileSync(join(target, 'recovery.json'), 'utf8')).not.toMatch(/private|\.sqlite|Users/)
  expect((await verifyRecovery(target, 'live')).attachments).toBe(2)
  writeFileSync(join(target, 'restored-files', overnight), record.replace('ok', 'missed'))
  await expect(verifyRecovery(target, 'live')).rejects.toThrow('attachment_mismatch')
  writeFileSync(join(target, 'files', overnight), record.replace('ok', 'missed'))
  await expect(verifyRecovery(target, 'live')).rejects.toThrow('receipt_mismatch')
})

it('原库缺失时从每日清单恢复，拒绝损坏、日期错误及将今日结果回填到旧快照', async () => {
  openWriter(source).close()
  const now = new Date('2026-12-28T16:00:00.000Z')
  const day = '2026-12-29'
  await dailyBackup(source, now)
  renameSync(source, join(dir, 'previous.sqlite'))
  writeFileSync(join(dir, overnight), record, { mode: 0o600 })
  const result = await recover(source, target, 'live', day)
  expect(result).toMatchObject({ ok: true, daily: day, attachments: 0, dataset: 'live' })
  expect(await verifyRecovery(target, 'live')).toEqual(result)
  const next = join(dir, 'unavailable')
  await expect(recover(source, next, 'live', '../2026-12-29')).rejects.toThrow('invalid_backup_day')
  await expect(recover(source, next, 'replay', day)).rejects.toThrow('live_database_required')
  writeFileSync(join(source + '.backups', day, 'resident-v1.json'), '{}')
  await expect(recover(source, next, 'live', day)).rejects.toThrow('invalid_backup')
  expect(readdirSync(dir)).not.toContain('unavailable')
})

it('同数行的内容被替换、额外结构或无回执时不能通过复核', async () => {
  const db = openWriter(source)
  db.exec("INSERT INTO events VALUES('example','2026-02')")
  db.close()
  await recover(source, target, 'live')
  const restored = join(target, 'restored.sqlite')
  const change = (sql: string) => {
    const db = new DatabaseSync(restored)
    try { db.exec(sql) } finally { db.close() }
  }
  change("UPDATE events SET family='another'")
  await expect(verifyRecovery(target, 'live')).rejects.toThrow('missing_or_changed_row')
  change("UPDATE events SET family='example'; CREATE INDEX extra ON events(period)")
  await expect(verifyRecovery(target, 'live')).rejects.toThrow('schema_changed')
  rmSync(join(target, 'recovery.json'))
  await expect(verifyRecovery(target, 'live')).rejects.toThrow('missing_receipt')
  await expect(recover(source, target, 'live')).rejects.toThrow()
})

it('拒绝源、附件或副本链接、越权访问、数据集错误和同名占用，不抢占轮换位置', async () => {
  openWriter(source).close()
  await expect(recover(source, target, 'replay')).rejects.toThrow('dataset_mismatch')
  await expect(recover(source, source + '.backups', 'live')).rejects.toThrow('invalid_destination')
  chmodSync(source, 0o644)
  await expect(recover(source, target, 'live')).rejects.toThrow('unsafe_database')
  chmodSync(source, 0o600)
  symlinkSync(source, join(dir, 'alias'))
  await expect(recover(join(dir, 'alias'), target, 'live')).rejects.toThrow('unsafe_database')
  await recover(source, target, 'live')
  linkSync(join(target, 'restored.sqlite'), join(dir, 'copy'))
  await expect(verifyRecovery(target, 'live')).rejects.toThrow('unsafe_database')
  symlinkSync(source, join(dir, overnight))
  const refused = join(dir, 'unsafe')
  await expect(recover(source, refused, 'live')).rejects.toThrow('unsafe_audit_path')
  expect(readdirSync(refused)).not.toContain('recovery.json')
})

it('旧的 009 库原样恢复，缺少的运行表返回 null，不暗中迁移', async () => {
  closeSync(openSync(source, 'wx', 0o600))
  const db = new DatabaseSync(source)
  try {
    const migrations = new URL('../../server/migrations/', import.meta.url)
    db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE schema_migrations(
      name TEXT PRIMARY KEY, digest TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP) STRICT`)
    for (const name of readdirSync(migrations).filter(s => s.endsWith('.sql')).sort().slice(0, 9)) {
      const sql = readFileSync(new URL(name, migrations), 'utf8')
      db.exec(sql)
      db.prepare('INSERT INTO schema_migrations(name,digest) VALUES(?,?)').run(name, createHash('sha256').update(sql).digest('hex'))
    }
    db.exec("INSERT INTO project VALUES(1,'live')")
  } finally { db.close() }
  expect(await recover(source, target, 'live')).toMatchObject({
    ok: true, tables: 26, migrations: 9, tasks: { unclaimedWindows: null, pendingResearch: null },
    archive: { reservations: null, modelCalls: null },
  })
  expect(() => openReader(join(target, 'restored.sqlite'))).toThrow('migration_required')
})

it('CLI 只输出汇总或固定错误，不泄露路径、任务和私有文本', () => {
  const db = openWriter(source)
  db.exec("INSERT INTO jobs VALUES('private_key','collect',3,10)")
  db.close()
  const run = (...args: string[]) => {
    const cli = spawnSync(process.execPath, ['scripts/phase-8/recovery.ts', ...args], { encoding: 'utf8', timeout: 10_000 })
    expect(cli.stdout + cli.stderr).not.toMatch(/private|resident\.sqlite|Error:|\.ts:|Users/)
    return { status: cli.status, ...JSON.parse(cli.stdout || cli.stderr) }
  }
  expect(run('capture', source, target, 'live')).toMatchObject({ ok: true, status: 0, tasks: { queued: 1 } })
  expect(run('verify', target, 'live')).toMatchObject({ ok: true, status: 0 })
  expect(run('capture', source, target, 'live')).toMatchObject({ ok: false, status: 1 })
  expect(run('verify', target, 'replay')).toMatchObject({ ok: false, status: 1 })
  expect(run('capture', source, target)).toMatchObject({ ok: false, status: 1, error: 'invalid_command' })
})
