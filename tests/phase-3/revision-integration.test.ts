import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { beaSample } from '../../server/collection/bea.ts'
import { blsSample, parseNfp } from '../../server/collection/bls.ts'
import { jecSample } from '../../server/collection/blsJec.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { claimsSample } from '../../server/collection/claims.ts'
import { calculate } from '../../server/collection/derived.ts'
import { evidenceAt, saveCrossCheck } from '../../server/collection/evidence.ts'
import { japanSample } from '../../server/collection/japan.ts'
import { collectBatch, type Feed } from '../../server/collection/pipeline.ts'
import { tradeSample } from '../../server/collection/trade.ts'
import { releases } from '../../server/data/fixtures.ts'
import { observationAt, recordForecast } from '../../server/data/store.ts'
import type { Release } from '../../server/data/types.ts'
import { openWriter, type Dataset } from '../../server/db.ts'

// Only the arrival order, missing fields, supplied originals and survey are simulated.
const at = (n: number) => new Date(Date.UTC(2026, 11, 29, 0, 0, n)).toISOString()
const incoming = (row: Release, n: number) => ({ ...structuredClone(row), firstSeenAt: at(n), knownAt: at(n) })
const gdp = beaSample.filter(r => r.family === 'US-GDP')
const payroll = blsSample.find(r => r.family === 'US-NFP')!
const japanTrade = tradeSample.filter(r => r.family === 'JP-TRADE')
const salaries = japanSample.filter(r => r.family === 'JP-WAGES')

function scenario(kind: Dataset = 'replay') {
  const dir = mkdtempSync(join(tmpdir(), 'macro-vintages-'))
  const db = openWriter(join(dir, 'test.sqlite'), kind)
  onTestFinished(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  initializeCatalog(db)
  let slot = 0
  const ingest = (feed: Feed, ...rows: Release[]) =>
    collectBatch(db, feed, rows[0].period.slice(0, 7), String(++slot), async () => rows)
  const fact = (id: string, period: string, n = 60) => observationAt(db, id, period, at(n))?.observation
  return { db, ingest, fact }
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(at(60)) })
afterEach(() => { vi.useRealTimers() })

it('美国 GDP 三版倒序写入后，历史截点依次看到各版增速、分项和修订前值', async () => {
  const { ingest, fact } = scenario()
  const rows = gdp.map((row, i) => incoming(row, i + 1))
  expect(await ingest('us-gdp', ...rows.toReversed())).toMatchObject({ status: 'ok', inserted: 3 })
  expect(await ingest('us-gdp', ...rows)).toMatchObject({ inserted: 0, unchanged: 3 })
  expect(fact('us.gdp.annualized', '2026-Q1', 0)).toBeUndefined()
  expect([1, 2, 3].map(n => fact('us.gdp.annualized', '2026-Q1', n))).toMatchObject([
    { value: 2, before: null }, { value: 1.6, before: 2 }, { value: 2.1, before: 1.6 },
  ])
  expect([1, 2, 3].map(n => fact('us.gdp.pce', '2026-Q1', n)?.value)).toEqual([1.08, 0.95, 0.37])
})

it('首报补齐分项保留原截点和首报预期差，正式修订后不能把修订值当作首报', async () => {
  const { db, ingest, fact } = scenario()
  const first = incoming(gdp[0], 1)
  const { family, period } = first
  const id = 'us.gdp.annualized'
  recordForecast(db, {
    family, period, indicatorId: id, sourceId: 'wind', series: 'synthetic', kind: 'survey',
    plannedAt: first.releasedAt!, surveyCutoff: '2026-04-30T12:28:00.000Z',
    capturedAt: '2026-04-30T12:29:00.000Z', value: 1.7, details: { synthetic: true },
  })
  const surprise = (n: number) => calculate(db, 'surprise.' + id, period, at(n))
  expect(await ingest('us-gdp', { ...first, observations: first.observations.slice(0, 1) }))
    .toMatchObject({ status: 'partial' })
  const saved = fact(id, period)
  expect(await ingest('us-gdp', incoming(first, 2))).toMatchObject({ status: 'ok', inserted: 1 })
  expect(await ingest('us-gdp', incoming(first, 3))).toMatchObject({ inserted: 0, unchanged: 1 })
  expect(fact(id, period, 1)).toEqual(saved)
  expect(fact('us.gdp.equipment', period, 1)).toBeUndefined()
  expect(fact('us.gdp.equipment', period, 2)?.value).toBe(0.88)
  expect([surprise(1).value, surprise(2).value]).toEqual([0.3, 0.3])
  await ingest('us-gdp', incoming(gdp[1], 4))
  expect(surprise(4)).toMatchObject({ value: null, reason: 'original_release_only' })
  expect(surprise(2).value).toBe(0.3)
})

