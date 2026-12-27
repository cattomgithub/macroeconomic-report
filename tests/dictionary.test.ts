import { expect, test } from 'vitest'
import { indicators, sources } from '../server/data/dictionary.ts'
import { forecasts, releases } from '../server/data/fixtures.ts'

const observations = releases.flatMap(r => r.observations)
const values = (id: string) => observations.filter(o => o.indicatorId === id)

test('六类原稿的 16 个观测都能定位到唯一的指标口径和来源', () => {
  expect(new Set(releases.map(r => r.family)).size).toBe(6)
  expect(new Set(releases.map(r => r.url)).size).toBe(8)
  expect(observations).toHaveLength(16)
  expect(indicators).toHaveLength(11)
  expect(new Set(observations.map(o => o.indicatorId))).toEqual(new Set(indicators.map(i => i.id)))
  expect(new Set(sources.map(s => s.id)).size).toBe(sources.length)
  for (const r of releases) {
    expect(sources.some(s => s.id === r.sourceId)).toBe(true)
    expect(r.locator).toBeTruthy()
    for (const o of r.observations) {
      expect(indicators.filter(i => i.family === r.family && i.id === o.indicatorId && i.sourceId === r.sourceId))
        .toHaveLength(1)
    }
  }
})

test('纽约解禁、北京页面时间和欧日计划时刻分别处理，不填造首次发现时间', () => {
  expect(releases.every(r => r.firstSeenAt === null)).toBe(true)
  const first = (family: string) => releases.find(r => r.family === family)
  expect(first('US-CPI')).toMatchObject({ timeBasis: 'embargo', releasedAt: '2026-04-10T12:30:00.000Z',
    plannedAt: null, observations: [{ value: 0.9 }, { value: 3.3 }, { value: 0.2 }, { value: 2.6 }] })
  expect(first('CN-PMI')).toMatchObject({ timeBasis: 'page', releasedAt: '2026-03-31T01:30:00.000Z', plannedAt: null })
  expect(first('EA-HICP')).toMatchObject({ plannedAt: '2026-03-31T09:00:00.000Z', releasedAt: null })
  expect(first('JP-GDP')).toMatchObject({ plannedAt: '2026-05-18T23:50:00.000Z', releasedAt: null })
  for (const r of releases) expect(r.knownAt).toBe(r.releasedAt ?? r.plannedAt)
})

test('前期数与同一期修订前值分开保存，折年率单列', () => {
  expect(values('us.payrolls.change')).toMatchObject([
    { period: '2026-03', value: 178000, previous: -133000, before: null },
    { period: '2026-01', value: 160000, previous: null, before: 126000 },
    { period: '2026-02', value: -133000, previous: null, before: -92000 },
  ])
  expect(values('ea.hicp.yoy')).toMatchObject([
    { value: 2.5, previous: 1.9, before: null }, { value: 2.6, previous: 1.9, before: 2.5 },
  ])
  expect(values('jp.gdp.qoq').map(o => o.value)).toEqual([0.5, 0.5])
  expect(values('jp.gdp.annualized')).toMatchObject([{ value: 2.1 }, { value: 1.8, before: 2.1 }])
  expect(indicators.filter(i => i.annualized).map(i => i.id)).toEqual(['jp.gdp.annualized'])
})

test('社融季度累计与月末余额分别归期，缺少的前值保持为空', () => {
  expect(values('cn.afre.ytd')).toMatchObject([{ period: '2026-Q1', value: 14.83, previous: null }])
  expect(values('cn.afre.stock')).toMatchObject([{ period: '2026-03', value: 456.46, previous: null }])
})

test('12 月 PMI 保留逐来源时间和分歧，三条供应商预测均不构成独立调查共识', () => {
  expect(forecasts).toMatchObject([
    { sourceId: 'wind', series: 'M0331594', value: 49.45, capturedAt: '2026-12-27T17:51:20.160Z',
      details: { institutions: 4, min: 49, max: 49.7, calendarCapturedAt: '2026-12-27T17:51:14.903Z' } },
    { sourceId: 'futunn', series: '534', value: 49.5, capturedAt: '2026-12-27T17:51:18.306Z' },
    { sourceId: 'futunn', series: '1003000042', value: 49.3, capturedAt: '2026-12-27T17:51:18.702Z' },
  ])
  for (const f of forecasts) {
    expect(f).toMatchObject({ indicatorId: 'cn.pmi.manufacturing', period: '2026-12', kind: 'vendor', surveyCutoff: null })
    expect(f.capturedAt < f.plannedAt).toBe(true)
    expect(sources.some(s => s.id === f.sourceId)).toBe(true)
  }
  expect(values('cn.pmi.manufacturing').some(o => o.period === '2026-12')).toBe(false)
})
