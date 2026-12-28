import {
  chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync,
  rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { dailyBackup } from '../../server/collection/residentBackup.ts'
import { openReader, openWriter } from '../../server/db.ts'
import { assertIntegrity, restoreDatabase } from '../../server/recovery.ts'

let work: string
let source: string
let root: string
const date = (day: number) => new Date(Date.UTC(2026, 11, day))
const folder = (day: number) => join(root, date(day).toISOString().slice(0, 10))
const copy = (day: number) => join(folder(day), 'snapshot.sqlite')

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'resident-backup-'))
  source = join(work, 'test database.sqlite')
  root = source + '.backups'
  openWriter(source).close()
})

afterEach(() => { rmSync(work, { recursive: true, force: true }) })

it('按北京时间跨年，重启复用当日备份，只恢复备份时已提交的 WAL 数据', async () => {
  const db = openWriter(source)
  const beforeMidnight = new Date('2026-12-31T15:59:59.999Z')
  try {
    db.exec(`INSERT INTO events VALUES ('US-CPI','2026-10');
      BEGIN IMMEDIATE; INSERT INTO events VALUES ('US-CPI','2026-11')`)
    const pending = dailyBackup(source, beforeMidnight)
    db.exec('COMMIT')
    expect(await pending).toEqual({ day: '2026-12-31', created: true, retained: 1 })
    expect(await dailyBackup(source, beforeMidnight)).toEqual({ day: '2026-12-31', created: false, retained: 1 })
    expect(await dailyBackup(source, new Date('2026-12-31T16:00:00.000Z')))
      .toEqual({ day: '2027-01-01', created: true, retained: 2 })
  } finally { db.close() }
  for (const day of [31, 32]) {
    expect(statSync(copy(day)).mode & 0o777).toBe(0o600)
    expect(statSync(folder(day)).mode & 0o777).toBe(0o700)
    const restored = join(work, day + '.sqlite')
    await restoreDatabase(copy(day), restored)
    const reader = openReader(restored)
    try {
      assertIntegrity(reader)
      expect(reader.prepare('SELECT count(*) n FROM events').get()?.n).toBe(day - 30)
      expect(reader.prepare('PRAGMA journal_mode').get()?.journal_mode).toBe('wal')
    } finally { reader.close() }
  }
})

it('同时创建当天备份时只发布一份完整快照，保留最近七个有备份的日期及其他文件', async () => {
  const both = await Promise.all([dailyBackup(source, date(1)), dailyBackup(source, date(1))])
  expect(both.map(r => r.created).sort()).toEqual([false, true])
  expect(readdirSync(root)).toEqual(['2026-12-01'])
  const manual = join(root, '2026-11-01.sqlite')
  writeFileSync(manual, 'manual')
  for (const day of [4, 9, 12, 15, 23, 27, 29, 30]) {
    const status = await dailyBackup(source, date(day))
    expect(status.retained).toBeLessThanOrEqual(7)
  }
  expect(readFileSync(manual, 'utf8')).toBe('manual')
  expect(readdirSync(root).sort()).toEqual(['2026-11-01.sqlite', '2026-12-09', '2026-12-12',
    '2026-12-15', '2026-12-23', '2026-12-27', '2026-12-29', '2026-12-30'])
})

it('同日已有损坏快照时拒绝覆盖，损坏历史不阻碍新备份但禁止轮换', async () => {
  for (let day = 1; day <= 7; day++) await dailyBackup(source, date(day))
  writeFileSync(copy(7), 'damaged')
  await expect(dailyBackup(source, date(7))).rejects.toThrow('invalid_backup')
  await expect(dailyBackup(source, date(8))).rejects.toThrow('invalid_backup')
  expect(existsSync(copy(1))).toBe(true)
  expect(readFileSync(copy(7), 'utf8')).toBe('damaged')
  await restoreDatabase(copy(8), join(work, 'restored.sqlite'))
})

it('同名目录、备份侧的日志和回拨时钟均不触发覆盖或清理', async () => {
  await dailyBackup(source, date(2))
  await expect(dailyBackup(source, date(1))).rejects.toThrow('unexpected_backup_day')
  expect(existsSync(folder(1))).toBe(false)
  const journal = copy(2) + '-wal'
  writeFileSync(journal, 'stale')
  await expect(dailyBackup(source, date(2))).rejects.toThrow('invalid_backup')
  expect(readFileSync(journal, 'utf8')).toBe('stale')
  rmSync(journal)
  mkdirSync(folder(3), { mode: 0o700 })
  writeFileSync(copy(3), 'manual')
  await expect(dailyBackup(source, date(3))).rejects.toThrow()
  expect(readFileSync(copy(3), 'utf8')).toBe('manual')
})

it('拒绝把其他日期、其他数据库的完整备份当成本库当日备份', async () => {
  await dailyBackup(source, date(1))
  renameSync(folder(1), folder(2))
  await expect(dailyBackup(source, date(2))).rejects.toThrow('invalid_backup')
  const other = join(work, 'other.sqlite')
  openWriter(other).close()
  await dailyBackup(other, date(2))
  renameSync(folder(2), folder(1))
  renameSync(join(other + '.backups', '2026-12-02'), folder(2))
  await expect(dailyBackup(source, date(2))).rejects.toThrow('invalid_backup')
})

it('拒绝回放库、缺失的数据库和源文件符号链接', async () => {
  const replay = join(work, 'replay.sqlite')
  openWriter(replay, 'replay').close()
  await expect(dailyBackup(replay, date(1))).rejects.toThrow('live_database_required')
  expect(existsSync(replay + '.backups')).toBe(false)
  const alias = join(work, 'alias.sqlite')
  await expect(dailyBackup(alias, date(1))).rejects.toThrow()
  symlinkSync(source, alias)
  await expect(dailyBackup(alias, date(1))).rejects.toThrow('invalid_backup_source')
  symlinkSync(join(work, 'missing'), source + '-wal')
  await expect(dailyBackup(source, date(1))).rejects.toThrow('invalid_backup_source')
  expect(existsSync(root)).toBe(false)
})

it('拒绝不私有的目录、重定向的目录、快照及清单链接', async () => {
  const outside = join(work, 'outside')
  mkdirSync(outside, { mode: 0o700 })
  symlinkSync(outside, root)
  await expect(dailyBackup(source, date(1))).rejects.toThrow('unsafe_backup_entry')
  expect(readdirSync(outside)).toEqual([])
  rmSync(root)
  mkdirSync(root)
  chmodSync(root, 0o755)
  await expect(dailyBackup(source, date(1))).rejects.toThrow('unsafe_backup_entry')
  chmodSync(root, 0o700)
  symlinkSync(outside, folder(1))
  await expect(dailyBackup(source, date(1))).rejects.toThrow('unsafe_backup_entry')
  rmSync(folder(1))
  await dailyBackup(source, date(1))
  for (const path of [copy(1), join(folder(1), 'resident-v1.json')]) {
    const parked = join(outside, 'original')
    renameSync(path, parked)
    for (const redirect of [symlinkSync, linkSync]) {
      redirect(parked, path)
      await expect(dailyBackup(source, date(1))).rejects.toThrow('unsafe_backup_entry')
      rmSync(path)
    }
    renameSync(parked, path)
  }
})
