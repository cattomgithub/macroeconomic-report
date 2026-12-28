import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { buildApi } from '../../server/api.ts'
import { demo } from '../../server/collect.ts'
import { catalog } from '../../server/collection/catalog.ts'
import { registerDictionary, recordRelease } from '../../server/data/store.ts'
import { openWriter } from '../../server/db.ts'
import { backupDatabase, restoreDatabase } from '../../server/recovery.ts'
import { collectBatch } from '../../server/collection/pipeline.ts'

async function sample() {
  const dir = mkdtempSync(join(tmpdir(), 'macro-integrated-'))
  const file = join(dir, 'demo.sqlite')
  const db = openWriter(file, 'replay')
  const app = buildApi(file)
  onTestFinished(async () => {
    await app.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const baseline = await demo(db)
  return { db, file, dir, baseline, get: (url: string) => app.inject({ url }) }
}

it('重放、在线备份、隔离恢复保留派生版本与异常记录，回填不改写原报告', async () => {
  const { db, dir, file, baseline, get } = await sample()
  expect(baseline.counts).toMatchObject({ collection_runs: 51, derived_values: 25, quality_issues: 0 })
  expect(await demo(db)).toEqual(baseline)
  const one = await get('/api/reports/EA-HICP-2026-03?version=1&asOf=2026-12-31T00:00:00Z')
  expect(one.json().report.parts[0].evidence[0].value).toBe(2.5)
  await collectBatch(db, 'cpi', '2026-11', 'empty', async () => [])
  const quality = (await get('/api/quality')).json()
  expect(quality.rows.some((r: { code: string }) => r.code === 'no_data')).toBe(true)
  const backup = join(dir, 'backup.sqlite')
  const copy = join(dir, 'copy.sqlite')
  await backupDatabase(file, backup)
  await restoreDatabase(backup, copy)
  const restored = buildApi(copy)
  try {
    expect((await restored.inject({ url: '/api/quality' })).json()).toEqual(quality)
    const endpoint = '/api/derived/us.net_liquidity?period=2026-04-08&asOf=2026-12-31T00:00:00Z'
    const before = (await get(endpoint)).json()
    const after = (await restored.inject({ url: endpoint })).json()
    expect(after).toEqual(before)
    expect(after).toMatchObject({ dataset: 'replay', value: 59966.15, unit: '亿美元' })
    expect(after.inputs.observationIds).toHaveLength(3)
  } finally { await restored.close() }
})

it('矩阵可查，计算遵循截点及频率，缺输入返回原因且保留 GDP 的真零', async () => {
  const { get } = await sample()
  const coverage = (await get('/api/coverage')).json()
  expect(coverage.matrix).toHaveLength(24)
  expect(coverage.totals.connected).toBe(111)
  const late = '&asOf=2026-12-31T00:00:00Z'
  const path = '/api/derived/us.ust.10y_2y?period=2026-04-10'
  expect((await get(path + '&asOf=2026-04-11T00:00:00Z')).json()).toMatchObject({ value: null, reason: 'missing_input' })
  expect((await get(path + late)).json()).toMatchObject({ value: 50, unit: 'bp' })
  expect((await get('/api/observations/ea.gdp.qoq?period=2026-Q1' + late)).json().observation.value).toBe(0)
  expect((await get('/api/derived/percentile.us.ust.2y?period=2026-04-13&window=3' + late)).json().value)
    .toBeCloseTo(66.66666667)
  expect((await get('/api/derived/surprise.us.cpi.yoy?period=2026-03' + late)).json())
    .toMatchObject({ value: null, reason: 'no_verified_consensus' })
  expect((await get('/api/derived/metals.copper_gold?period=2026-04-10' + late)).statusCode).toBe(404)
  expect((await get('/api/derived/no.exist?period=2026-04-10')).statusCode).toBe(404)
  expect((await get('/api/derived/trend.us.ust.10y?period=2026-04-13&window=253' + late)).statusCode).toBe(400)
  expect((await get('/api/observations/us.ust.2y?period=2026-02-29')).statusCode).toBe(400)
  expect((await get('/api/derived/us.ust.10y_2y?period=2026-04-05&window=5')).statusCode).toBe(400)
})

it('旧库字典和历史观测可保留，当前目录、行情和单项接口不再返回已移除的指标', async () => {
  const { db, get } = await sample()
  const id = 'metals.gold'
  const period = '2026-04-10'
  const knownAt = '2026-04-10T15:00:00.000Z'
  const sourceId = 'metals'
  const family = 'GOLD'
  const exists = () => db.prepare('SELECT id FROM indicators WHERE id=?').get(id)
  expect(exists()).toBeUndefined()
  registerDictionary(db, [{ id: sourceId, name: '旧版来源', usage: '仅回放' }], [{
    ...catalog.find(i => i.id === 'us.ust.2y')!, id, family, sourceId, name: '黄金', unit: '美元/金衡盎司',
    change: '价格', basis: '同日同一估值时点', economy: '全球',
  }])
  recordRelease(db, {
    family, period, sourceId, vintage: 'daily', locator: '旧版回放', url: 'https://example.invalid/',
    zone: 'UTC', timeBasis: 'valuation', knownAt, releasedAt: knownAt, firstSeenAt: null, plannedAt: null,
    observations: [{ indicatorId: id, period, value: 123, previous: null, before: null }],
  })
  for (const path of ['indicators', 'coverage', 'reader/data', 'market?period=' + period]) {
    const response = await get('/api/' + path)
    expect(response.statusCode).toBe(200)
    expect(response.body).not.toContain(id)
    expect(response.body).toContain('us.ust.2y')
  }
  for (const path of ['reader/series/' + id, 'observations/' + id + '?period=' + period,
    'derived/trend.' + id + '?period=' + period]) {
    expect((await get('/api/' + path)).statusCode).toBe(404)
  }
  expect(exists()).toMatchObject({ id })
  expect(db.prepare('SELECT value FROM observations WHERE indicator_id=?').get(id)).toMatchObject({ value: 123 })
})
