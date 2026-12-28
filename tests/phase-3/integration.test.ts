import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { buildApi } from '../../server/api.ts'
import { demo } from '../../server/collect.ts'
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
  expect((await get('/api/derived/metals.copper_gold?period=2026-04-10' + late)).json().value).toBeNull()
  expect((await get('/api/derived/no.exist?period=2026-04-10')).statusCode).toBe(404)
  expect((await get('/api/derived/trend.us.ust.10y?period=2026-04-13&window=253' + late)).statusCode).toBe(400)
  expect((await get('/api/observations/us.ust.2y?period=2026-02-29')).statusCode).toBe(400)
  expect((await get('/api/derived/us.ust.10y_2y?period=2026-04-05&window=5')).statusCode).toBe(400)
})
