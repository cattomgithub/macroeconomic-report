import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { coverage } from '../../server/collection/coverage.ts'
import { ecbSample } from '../../server/collection/ecb.ts'
import { euWageSample } from '../../server/collection/euWages.ts'
import { calendarDay } from '../../server/collection/historyCalendar.ts'
import { jgbSample } from '../../server/collection/jgb.ts'
import { parseTreasury } from '../../server/collection/treasury.ts'
import { releases } from '../../server/data/fixtures.ts'
import { recordRelease } from '../../server/data/store.ts'
import type { Release } from '../../server/data/types.ts'
import { openReader, openWriter } from '../../server/db.ts'
import { upsertCalendar, type CalendarInput } from '../../server/monitor/calendar.ts'
import { frontPage } from '../../server/reader/desk.ts'
import { readerIndicators, readerMarkets, readerSeries } from '../../server/reader/markets.ts'

const friday = '2026-04-10T21:00:00.000Z'
const monday = '2026-04-13T21:00:00.000Z'
const end = '2026-12-31T12:00:00.000Z'

function fixture(rows: Release[], calendar: CalendarInput[] = []) {
  const dir = mkdtempSync(join(tmpdir(), 'reader-series-'))
  const path = join(dir, 'replay.sqlite')
  const db = openWriter(path, 'replay')
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  try {
    initializeCatalog(db)
    for (const entry of calendar) upsertCalendar(db, entry)
    for (const row of rows) recordRelease(db, row)
  } finally {
    db.close()
  }
  const reader = openReader(path)
  onTestFinished(() => reader.close())
  return reader
}

it('按截点查目录、同一季度的速报与修订，保留旧版及知悉时刻', () => {
  const db = fixture(releases)
  const id = 'jp.gdp.annualized'
  const early = '2026-05-18T23:49:59.999Z'
  const first = '2026-05-18T23:50:00.000Z'
  expect(readerIndicators(db, early)).toHaveLength(coverage.length)
  const lookup = (at: string) => readerIndicators(db, at).find((i) => i.id === id)
  expect(lookup(early)?.reason).toContain('暂无')
  expect(lookup(first)).toMatchObject({ economy: '日本', dimension: '增长景气', reason: null })
  expect(readerSeries(db, id, early)).toMatchObject({ points: [], reason: expect.any(String) })
  expect(readerSeries(db, id, first)?.points).toMatchObject([
    {
      period: '2026-Q1',
      value: 2.1,
      knownAt: first,
      alternatives: [],
      selected: {
        vintage: 'first',
        source: '日本内阁府 ESRI',
        releasedAt: null,
        timeBasis: 'schedule',
        annualized: true,
      },
    },
  ])
  const latest = readerSeries(db, id, end)?.points[0]
  expect(latest).toMatchObject({
    period: '2026-Q1',
    value: 1.8,
    selected: { vintage: 'second', before: 2.1, unit: '%' },
    alternatives: [{ vintage: 'first', value: 2.1 }],
  })
  expect(latest?.selected?.url).toContain('qe261_2/')
  expect(
    readerSeries(db, 'us.payrolls.change', end)?.points.map((p) => [
      p.period,
      p.value,
      p.selected?.before,
      p.selected?.releasePeriod,
    ]),
  ).toEqual([
    ['2026-01', 160000, 126000, '2026-03'],
    ['2026-02', -133000, -92000, '2026-03'],
    ['2026-03', 178000, null, '2026-03'],
  ])
  expect(readerSeries(db, '__proto__', end)).toBeNull()
  expect(() => readerMarkets(db, '2026-01-01')).toThrow('invalid_utc_instant')
})

it('仅展示该截点已知的下次日程，区分改期、取消、日期待定和季末累计', () => {
  const cpi = {
    family: 'US-CPI',
    period: '2026-04',
    zone: 'America/New_York',
    date: '2026-05-12',
    time: '08:30',
    observedAt: friday,
    source: 'https://example.org/calendar',
  }
  const credit = {
    family: 'CN-AFRE',
    period: '2026-03',
    zone: 'Asia/Shanghai',
    date: null,
    time: null,
    observedAt: friday,
    checkFrom: '2026-04-11T12:00:00.000Z',
    source: 'https://example.org/credit',
  }
  const db = fixture(releases, [
    cpi,
    { ...cpi, observedAt: monday, status: 'rescheduled', date: '2026-05-13', time: null },
    { ...cpi, observedAt: '2026-04-14T00:00:00.000Z', status: 'cancelled' },
    credit,
    { ...credit, period: '2026-Q1' },
  ])
  const plan = (at: string) => readerSeries(db, 'us.cpi.yoy', at)?.next
  expect(plan('2026-04-10T20:59:59.999Z')).toBeNull()
  expect(plan(friday)).toMatchObject({ period: '2026-04', plannedAt: '2026-05-12T12:30:00.000Z' })
  expect(plan(monday)).toMatchObject({ date: '2026-05-13', plannedAt: null, zone: 'America/New_York' })
  expect(plan('2026-04-14T00:00:00.000Z')).toBeNull()
  for (const [id, period] of [
    ['cn.afre.ytd', '2026-Q1'],
    ['cn.afre.stock', '2026-03'],
  ]) {
    const next = readerSeries(db, id, friday)?.next
    expect(next).toMatchObject({ period, date: null, plannedAt: null })
    expect(next).not.toHaveProperty('checkFrom')
    expect(readerSeries(db, id, monday)?.next).toBeNull()
  }
})

