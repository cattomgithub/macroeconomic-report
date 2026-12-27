import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { catalog, initializeCatalog } from '../../server/collection/catalog.ts'
import { chinaSample } from '../../server/collection/china.ts'
import { archiveCalculation, calculate, combine } from '../../server/collection/derived.ts'
import { ecbSample } from '../../server/collection/ecb.ts'
import { treasurySample } from '../../server/collection/treasury.ts'
import { releases } from '../../server/data/fixtures.ts'
import { observationAt, recordForecast, recordRelease, registerDictionary } from '../../server/data/store.ts'
import type { Forecast, Release } from '../../server/data/types.ts'
import { openWriter } from '../../server/db.ts'

const day = '2026-04-10'
const month = '2026-03'
const asOf = '2026-12-31T23:59:59.999Z'
const cpi = releases.find(r => r.family === 'US-CPI')!

function database(...samples: Release[]) {
  const dir = mkdtempSync(join(tmpdir(), 'macro-derived-'))
  const db = openWriter(join(dir, 'replay.sqlite'), 'replay')
  onTestFinished(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  initializeCatalog(db)
  for (const r of samples) recordRelease(db, r)
  return db
}

// Alignment cases only. These values never enter the demo or a live feed.
function synthetic(indicatorId: string, value: number, period: string, valuation?: string): Release {
  const { family, sourceId } = catalog.find(i => i.id === indicatorId)!
  return {
    sourceId, family, period, vintage: 'test', url: 'https://example.invalid/', locator: '合成测试',
    zone: 'UTC', plannedAt: null, releasedAt: valuation ?? null, firstSeenAt: null, knownAt: asOf,
    timeBasis: valuation ? 'valuation' : 'retrieval', observations: [{ indicatorId, value, period, previous: null, before: null }],
  }
}

it('同日名义期限差 50 bp，实际曲线到达后才有 236 bp 通胀补偿，重复归档只保留一组输入版本', () => {
  const db = database(...treasurySample, synthetic('jp.jgb.10y', 2, day))
  const [, , nominal, real] = treasurySample
  expect(calculate(db, 'us.ust.10y_2y', day, nominal.knownAt)).toMatchObject({ value: 50, unit: 'bp' })
  expect(calculate(db, 'us.jp.10y', day, asOf)).toMatchObject({ value: 231, unit: 'bp' })
  const early = calculate(db, 'us.breakeven.10y', day, nominal.knownAt)
  expect(early).toEqual({ value: null, reason: 'missing_input' })
  const result = calculate(db, 'us.breakeven.10y', day, asOf)
  expect(result).toMatchObject({ value: 236, unit: 'bp', knownAt: real.knownAt })
  for (const calc of [early, result, result]) archiveCalculation(db, calc)
  const rows = db.prepare('SELECT inputs, formula, window, value FROM derived_values').all()
  expect(rows).toMatchObject([{ formula: expect.any(String), window: 1, value: 236 }])
  expect(JSON.parse(String(rows[0].inputs)).observationIds).toEqual(
    ['us.ust.10y', 'us.tips.10y'].map(id => observationAt(db, id, day, asOf)!.observation.id))
})

it('货币与物价剪刀差保留百分点符号，日元参考价除以美元参考价', () => {
  const db = database(...chinaSample, ...ecbSample)
  expect(calculate(db, 'cn.m1_m2', month, asOf)).toMatchObject({ value: -3.4, unit: '百分点' })
  expect(calculate(db, 'cn.ppi_cpi', month, asOf)).toMatchObject({ value: -0.5, unit: '百分点' })
  expect(calculate(db, 'fx.usdjpy', day, asOf)).toMatchObject({ value: 159.19221245, unit: 'JPY/USD' })
})

it('错期、错单位和季调不一致均中止，不能从相邻日或错误口径拼接', () => {
  const db = database(...treasurySample)
  const long = observationAt(db, 'us.ust.10y', day, asOf)!
  const short = observationAt(db, 'us.ust.2y', day, asOf)!
  const yesterday = observationAt(db, 'us.ust.2y', '2026-04-09', asOf)!
  const spread = (other: typeof short) => combine('us.ust.10y_2y', day, [long, other])
  expect(spread(yesterday)).toEqual({ value: null, reason: 'period_mismatch' })
  expect(spread({ ...short, indicator: { ...short.indicator, unit: 'bp' } }))
    .toEqual({ value: null, reason: 'unit_mismatch' })
  expect(spread({ ...short, indicator: { ...short.indicator, adjustment: '季调' } }))
    .toEqual({ value: null, reason: 'basis_mismatch' })
})

it('周三余额和日度输入必须同日，零逆回购与缺失区分', () => {
  const wed = '2026-04-08'
  const db = database(synthetic('us.fed.assets', 1000, wed), synthetic('us.tga', 20, wed),
    synthetic('us.onrrp', 8, '2026-04-07'))
  expect(calculate(db, 'us.net_liquidity', wed, asOf)).toEqual({ value: null, reason: 'missing_input' })
  recordRelease(db, synthetic('us.onrrp', 0, wed))
  expect(calculate(db, 'us.net_liquidity', wed, asOf)).toMatchObject({ value: 980, unit: '亿美元' })
})

it('铜金比必须同一估值时刻且分母非零', () => {
  const time = '2026-04-10T15:00:00.000Z'
  const db = database(synthetic('metals.copper', 10_000, day, time), synthetic('metals.gold', 2_500, day, time))
  const copper = observationAt(db, 'metals.copper', day, asOf)!
  const gold = observationAt(db, 'metals.gold', day, asOf)!
  const ratio = (other: typeof gold) => combine('metals.copper_gold', day, [copper, other])
  expect(ratio(gold)).toMatchObject({ value: 4, unit: '金衡盎司/吨' })
  expect(ratio({ ...gold, release: { ...gold.release, releasedAt: '2026-04-10T15:01:00.000Z' } }))
    .toEqual({ value: null, reason: 'valuation_mismatch' })
  expect(ratio({ ...gold, observation: { ...gold.observation, value: 0 } }))
    .toEqual({ value: null, reason: 'zero_denominator' })
})

it('历史窗口含当前观测和并列值，交易日跨周末，月度不能跳月', () => {
  const db = database(...treasurySample, ...chinaSample, synthetic('cn.cpi.yoy', 0, '2026-01'))
  const end = '2026-04-13'
  // 2Y = 3.78, 3.81, 3.78. Two of three are at or below the current yield.
  expect(calculate(db, 'percentile.us.ust.2y', end, asOf, 3))
    .toMatchObject({ value: 66.66666667, unit: '%', window: 3 })
  expect(calculate(db, 'trend.us.ust.10y', end, asOf, 3)).toMatchObject({ value: 0.01, unit: '百分点' })
  expect(calculate(db, 'trend.us.ust.10y', end, asOf, 4)).toEqual({ value: null, reason: 'insufficient_history' })
  expect(calculate(db, 'trend.cn.cpi.yoy', month, asOf, 2)).toEqual({ value: null, reason: 'incomplete_window' })
})

it('预期差仅使用首报前同口径调查。供应商预测、同刻抓取、错口径和后续修订均排除', () => {
  const db = database()
  registerDictionary(db, [{ id: 'test', name: '合成调查', usage: '仅作测试' }], [])
  const forecast: Forecast = {
    family: cpi.family, period: month, indicatorId: 'us.cpi.mom', sourceId: 'test', series: 'survey',
    plannedAt: '2026-04-10T13:00:00.000Z', capturedAt: '2026-04-10T12:00:00.000Z',
    surveyCutoff: '2026-04-10T11:00:00.000Z', kind: 'survey', value: 0.7, details: {},
  }
  recordForecast(db, { ...forecast, kind: 'vendor', surveyCutoff: null, series: 'vendor' })
  recordForecast(db, { ...forecast, indicatorId: 'us.cpi.yoy' })
  recordForecast(db, { ...forecast, capturedAt: cpi.releasedAt!, series: 'late' })
  recordRelease(db, cpi)
  const surprise = (time: string) => calculate(db, 'surprise.us.cpi.mom', month, time)
  expect(surprise(asOf)).toEqual({ value: null, reason: 'no_verified_consensus' })
  recordForecast(db, forecast)
  const revision = '2026-05-10T12:30:00.000Z'
  recordRelease(db, { ...cpi, vintage: 'revision', knownAt: revision, releasedAt: revision,
    observations: [{ ...cpi.observations[0], value: 0.8, before: 0.9 }] })
  expect(surprise(cpi.knownAt)).toMatchObject({ value: 0.2, unit: '百分点',
    inputs: { forecast: { sourceId: 'test', series: 'survey', capturedAt: forecast.capturedAt } } })
  expect(surprise(asOf)).toEqual({ value: null, reason: 'original_release_only' })
  recordForecast(db, { ...forecast, series: 'other' })
  expect(surprise(cpi.knownAt)).toEqual({ value: null, reason: 'multiple_surveys' })
})
