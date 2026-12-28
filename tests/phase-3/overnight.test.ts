import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { overnightAudit, runOnce } from '../../scripts/phase-3/overnight.ts'
import { openWriter } from '../../server/db.ts'
import { recordRelease } from '../../server/data/store.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { fedSample } from '../../server/collection/fed.ts'
import { acquire, planDue, release, windows } from '../../server/collection/residentPlan.ts'
import { backupTick } from '../../server/resident.ts'
import { collectBatch } from '../../server/collection/pipeline.ts'
import { runSlot } from '../../server/collection/schedule.ts'

const plannedAt = new Date('2026-12-29T01:15:00.000Z')
function directory() {
  const root = mkdtempSync(join(tmpdir(), 'audit-deployment-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  return { root, file: join(root, 'resident.sqlite'), result: join(root, 'overnight-20261229-0915.json') }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(plannedAt)
  vi.stubGlobal('fetch', vi.fn(async () => { throw Error('no_network') }))
})
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('提前登录和查看命令均不消耗复查，缺库仍能记录异常并且只写一次', async () => {
  const { root, result } = directory()
  expect(await runOnce(root, new Date(+plannedAt - 1), true)).toMatchObject({ outcome: 'not_due' })
  expect(await runOnce(root, plannedAt, false)).toMatchObject({ outcome: 'no_report' })
  expect(readdirSync(root)).toEqual([])
  const observed = await runOnce(root, plannedAt, true)
  expect(observed).toMatchObject({ outcome: 'attention', issues: expect.arrayContaining(['database_unavailable']) })
  expect(readdirSync(root)).toEqual(['overnight-20261229-0915.json'])
  expect(statSync(result).mode & 0o777).toBe(0o600)
  const original = readFileSync(result)
  expect(await runOnce(root, new Date(+plannedAt + 600_000), true)).toEqual(observed)
  expect(await runOnce(root, new Date(+plannedAt + 86_400_000), false)).toEqual(observed)
  expect(readFileSync(result)).toEqual(original)
  expect(original.toString()).not.toContain(root)
})

it('次日及以后的登录只报告错过，不伪装成按时核验，不覆盖外部文件', async () => {
  const { root, result } = directory()
  expect(await runOnce(root, new Date('2026-12-29T16:00:00Z'), true)).toMatchObject({ outcome: 'missed' })
  const next = directory()
  symlinkSync(result, next.result)
  await expect(runOnce(next.root, plannedAt, true)).rejects.toThrow('unsafe_audit_path')
  const other = directory()
  writeFileSync(other.result, '{}', { mode: 0o600 })
  await expect(runOnce(other.root, plannedAt, true)).rejects.toThrow('unknown_report')
  expect(readFileSync(other.result, 'utf8')).toBe('{}')
})

it('独立于主进程核对四批 11 个时段、两日快照和美联储表 5 两项证据，复查本身不改库', async () => {
  const { root, file } = directory()
  const db = openWriter(file)
  onTestFinished(() => db.close())
  initializeCatalog(db)
  const begin = new Date('2026-12-28T20:00:00+08:00')
  vi.setSystemTime(begin)
  const owner = acquire(db, 'public')
  planDue(db, owner)
  await backupTick(db, file, owner, begin)
  const tasks = windows('public', +begin, +plannedAt)
  expect(tasks).toHaveLength(11)
  for (const { feed, target, dueAt } of tasks) {
    vi.setSystemTime(dueAt)
    planDue(db, owner)
    await collectBatch(db, feed, target, runSlot(new Date(), 'scheduled'), async () => [])
  }
  vi.setSystemTime(plannedAt)
  await backupTick(db, file, owner, plannedAt)
  planDue(db, owner)
  const check = await overnightAudit(file, plannedAt)
  expect(check.issues).toContain('fed_20261223_unconfirmed')
  expect(check.backups.map(b => b.verified)).toEqual([true,true])
  expect(check.collector?.tasks).toHaveLength(11)
  expect(new Set(check.collector?.tasks.map(t => t.dueAt)).size).toBe(4)
  expect(check.collector?.tasks.every(t => t.state === 'pending' && t.startDelaySeconds === 0)).toBe(true)
  const period = '2026-12-23'
  const seen = '2026-12-28T21:55:00.001Z'
  for (const item of fedSample) recordRelease(db, {
    ...item, period, firstSeenAt: seen, knownAt: seen, observations: item.observations.map(o => ({ ...o, period })),
  })
  release(db, owner)
  const state = () => [db.prepare('SELECT * FROM resident_state').get(), db.prepare('SELECT count(*) FROM jobs').get(),
    db.prepare('PRAGMA data_version').get()]
  const before = state()
  const report = await runOnce(root, new Date(+plannedAt + 600_000), true)
  expect(report).toMatchObject({ outcome: 'attention', issues: expect.arrayContaining(['late_audit','stopped']),
    collector: { fed: [{ family: 'US-FED' }, { family: 'US-TGA' }] } })
  expect(report.issues).not.toContain('fed_20261223_unconfirmed')
  expect(JSON.stringify(report)).not.toMatch(/token|job_key|66938\.71/)
  expect(state()).toEqual(before)
})