it('仅在已核交易日应到后标记滞后，区分零、负值、休市与缺失，曲线使用同日输入', () => {
  const db = fixture([
    ...parseTreasury('2026-04', 'US-UST', 'Date,2 Yr,10 Yr\n04/09/2026,0.02,0\n04/10/2026,0,-0.01', friday),
    ...parseTreasury('2026-04', 'US-UST', 'Date,2 Yr,10 Yr\n04/13/2026,N/A,0.03', monday),
  ])
  const snapshot = readerMarkets(db, '2026-04-12T19:00:00.000Z')
  expect(snapshot[0]).toMatchObject({
    id: 'us.ust.10y',
    value: -0.01,
    stale: false,
    period: '2026-04-10',
    zone: 'America/New_York',
    knownAt: friday,
    releasedAt: null,
    previousPeriod: '2026-04-09',
    change: -1,
    changeUnit: '基点',
  })
  expect(snapshot.find((r) => r.id === 'us.ust.2y')).toMatchObject({ value: 0, change: -2 })
  expect(snapshot.find((r) => r.id === 'us.ust.10y_2y')).toMatchObject({ value: -1, change: 1, changeUnit: 'bp' })
  const current = readerMarkets(db, '2026-04-14T10:00:00.000Z')
  expect(current.find((r) => r.id === 'us.ust.2y')).toMatchObject({ stale: true, period: '2026-04-10' })
  expect(current.find((r) => r.id === 'us.ust.10y_2y')).toMatchObject({
    value: null,
    change: null,
    period: '2026-04-13',
    reason: expect.stringContaining('缺少'),
  })
  const slope = readerSeries(db, 'us.ust.10y_2y', end)!
  expect(slope.points.map((p) => p.value)).toEqual([-2, -1, null])
  expect(slope.points[1].inputs.map((i) => [i.id, i.value])).toEqual([
    ['us.ust.10y', -0.01],
    ['us.ust.2y', 0],
  ])
})

it('仅首页提供迷你图所需的期次和值，保留已核交易日的缺值、零值与派生项缺口', () => {
  const db = fixture([
    ...parseTreasury(
      '2026-04',
      'US-UST',
      'Date,2 Yr,10 Yr\n04/07/2026,0.02,0\n04/09/2026,N/A,0.01\n04/10/2026,0.01,-0.01',
      friday,
    ),
    ...parseTreasury('2026-04', 'US-UST', 'Date,2 Yr,10 Yr\n04/13/2026,0,0', monday),
  ])
  const home = frontPage(db, monday).markets
  expect(home.map(({ spark, ...quote }) => quote)).toEqual(readerMarkets(db, monday))
  expect(readerMarkets(db, monday).every((m) => !('spark' in m))).toBe(true)
  expect(home.find((m) => m.id === 'us.ust.10y_2y')?.spark).toEqual([
    { period: '2026-04-07', value: -2 },
    { period: '2026-04-08', value: null },
    { period: '2026-04-09', value: null },
    { period: '2026-04-10', value: -2 },
    { period: '2026-04-13', value: 0 },
  ])
  const early = readerMarkets(db, friday, true)
  expect(early.find((m) => m.id === 'us.ust.10y')?.spark?.at(-1)).toEqual({
    period: '2026-04-10',
    value: -0.01,
  })
  expect(early.filter((m) => m.value === null).every((m) => !('spark' in m))).toBe(true)
})

it('首页趋势最多保留最近 30 个交易日，行情数值和涨跌不受历史窗口影响', () => {
  const dates = Array.from({ length: 59 }, (_, i) =>
    new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10),
  ).filter((day) => calendarDay('US-UST', day) === 'expected')
  const rows = ['01', '02'].flatMap((month) => {
    const csv = dates
      .filter((day) => day.slice(5, 7) === month)
      .map((day) => month + '/' + day.slice(8) + '/2026,3,4')
      .join('\n')
    return parseTreasury('2026-' + month, 'US-UST', 'Date,2 Yr,10 Yr\n' + csv, friday)
  })
  const db = fixture(rows)
  const quotes = readerMarkets(db, friday, true)
  expect(quotes.map(({ spark, ...quote }) => quote)).toEqual(readerMarkets(db, friday))
  expect(quotes.filter((q) => q.value !== null)).toHaveLength(3)
  for (const quote of quotes.filter((q) => q.value !== null)) {
    expect(quote.spark?.map((p) => p.period)).toEqual(dates.slice(-30))
    expect(quote.spark?.at(-1)).toEqual({ period: quote.period, value: quote.value })
  }
})