it('补充文件改变原稿日期、来源、已知前值或增速时拒绝整批，不保留新增分项', async () => {
  const { ingest, fact } = scenario()
  const first = incoming(gdp[0], 1)
  await ingest('us-gdp', { ...first, observations: first.observations.slice(0, 1) })
  for (const change of [
    (r: Release) => { r.releasedAt = '2026-05-01T12:30:00.000Z' },
    (r: Release) => { r.url = gdp[1].url },
    (r: Release) => { r.observations[0].previous = 0.4 },
    (r: Release) => { r.observations[0].value = 2.1 },
  ]) {
    const altered = incoming(first, 2)
    change(altered)
    expect((await ingest('us-gdp', altered)).status).toBe('failed')
  }
  expect(fact('us.gdp.pce', first.period)).toBeUndefined()
  expect(fact('us.gdp.annualized', first.period)).toMatchObject({ value: 2, previous: 0.5 })
})

it('较早版本的残缺补录不能屏蔽已核的更高版本，含日薪资、贸易和美 GDP', async () => {
  const { ingest, fact } = scenario()
  for (const [feed, rows, id, value] of [
    ['jp-wages', salaries, 'jp.wages.real', 0.7],
    ['jp-trade', japanTrade, 'jp.trade.balance', -12219.72],
    ['us-gdp', gdp, 'us.gdp.pce', 0.37],
  ] as const) {
    const later = incoming(rows.at(-1)!, 1)
    await ingest(feed, later)
    const early = incoming(rows[0], 2)
    early.observations = early.observations.slice(0, 1)
    await ingest(feed, early)
    expect(fact(id, later.period, 1)?.value).toBe(value)
    expect(fact(id, later.period, 2)?.value).toBe(value)
  }
})

it('日薪资确报缺项时不沿用初报，补齐后保留缺口截点，晚到初版不能夺回排序', async () => {
  const { ingest, fact } = scenario()
  const read = (n: number) => fact('jp.wages.real', '2026-10', n)
  await ingest('jp-wages', incoming(salaries[0], 1))
  const partial = incoming(salaries[1], 2)
  partial.observations = partial.observations.slice(0, 1)
  expect(await ingest('jp-wages', partial)).toMatchObject({
    status: 'partial', issues: [{ code: 'missing_observation', indicatorId: 'jp.wages.real' }],
  })
  await ingest('jp-wages', incoming(salaries[1], 3))
  await ingest('jp-wages', incoming(salaries[0], 4))
  expect(read(1)?.value).toBe(0.9)
  expect(read(2)).toBeUndefined()
  expect(read(3)).toMatchObject({ value: 0.7, before: 0.9, previous: 2 })
  expect(read(4)).toEqual(read(3))
})

it('先取得缺项确报，再补录完整初报，缺项仍须等到完整确报到达', async () => {
  const { ingest, fact } = scenario()
  const partial = incoming(salaries[1], 1)
  partial.observations = partial.observations.slice(0, 1)
  expect((await ingest('jp-wages', partial)).status).toBe('partial')
  await ingest('jp-wages', incoming(salaries[0], 2))
  const read = (n: number) => fact('jp.wages.real', partial.period, n)
  expect(read(2)).toBeUndefined()
  expect(fact('jp.wages.nominal', partial.period, 2)?.value).toBe(3.5)
  expect((await ingest('jp-wages', incoming(salaries[1], 3))).status).toBe('ok')
  expect(read(2)).toBeUndefined()
  expect(read(3)).toMatchObject({ value: 0.7, before: 0.9 })
})

