import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { openWriter, transaction, type Dataset } from '../server/db.ts'
import { indicators, sources } from '../server/data/dictionary.ts'
import { forecasts, releases } from '../server/data/fixtures.ts'
import { forecastsAt, observationAt, recordForecast, recordRelease, registerDictionary } from '../server/data/store.ts'

function database(kind: Dataset = 'replay') {
  const dir = mkdtempSync(join(tmpdir(), 'macro-data-'))
  const db = openWriter(join(dir, 'test.sqlite'), kind)
  onTestFinished(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  registerDictionary(db, sources, indicators)
  return db
}

const cpi = releases.find(r => r.family === 'US-CPI')!
const pmi = releases.find(r => r.family === 'CN-PMI')!
const [flash, full] = releases.filter(r => r.family === 'EA-HICP')
const [wind, calendar, macro] = forecasts

it('整批重放复用发布和数据版本，同一原稿变值则回滚整个写入批次', () => {
  const db = database()
  const replay = () => transaction(db, () => {
    registerDictionary(db, sources, indicators)
    const ids = releases.map(r => recordRelease(db, r))
    for (const f of forecasts) recordForecast(db, f)
    return ids
  })
  const first = replay()
  expect(replay()).toEqual(first)
  expect(() => transaction(db, () => {
    recordRelease(db, { ...cpi, vintage: 'extra' })
    recordRelease(db, { ...cpi, observations: cpi.observations.map(o => ({ ...o, value: 0 })) })
  })).toThrow('conflicting_replay')
  expect(db.prepare(`SELECT (SELECT count(*) FROM events) events, (SELECT count(*) FROM releases) releases,
    (SELECT count(*) FROM observations) observations, (SELECT count(*) FROM forecasts) forecasts`).get())
    .toEqual({ events: 7, releases: 8, observations: 16, forecasts: 3 })
})

it('拒绝无效、错期和错源批次，最后一项口径错误也不会残留部分数据', () => {
  const db = database()
  expect(() => recordRelease(db, { ...cpi, period: '2026-13',
    observations: [{ ...cpi.observations[0], period: '2026-13' }] })).toThrow('invalid_period')
  expect(() => recordRelease(db, { ...cpi, period: '2026-04' })).toThrow('incomplete_release')
  expect(() => recordRelease(db, { ...cpi, sourceId: 'wind' })).toThrow('invalid_observation')
  expect(() => recordRelease(db, { ...cpi, observations: [
    ...cpi.observations, { ...cpi.observations[0], period: '2026-07' },
  ] })).toThrow('future_period')
  expect(() => recordRelease(db, { ...cpi, observations: [...cpi.observations, ...pmi.observations] }))
    .toThrow('indicator_mismatch')
  expect(db.prepare('SELECT * FROM events').all()).toEqual([])
  expect(db.prepare('SELECT * FROM observations').all()).toEqual([])
})

it('按观测期选择生效口径，新定义与迟到的旧期修订不改写旧引用', () => {
  const db = database()
  const old = indicators.find(i => i.id === pmi.observations[0].indicatorId)!
  recordRelease(db, pmi)
  const next = { ...old, validFrom: '2026-04-01', basis: '测试变更后的口径' }
  registerDictionary(db, [], [next])
  expect(() => registerDictionary(db, [], [{ ...old, basis: next.basis }])).toThrow('conflicting_replay')
  const knownAt = '2026-04-30T01:30:00.000Z'
  recordRelease(db, { ...pmi, vintage: 'revision', knownAt, releasedAt: knownAt })
  recordRelease(db, { ...pmi, period: '2026-04', knownAt, releasedAt: knownAt,
    observations: [{ ...pmi.observations[0], period: '2026-04' }] })
  expect(observationAt(db, old.id, pmi.period, pmi.knownAt)?.indicator.basis).toBe(old.basis)
  expect(observationAt(db, old.id, pmi.period, knownAt)?.indicator.basis).toBe(old.basis)
  expect(observationAt(db, old.id, '2026-04', knownAt)?.indicator.basis).toBe(next.basis)
})

it('初值、终值按可知截点读取，晚到的旧稿不覆盖终值', () => {
  const db = database()
  const at = (time: string) => observationAt(db, 'ea.hicp.yoy', flash.period, time)
  recordRelease(db, full)
  recordRelease(db, flash)
  expect(at('2026-03-31T08:59:59.999Z')).toBeUndefined()
  expect(at(flash.knownAt)).toMatchObject({ observation: { value: 2.5 }, release: { url: flash.url } })
  expect(at(full.knownAt)).toMatchObject({ observation: { value: 2.6, before: 2.5 }, release: { url: full.url } })
  const knownAt = '2026-04-30T00:00:00.000Z'
  recordRelease(db, { ...flash, vintage: 'backfill', knownAt })
  expect(at(knownAt)?.observation.value).toBe(2.6)
})

it('正式库必须有首次发现时间，已解禁但尚未核验的数值保持不可见', () => {
  const db = database('live')
  const firstSeenAt = '2026-04-10T12:31:00.000Z'
  const knownAt = '2026-04-10T12:32:00.000Z'
  expect(() => recordRelease(db, cpi)).toThrow('incomplete_release')
  expect(() => recordRelease(db, { ...cpi, firstSeenAt })).toThrow()
  recordRelease(db, { ...cpi, firstSeenAt, knownAt })
  expect(observationAt(db, 'us.cpi.mom', cpi.period, firstSeenAt)).toBeUndefined()
  expect(observationAt(db, 'us.cpi.mom', cpi.period, knownAt)?.release)
    .toMatchObject({ releasedAt: cpi.releasedAt, firstSeenAt, knownAt })
})

it('拒绝同刻、晚到、无调查截止或调查截止晚于采集的共识，保留有效的零值', () => {
  const db = database()
  const survey = { ...wind, series: 'test', kind: 'survey' as const, value: 0, surveyCutoff: wind.capturedAt }
  for (const invalid of [
    { capturedAt: wind.plannedAt }, { capturedAt: '2026-12-31T01:30:00.001Z' },
    { surveyCutoff: null }, { surveyCutoff: wind.plannedAt },
  ]) expect(() => recordForecast(db, { ...survey, ...invalid })).toThrow()
  recordForecast(db, survey)
  expect(forecastsAt(db, wind.family, wind.period, wind.capturedAt)).toMatchObject([{ kind: 'survey', value: 0 }])
})

it('按各自采集时刻读取不同来源和序列，重放不覆盖冲突读数', () => {
  const db = database()
  for (const f of forecasts) recordForecast(db, f)
  const series = (at: string) => forecastsAt(db, wind.family, wind.period, at).map(f => f.series).sort()
  expect(series(calendar.capturedAt)).toEqual(['534'])
  expect(series(macro.capturedAt)).toEqual(['1003000042', '534'])
  expect(series(wind.capturedAt)).toEqual(['1003000042', '534', 'M0331594'])
  expect(() => recordForecast(db, { ...wind, value: 0 })).toThrow('conflicting_replay')
})

it('提前发布后排除晚到预测，保留原始快照且不反写早先截点', () => {
  for (const times of [
    { releasedAt: macro.capturedAt, firstSeenAt: null },
    { releasedAt: null, firstSeenAt: macro.capturedAt },
  ]) {
    const db = database()
    const knownAt = '2026-12-28T02:00:00.000Z'
    const read = (at: string) => forecastsAt(db, wind.family, wind.period, at)
    recordForecast(db, calendar)
    recordForecast(db, wind)
    recordRelease(db, { ...pmi, period: wind.period, plannedAt: wind.plannedAt, ...times, knownAt,
      observations: [{ ...pmi.observations[0], period: wind.period }] })
    expect(read(wind.capturedAt)).toHaveLength(2)
    expect(read(knownAt)).toMatchObject([{ series: calendar.series }])
    expect(() => recordForecast(db, macro)).toThrow('invalid_forecast')
    recordForecast(db, wind)
    expect(db.prepare('SELECT count(*) AS count FROM forecasts').get()?.count).toBe(2)
  }
})
