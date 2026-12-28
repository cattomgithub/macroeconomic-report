import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { catalog, initializeCatalog } from '../../server/collection/catalog.ts'
import { captureSurvey } from '../../server/collection/previews.ts'
import { onlineSamples, replayOnly } from '../../server/collection/samples.ts'
import { claimsSample } from '../../server/collection/claims.ts'
import { ecbSample } from '../../server/collection/ecb.ts'
import { retailSample } from '../../server/collection/retail.ts'
import { treasurySample } from '../../server/collection/treasury.ts'
import { releases } from '../../server/data/fixtures.ts'
import { recordForecast, recordRelease, registerDictionary } from '../../server/data/store.ts'
import type { Release } from '../../server/data/types.ts'
import { openWriter } from '../../server/db.ts'
import { defaultRules, evaluateRelease, validateRules, type SignalRules } from '../../server/monitor/signals.ts'

const cpi = releases.find(r => r.family === 'US-CPI')!
const [first, second] = releases.filter(r => r.family === 'JP-GDP')
function database() {
  const dir = mkdtempSync(join(tmpdir(), 'macro-signals-'))
  const db = openWriter(join(dir, 'replay.sqlite'), 'replay')
  onTestFinished(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  initializeCatalog(db)
  return { db, evaluate: (r: Release, rules?: SignalRules) => evaluateRelease(db, recordRelease(db, r), r.knownAt, rules) }
}
afterEach(() => vi.useRealTimers())

it('核对阶段 1 和 3 当前样本原稿。模型、索引、非原站补充摘录均不发布', () => {
  const { evaluate } = database()
  for (const row of [...releases, ...onlineSamples]) {
    const result = evaluate(row)
    expect(result.verified, row.family + '/' + row.period + '/' + row.vintage).toBe(row.family !== 'US-GDPNOW')
    if (!result.verified) continue
    if (['US-FFR', 'EA-RATES', 'JP-RATE', 'CN-RRR', 'JP-CPI', 'US-PCE', 'CN-TRADE'].includes(row.family)) {
      expect(result).toMatchObject({ level: 'S', research: true })
    }
    if (row.family === 'EA-HICP') expect(result.level).toBe(row.vintage === 'flash' ? 'S' : 'A')
    if (row.family === 'US-GDP') expect(result.level).toBe(row.vintage === 'initial' ? 'S' : 'A')
  }
  for (const row of replayOnly.filter(r => r.family === 'US-NFP')) {
    expect(database().evaluate(row)).toMatchObject({ verified: false, reason: 'unverified_original' })
  }
})

it('同批 CPI 只作一项 S 判定。初值与核心四个口径、出处及缺预期可追溯，未发现前不可见', () => {
  const { db, evaluate } = database()
  const result = evaluate(cpi)
  expect(result).toMatchObject({ level: 'S', research: true, url: cpi.url, source: 'BLS', locator: cpi.locator })
  if (!result.verified) throw Error('expected_release')
  expect(result.facts).toHaveLength(4)
  expect(result.facts[0]).toMatchObject({ basis: '季调环比', value: 0.9, previous: 0.3,
    consensusStatus: 'no_verified_consensus', consensus: null, surprise: null, deltaUnit: '百分点' })
  expect(evaluateRelease(db, result.releaseId, '2026-04-10T12:29:59.999Z')).toMatchObject({
    verified: false, reason: 'release_unavailable',
  })
  expect(evaluate(cpi)).toEqual(result)
})

it('通知、日历页、伪造来源、错日期、错口径和未撤销的旁证冲突均拦截', () => {
  for (const url of ['https://www.bls.gov/schedule/2026/', 'https://www.bls.gov/news.release/archives/empsit_04102026.htm',
    cpi.url.replace('bls.gov', 'bls.gov.example.invalid'), cpi.url.replace('_0410', '_0411'),
    cpi.url + '?api_key=sample', cpi.url.replace('https://', 'https://test:pass@')]) {
    expect(database().evaluate({ ...cpi, url })).toMatchObject({ verified: false, reason: 'unverified_original' })
  }
  const { db, evaluate } = database()
  db.prepare('INSERT INTO release_evidence VALUES(?,?,?,?,?,?)').run(cpi.family, cpi.period, 'cross_check',
    'https://www.jec.senate.gov/', cpi.knownAt, JSON.stringify({ locator: '测试', observations: [{ ...cpi.observations[0], value: 4 }] }))
  expect(evaluate(cpi)).toMatchObject({ verified: false, reason: 'source_conflict' })
  const wrong = database()
  registerDictionary(wrong.db, [], [{ ...catalog.find(i => i.id === 'us.cpi.mom')!, validFrom: '2026-03-01', unit: '人' }])
  expect(wrong.evaluate(cpi)).toMatchObject({ verified: false, reason: 'basis_mismatch' })
})

it('不能把日历时间写成实际公布时间，也不能用提前发现的数据发布快讯', () => {
  expect(database().evaluate({ ...first, releasedAt: first.plannedAt })).toMatchObject({
    verified: false, reason: 'unverified_original',
  })
  expect(database().evaluate({ ...cpi, firstSeenAt: '2026-04-10T12:29:00.000Z' })).toMatchObject({
    verified: false, reason: 'invalid_release_time',
  })
})

it('非农跨期修订不冒充上期值，社融累计额和月末余额保持各自统计期', () => {
  const { evaluate } = database()
  expect(evaluate(releases.find(r => r.family === 'US-NFP')!)).toMatchObject({
    missingIndicators: expect.arrayContaining(['us.unemployment', 'us.participation']),
    level: 'S', facts: [{ period: '2026-03', previous: -133000, before: null }, { period: '2026-01', revision: 34000 },
      { period: '2026-02', before: -92000, value: -133000, revision: -41000 }],
  })
  expect(evaluate(releases.find(r => r.family === 'CN-AFRE')!)).toMatchObject({
    level: 'S', facts: [{ period: '2026-Q1', basis: '年初至季末累计' }, { period: '2026-03', basis: '月末余额' }],
  })
})

it('A 级缺共识仍检查重大修订。阈值包含边界，已被二次速报取代的晚到初值不触发', () => {
  const { db, evaluate } = database()
  const id = recordRelease(db, first)
  expect(evaluate(first)).toMatchObject({ level: 'A', research: false, releasedAt: null })
  expect(evaluate(second)).toMatchObject({ level: 'A', research: true, signals: [
    { code: 'revision', indicatorId: 'jp.gdp.annualized', change: -0.3, threshold: 0.3 },
  ] })
  expect(evaluate(second, { 'jp.gdp.annualized': { revision: 0.31 } })).toMatchObject({ research: false })
  expect(evaluateRelease(db, id, second.knownAt)).toMatchObject({ verified: false, reason: 'superseded' })
  const late = database()
  late.evaluate(second)
  expect(late.evaluate({ ...first, knownAt: '2026-07-01T00:00:00.000Z' })).toMatchObject({ reason: 'superseded' })
})

it('同刻收到初报和二次速报只核高优先版。跨统计基准不计算修订或拼接上版数字', () => {
  const { db, evaluate } = database()
  const id = recordRelease(db, { ...first, knownAt: second.knownAt })
  evaluate(second)
  expect(evaluateRelease(db, id, second.knownAt)).toMatchObject({ verified: false, reason: 'superseded' })
  const rebased = database()
  const move = (r: Release) => ({ ...r, period: '2025-Q3', url: r.url.replaceAll('2026', '2025').replaceAll('261', '253'),
    observations: r.observations.map(o => ({ ...o, period: '2025-Q3' })) })
  rebased.evaluate(move(first))
  expect(rebased.evaluate(move(second))).toMatchObject({ level: 'A', research: false, facts: [
    { before: null, revision: null }, { before: null, revision: null },
  ] })
})

it('同一修订稿中滞后一周的续请和再前一周修订按不同观测期判断', () => {
  const { evaluate } = database()
  expect(evaluate(claimsSample[0], { 'us.claims.continuing': { revision: 9000 } })).toMatchObject({
    level: 'A', research: true, signals: [{ indicatorId: 'us.claims.continuing', code: 'revision', change: -9000 }],
  })
})

const survey = {
  organization: '测试调查机构', url: 'https://example.invalid/poll', indicatorId: 'us.retail.control', period: '2026-03',
  basis: catalog.find(i => i.id === 'us.retail.control')!.basis, unit: '%', value: 0.3, statistic: 'median' as const,
  surveyCutoff: '2026-04-19T04:00:00.000Z', publishedAt: '2026-04-20T04:00:00.000Z', plannedAt: retailSample[0].releasedAt!,
}
it('A 级首报只用同口径具名事前调查。多调查和提前发布时停用预期差，供应商面板不进入快讯', () => {
  const { db, evaluate } = database()
  const capturedAt = '2026-04-20T12:00:00.000Z'
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(capturedAt)
  captureSurvey(db, survey)
  recordForecast(db, { ...survey, family: 'US-RETAIL', capturedAt, sourceId: 'wind', kind: 'vendor',
    series: 'vendor', value: 39.21, surveyCutoff: null, details: { panel: 'RESTRICTED' } })
  const result = evaluate(retailSample[0])
  expect(result).toMatchObject({ level: 'A', research: true, facts: [
    { consensus: { organization: survey.organization, value: 0.3, capturedAt }, surprise: 0.5, consensusStatus: 'available' },
  ], signals: [{ code: 'surprise', threshold: 0.5, change: 0.5 }] })
  expect(JSON.stringify(result)).not.toMatch(/RESTRICTED|39\.21|wind/)
  captureSurvey(db, { ...survey, organization: '另一家调查机构' })
  expect(evaluate(retailSample[0])).toMatchObject({
    research: false, facts: [{ consensus: null, consensusStatus: 'multiple_surveys', surprise: null }],
  })
  const early = database()
  captureSurvey(early.db, survey)
  expect(early.evaluate({ ...retailSample[0], releasedAt: capturedAt })).toMatchObject({
    research: false, facts: [{ consensus: null, surprise: null }],
  })
})

function retail(period: string, value: number): Release {
  return { ...retailSample[0], period, url: retailSample[0].url.replace('2603', period.slice(2).replace('-', '')),
    observations: [{ indicatorId: 'us.retail.control', period, value, previous: null, before: null }] }
}
it('缺共识时可按连续三期反转和事前登记失效条件分别触发，跨断点、缺月、过期或事后条件不触发', () => {
  const { evaluate } = database()
  evaluate(retail('2026-01', 0))
  evaluate(retail('2026-02', -0.5))
  expect(evaluate(retail('2026-03', 0))).toMatchObject({
    research: true, signals: [{ code: 'reversal', change: 0.5, priorChange: -0.5 }],
  })
  const gap = database()
  gap.evaluate(retail('2025-12', 0))
  gap.evaluate(retail('2026-02', -0.5))
  const r = retail('2026-03', 0)
  const valid = { op: 'gte' as const, value: 0, from: '2026-04-01T00:00:00.000Z', until: '2026-05-01T00:00:00.000Z',
    reference: 'monthly-2026-03' }
  expect(gap.evaluate(r)).toMatchObject({ research: false })
  const run = (line: typeof valid) => gap.evaluate(r, { 'us.retail.control': { invalidation: line } })
  expect(run(valid)).toMatchObject({ research: true, signals: [{ code: 'invalidation', condition: valid }] })
  expect(run({ ...valid, until: '2026-04-02T00:00:00.000Z' })).toMatchObject({ research: false })
  expect(run({ ...valid, from: r.releasedAt! })).toMatchObject({ research: false })
  const boundary = database()
  boundary.evaluate(retail('2025-03', 0))
  boundary.evaluate(retail('2025-04', 1))
  expect(boundary.evaluate(retail('2025-05', -1))).toMatchObject({ research: false })
})

it('同期限相邻两次操作利率改变才触发 S，不跨公告缺口或期限；未变和基线观测保持 B', () => {
  const r = onlineSamples.find(r => r.family === 'CN-OVERNIGHT')!
  const day = '2026-12-28'
  function run(issue: number, value: number) {
    const { evaluate } = database()
    expect(evaluate(r)).toMatchObject({ level: 'B', research: false })
    return evaluate({ ...r, period: day, locator: r.locator.replace('252', String(issue)),
      releasedAt: day + 'T01:20:30.000Z', firstSeenAt: day + 'T01:30:00.000Z', knownAt: day + 'T01:30:00.000Z',
      observations: [{ ...r.observations[0], period: day, value }] })
  }
  expect(run(253, 1.25)).toMatchObject({ level: 'B', research: false })
  expect(run(253, 1.2)).toMatchObject({ level: 'S', research: true, signals: [{ code: 'policy_change', change: -0.05 }] })
  expect(run(254, 1.2)).toMatchObject({ level: 'B', research: false })
})

it('分城市失效条件限定在指定范围，不能被同批其他城市触发', () => {
  const { evaluate } = database()
  const r = onlineSamples.find(r => r.family === 'CN-HOUSING')!
  const rule = (scope: string): SignalRules => ({ 'cn.housing.new': { invalidation: { scope, op: 'gte', value: 99.7,
    reference: 'test', from: '2026-12-01T00:00:00.000Z', until: '2026-12-31T00:00:00.000Z' } } })
  expect(evaluate(r, rule('北京'))).toMatchObject({ level: 'A', research: true,
    signals: [{ code: 'invalidation', condition: { scope: '北京' } }] })
  expect(evaluate(r, rule('唐山'))).toMatchObject({ level: 'A', research: false })
})

it('常规美债和汇率归 B。仅对预先指定的同一对交易日、两端反向越线记录 A 级异常', () => {
  const { evaluate } = database()
  for (const row of [...treasurySample, ...ecbSample]) expect(evaluate(row)).toMatchObject({ level: 'B', research: false })
  const rules = { 'fx.eurjpy': { divergence: { peer: 'us.ust.10y', minimum: 0.32, peerMinimum: 0.01 } } }
  expect(evaluate(ecbSample[1], rules)).toMatchObject({ level: 'B', research: false })
  expect(evaluate(ecbSample[2], rules)).toMatchObject({ level: 'A', research: true,
    signals: [{ code: 'divergence', change: 0.32, peerChange: -0.01, observationIds: expect.any(Array) }] })
  const gap = database()
  gap.evaluate(treasurySample[0])
  gap.evaluate(treasurySample[4])
  gap.evaluate(ecbSample[1])
  expect(gap.evaluate(ecbSample[2], rules)).toMatchObject({ level: 'B', research: false })
})

it('规则只接受已知指标、有限正阈值、有效失效条件和可跨日对齐的公开市场对', () => {
  expect(validateRules(defaultRules)).toEqual(defaultRules)
  for (const invalid of [null, [], { unknown: {} }, { 'us.ust.2y': { bogus: 1 } },
    { 'us.retail.control': { surprise: 0 } }, { 'us.retail.control': { revision: Infinity } },
    { 'us.retail.control': { invalidation: { op: 'gt', value: 0 } } },
    { 'us.ust.2y': { divergence: { peer: 'equity.sse', minimum: 1, peerMinimum: 1 } } }]) {
    expect(() => validateRules(invalid)).toThrow()
  }
})