it('报价日期不能替代实际采集时间，日债与交叉汇率均保留来源', () => {
  const db = fixture([...ecbSample, ...jgbSample])
  const symbol = 'fx.usdjpy'
  expect(readerMarkets(db, monday).every((r) => r.value === null)).toBe(true)
  const fx = readerSeries(db, symbol, end)!.points
  expect(fx).toHaveLength(3)
  expect(fx[1].value).toBeCloseTo(186.43 / 1.1711, 7)
  expect(fx[1].inputs.every((v) => v.url?.includes('ecb.europa.eu'))).toBe(true)
  expect(readerMarkets(db, end).find((r) => r.id === 'jp.jgb.10y')).toMatchObject({
    stale: true,
    knownAt: jgbSample[0].knownAt,
    releasedAt: null,
    zone: 'Asia/Tokyo',
  })
})

it('多口径序列分别展示，新增批次缺项时保留历史依据并停止沿用旧值', () => {
  const first = euWageSample[0]
  const second = {
    ...first,
    knownAt: end,
    firstSeenAt: end,
    vintage: 'current.v2',
    observations: first.observations.slice(0, 1),
  }
  const db = fixture([first, second])
  const initial = readerSeries(db, 'ea.wages', first.knownAt)!.points
  expect(initial).toHaveLength(2)
  expect(initial.find((p) => p.scope === '不含一次性支付')?.value).toBe(2.51)
  const updated = readerSeries(db, 'ea.wages', end)!.points
  expect(updated.find((p) => p.scope === '含一次性支付')?.value).toBe(2.57)
  expect(updated.find((p) => p.scope === '不含一次性支付')).toMatchObject({
    value: null,
    selected: null,
    alternatives: [{ value: 2.51 }],
    reason: expect.stringContaining('缺失'),
  })
})

it('冲突禁止绘制为有效读数，保留双方观测；带凭据的原文链接不回显', () => {
  const original: Release = {
    family: 'CN-AFRE',
    sourceId: 'pbc',
    period: '2026-03',
    knownAt: friday,
    firstSeenAt: friday,
    zone: 'Asia/Shanghai',
    timeBasis: 'retrieval',
    releasedAt: null,
    plannedAt: null,
    vintage: 'release',
    locator: '月末存量',
    url: 'https://example.org/doc?api_key=private123',
    observations: [{ indicatorId: 'cn.afre.stock', period: '2026-03', value: 100, previous: null, before: null }],
  }
  const db = fixture([
    original,
    {
      ...original,
      knownAt: monday,
      firstSeenAt: monday,
      vintage: 'current',
      locator: '年表与原稿差异待核',
      url: 'https://private456@example.org/new',
      observations: [{ ...original.observations[0], value: 102, before: 100 }],
    },
  ])
  expect(readerSeries(db, 'cn.afre.stock', friday)?.points[0].value).toBe(100)
  const result = readerSeries(db, 'cn.afre.stock', end)
  expect(result?.points[0]).toMatchObject({
    value: null,
    selected: { conflict: true, value: 102 },
    alternatives: [{ value: 100 }],
    reason: expect.stringContaining('冲突'),
  })
  expect(JSON.stringify(result)).not.toMatch(/private123|private456/)
})

it('本机专用指标隐藏数值，已移除指标不进入目录和市场', () => {
  const rows = [
    ['equity.csi300', 'CN-INDICES', 'fuyao'],
  ]
  const db = fixture(
    rows.map(([indicatorId, family, sourceId]) => ({
      family,
      sourceId,
      period: '2026-04-10',
      zone: 'Asia/Shanghai',
      vintage: 'daily',
      locator: 'private-locator',
      url: 'https://example.org/original',
      releasedAt: friday,
      timeBasis: 'valuation',
      firstSeenAt: friday,
      knownAt: friday,
      plannedAt: null,
      observations: [{ indicatorId, period: '2026-04-10', value: 1234567, previous: 3456789, before: null }],
    })),
  )
  const lookup = readerIndicators(db, end)
  const prices = readerMarkets(db, end, true)
  for (const id of ['ch.policy_rate', 'metals.copper_gold', 'metals.copper', 'metals.gold', 'vol.vix', 'cn.afre.private', 'us.ism.services']) {
    expect(lookup.some(r => r.id === id)).toBe(false)
    expect(prices.some(r => r.id === id)).toBe(false)
    expect(readerSeries(db, id, end)).toBeNull()
  }
  for (const id of ['equity.csi300', 'equity.sse']) {
    expect(lookup.find((r) => r.id === id)?.reason).toContain('授权')
    expect(prices.find((r) => r.id === id)).toMatchObject({ value: null, knownAt: null, change: null })
    expect(prices.find((r) => r.id === id)).not.toHaveProperty('spark')
    expect(readerSeries(db, id, end)).toMatchObject({ points: [], reason: expect.stringContaining('授权') })
  }
  expect(JSON.stringify([lookup, prices])).not.toMatch(/1234567|3456789|private-locator/)
})
