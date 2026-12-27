import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { calculate } from '../../server/collection/derived.ts'
import { collectBatch, recentQuality } from '../../server/collection/pipeline.ts'
import { treasurySample } from '../../server/collection/treasury.ts'
import { observationAt } from '../../server/data/store.ts'
import type { Release } from '../../server/data/types.ts'
import { openWriter } from '../../server/db.ts'
import { getJob } from '../../server/jobs.ts'

const month = '2026-04'
const day = '2026-04-10'
const at = (second: number) => new Date(Date.UTC(2026, 11, 28, 0, 0, second)).toISOString()
let db: DatabaseSync
let dir: string

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(at(60))
  dir = mkdtempSync(join(tmpdir(), 'macro-pipeline-'))
  db = openWriter(join(dir, 'test.sqlite'), 'replay')
  initializeCatalog(db)
})

afterEach(() => {
  vi.useRealTimers()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

// A fresh retrieval of the same official cells, followed by isolated synthetic revisions.
function snapshot(second: number) {
  return structuredClone(treasurySample.filter(r => r.period === day))
    .map(r => ({ ...r, firstSeenAt: at(second), knownAt: at(second) }))
}
const run = (slot: string, rows: Release[]) => collectBatch(db, 'treasury', month, slot, async () => rows)
const fact = (id: string, second: number) => observationAt(db, id, day, at(second))?.observation
const spread = (second: number) => calculate(db, 'us.ust.10y_2y', day, at(second)).value
const inflation = (second: number) => calculate(db, 'us.breakeven.10y', day, at(second)).value

it('同一时段只读取一次，不同时段同值不增版，修订保留旧值、旧截点和计算记录', async () => {
  const read = vi.fn(async () => {
    expect(db.isTransaction).toBe(false)
    return snapshot(1)
  })
  expect(await collectBatch(db, 'treasury', month, 'first', read)).toMatchObject({ status: 'ok', inserted: 2 })
  expect((await collectBatch(db, 'treasury', month, 'first', read)).status).toBe('skipped')
  expect(read).toHaveBeenCalledOnce()
  expect(await run('repeat', snapshot(2))).toMatchObject({ inserted: 0, unchanged: 2 })
  const changed = snapshot(3)
  changed[0].observations[1].value = 4.41
  expect(await run('revision', changed)).toMatchObject({ inserted: 1, unchanged: 1 })
  expect(fact('us.ust.10y', 2)).toMatchObject({ value: 4.31, before: null })
  expect(fact('us.ust.10y', 3)).toMatchObject({ value: 4.41, before: 4.31 })
  expect([spread(0), spread(2), spread(3)]).toEqual([null, 50, 60])
  expect(db.prepare("SELECT value, known_at FROM derived_values WHERE metric='us.breakeven.10y' ORDER BY id").all())
    .toEqual([{ value: 236, known_at: at(1) }, { value: 246, known_at: at(3) }])
  expect(await run('late', snapshot(2))).toMatchObject({ status: 'failed', issues: [{ code: 'conflicting_replay' }] })
  expect(spread(4)).toBe(60)
})

it('名义表撤下 10 年期时，不得把旧值与新 2 年期拼接，补齐后可按原截点回看', async () => {
  await run('full', snapshot(1))
  const partial = snapshot(2)
  partial[0].observations = [{ ...partial[0].observations[0], value: 4 }]
  expect(await run('partial', partial)).toMatchObject({
    status: 'partial', issues: [{ code: 'missing_observation', indicatorId: 'us.ust.10y', period: day }],
  })
  expect(fact('us.ust.2y', 2)?.value).toBe(4)
  expect(fact('us.ust.10y', 2)).toBeUndefined()
  expect(await run('restore', snapshot(3))).toMatchObject({ status: 'ok', inserted: 1, unchanged: 1 })
  expect([spread(1), spread(2), spread(3)]).toEqual([50, null, 50])
  expect([inflation(1), inflation(2), inflation(3)]).toEqual([236, null, 236])
})

it('整条实际曲线缺失只阻断依赖它的计算，恢复到相同值后仍保留缺口', async () => {
  await run('full', snapshot(1))
  const [nominal] = snapshot(2)
  expect(await run('nominal', [nominal])).toMatchObject({
    status: 'partial', inserted: 0, issues: [{ indicatorId: 'us.tips.10y', code: 'missing_observation' }],
  })
  expect(await run('restored', snapshot(3))).toMatchObject({ status: 'ok', inserted: 1 })
  expect(fact('us.tips.10y', 1)?.id).not.toEqual(fact('us.tips.10y', 3)?.id)
  expect([inflation(1), inflation(2), inflation(3)]).toEqual([236, null, 236])
  expect(spread(2)).toBe(50)
})

it('末行校验失败回滚整批，原始异常只留下脱敏分类，永久失败不能重复执行', async () => {
  const invalid = snapshot(1)
  invalid[1].observations[0].value = NaN
  expect(await run('bad', invalid)).toMatchObject({ status: 'failed', issues: [{ code: 'check_manually' }] })
  expect(db.prepare('SELECT id FROM releases').all()).toEqual([])
  expect(db.prepare('SELECT id FROM derived_values').all()).toEqual([])
  const result = await collectBatch(db, 'treasury', month, 'error', async () => { throw new Error('private details') })
  expect(result).toMatchObject({ status: 'failed', issues: [{ code: 'collection_failed' }] })
  expect((await run('error', snapshot(2))).status).toBe('skipped')
  expect(JSON.stringify([result, recentQuality(db)])).not.toContain('private details')
})

it('短暂服务故障可重试，空表待同步，真实零值正常发布并参与运算', async () => {
  expect(await run('empty', [])).toMatchObject({ status: 'pending', issues: [{ code: 'no_data' }] })
  expect(spread(1)).toBeNull()
  await collectBatch(db, 'treasury', month, 'retry', async () => { throw new Error('http_503') })
  const state = () => getJob(db, 'collect:treasury:2026-04:retry')
  expect(state()).toMatchObject({ state: 'retryable', errorCode: 'http_503', attempts: 1 })
  const rows = snapshot(2)
  rows[0].observations[0].value = 0
  expect((await run('retry', rows)).status).toBe('ok')
  expect(state()).toMatchObject({ state: 'succeeded', errorCode: null, attempts: 2 })
  expect(fact('us.ust.2y', 2)?.value).toBe(0)
  expect(spread(2)).toBe(431)
  expect(recentQuality(db)).toHaveLength(3)
})