it('CPI 四项数量不变时也可补全同稿同比前值，禁止改写已知前值', async () => {
  const { ingest, fact } = scenario()
  const full = incoming(releases.find(row => row.family === 'US-CPI')!, 2)
  const table = incoming(full, 1)
  table.locator = '同一新闻稿仅有表 A'
  for (const row of table.observations) if (row.indicatorId.endsWith('.yoy')) row.previous = null
  expect((await ingest('cpi', table)).status).toBe('ok')
  expect(await ingest('cpi', full)).toMatchObject({ status: 'ok', inserted: 1 })
  expect(await ingest('cpi', incoming(full, 3))).toMatchObject({ inserted: 0, unchanged: 1 })
  const altered = incoming(full, 4)
  altered.observations.find(row => row.indicatorId === 'us.cpi.yoy')!.previous = 2.1
  expect((await ingest('cpi', altered)).status).toBe('failed')
  for (const [id, previous] of [['us.cpi.yoy', 2.4], ['us.core_cpi.yoy', 2.5]] as const) {
    expect(fact(id, full.period, 1)?.previous).toBeNull()
    expect(fact(id, full.period, 2)?.previous).toBe(previous)
    expect(fact(id, full.period, 4)?.previous).toBe(previous)
  }
})

it('回放库的索引片段即使与国会旁证相同，也不取得原稿及预期差资格', async () => {
  const { db, ingest } = scenario()
  expect((await ingest('nfp', payroll)).status).toBe('ok')
  saveCrossCheck(db, jecSample[0])
  expect(evidenceAt(db, payroll.family, payroll.period, at(1))).toMatchObject([{
    confirmsRelease: false, checks: jecSample[0].observations.map(() => ({ result: 'no_original' })),
  }])
  expect(calculate(db, 'surprise.us.payrolls.change', payroll.period, at(1)))
    .toMatchObject({ value: null, reason: 'original_release_only' })
})

it('索引和国会旁证不得进入正式观测，旁证记录独立去重', async () => {
  const { db, ingest, fact } = scenario('live')
  expect(() => saveCrossCheck(db, jecSample[0])).toThrow('invalid_reference')
  const check = incoming(jecSample[0], 1)
  expect(saveCrossCheck(db, check)).toBe(true)
  expect(saveCrossCheck(db, incoming(check, 2))).toBe(false)
  expect(evidenceAt(db, payroll.family, payroll.period, at(0))).toHaveLength(0)
  expect(evidenceAt(db, payroll.family, payroll.period, at(2))).toMatchObject([{
    confirmsRelease: false, checks: expect.arrayContaining([expect.objectContaining({ result: 'no_original' })]),
  }])
  expect((await ingest('nfp', incoming(payroll, 2))).status).toBe('failed')
  expect((await ingest('nfp', check)).status).toBe('failed')
  expect(fact('us.unemployment', payroll.period)).toBeUndefined()
  expect(db.prepare('SELECT count(*) n FROM releases').get()?.n).toBe(0)
})

it('非农同稿只补新分项并保持两月修订，JEC 对照始终定位到原来的发布批次', async () => {
  const { db, ingest, fact } = scenario()
  const source = { ...incoming(payroll, 1), vintage: 'initial', locator: '模拟原稿' }
  const id = 'us.payrolls.change'
  const excerpt = { ...source, observations: source.observations.filter(o => o.indicatorId === id) }
  expect((await ingest('nfp', excerpt)).status).toBe('partial')
  const conflict = incoming(source, 2)
  conflict.observations[1].before = 999
  expect((await ingest('nfp', conflict)).status).toBe('failed')
  expect((await ingest('nfp', incoming(source, 3))).status).toBe('ok')
  expect(await ingest('nfp', incoming(source, 4))).toMatchObject({ inserted: 0, unchanged: 1 })
  expect(fact('us.unemployment', source.period, 1)).toBeUndefined()
  expect(fact('us.unemployment', source.period, 3)?.value).toBe(4.1)
  expect(fact(id, '2026-08', 3)).toMatchObject({ value: 186000, before: 133000 })
  const reference = incoming(jecSample[0], 4)
  reference.observations.find(o => o.indicatorId === 'us.hourly_earnings')!.value = 100
  reference.observations.find(o => o.indicatorId === 'us.participation')!.previous = 60
  reference.observations.find(o => o.period === '2026-08')!.before = 125000
  saveCrossCheck(db, reference)
  const evidence = (n: number) => evidenceAt(db, source.family, source.period, at(n))
  expect(evidence(4)).toMatchObject([{ confirmsRelease: false, checks: expect.arrayContaining([
    expect.objectContaining({ indicatorId: id, period: '2026-10', result: 'match' }),
    expect.objectContaining({ indicatorId: id, period: '2026-08', result: 'conflict' }),
    expect.objectContaining({ indicatorId: 'us.payrolls.private', result: 'match' }),
    expect.objectContaining({ indicatorId: 'us.participation', result: 'conflict' }),
    expect.objectContaining({ indicatorId: 'us.hourly_earnings', result: 'conflict' }),
  ]) }])
  expect(fact('us.hourly_earnings', source.period, 4)?.value).toBe(38)
  const next = parseNfp('2026-12-04', '2026-11', `embargoed until USDL-26-1747 8:30 a.m. (ET) Friday, December 4, 2026
    THE EMPLOYMENT SITUATION -- November 2026
    Total nonfarm payroll employment decreased by 6,000 in November.
    The change for September was revised down by 57,000, from +60,000 to +3,000,
    and the change for October was revised down by 21,000, from +165,000 to +144,000.`)
  await ingest('nfp', incoming(next, 5))
  expect(fact(id, '2026-10', 5)).toMatchObject({ value: 144000, before: 165000 })
  expect(fact(id, '2026-10', 4)?.value).toBe(165000)
  expect(evidence(5)).toEqual(evidence(4))
})

it('初请与续请分属两周，后发文件修订相应历史周，趋势使用同一截点下的修订值', async () => {
  const { db, ingest, fact } = scenario()
  const [a, b] = claimsSample
  await ingest('claims', incoming(b, 2), incoming(a, 1))
  expect(fact('us.claims.initial', a.period, 1)?.value).toBe(219000)
  expect(fact('us.claims.initial', a.period, 2)).toMatchObject({ value: 218000, before: 219000 })
  expect(fact('us.claims.continuing', a.period, 1)).toBeUndefined()
  expect(fact('us.claims.continuing', a.period, 2)?.value).toBe(1818000)
  expect(fact('us.claims.continuing', '2026-03-28', 2)).toMatchObject({ value: 1787000, before: 1794000 })
  expect(calculate(db, 'trend.us.claims.initial', b.period, at(2), 2).value).toBe(-11000)
  expect(calculate(db, 'trend.us.claims.continuing', a.period, at(2), 2).value).toBe(31000)
})

it('续请错填初请周、修订跨两周或旧周新数与前值冲突，均拦截并回滚', async () => {
  const { db, ingest } = scenario()
  for (const change of [
    (r: Release) => { r.observations[2].period = r.period },
    (r: Release) => { r.observations[1].period = '2026-03-21' },
    (r: Release) => { r.observations[3].value++ },
  ]) {
    const bad = incoming(claimsSample[0], 1)
    change(bad)
    expect((await ingest('claims', bad)).status).toBe('failed')
  }
  expect(db.prepare('SELECT count(*) n FROM observations').get()?.n).toBe(0)
})
