import type { DatabaseSync } from 'node:sqlite'
import { forecastsAt, isOriginal, instant, observationAt, observationWindow, validPeriod } from '../data/store.ts'
import { catalog } from './catalog.ts'
import { seriesBreaks, sourceConflict } from './conflicts.ts'
import { eurostatBreak } from './eurostat.ts'
import { dailyContinuity } from './historyCalendar.ts'
import { releaseBasis } from './releaseBasis.ts'

type Definition = { inputs: string[], formula: string, unit: string, apply: (a: number, b: number, c: number) => number }
const points = (a: number, b: number) => a - b
const bp = (a: number, b: number) => (a - b) * 100
const ratio = (a: number, b: number) => a / b
export const definitions: Record<string, Definition> = {
  'ea.mro_dfr': { inputs: ['ea.mro', 'ea.dfr'], formula: '(同一决议 MRO − DFR) × 100', unit: '基点', apply: bp },
  'it.de.10y': { inputs: ['it.bond.10y', 'de.bond.10y'], formula: '(意大利 10Y − 德国 10Y) × 100，跨源同日历史值，非同步报价', unit: '基点', apply: bp },
  'fr.de.10y': { inputs: ['fr.bond.10y', 'de.bond.10y'], formula: '(法国 10Y − 德国 10Y) × 100', unit: '基点', apply: bp },
  'us.ust.10y_2y': { inputs: ['us.ust.10y', 'us.ust.2y'], formula: '(10Y − 2Y) × 100', unit: 'bp', apply: bp },
  'us.breakeven.10y': { inputs: ['us.ust.10y', 'us.tips.10y'], formula: '(10Y − TIPS 10Y) × 100', unit: 'bp', apply: bp },
  'us.jp.10y': { inputs: ['us.ust.10y', 'jp.jgb.10y'], formula: '(美国 10Y − 日本 10Y) × 100', unit: 'bp', apply: bp },
  'cn.m1_m2': { inputs: ['cn.m1.yoy', 'cn.m2.yoy'], formula: 'M1 同比 − M2 同比', unit: '百分点', apply: points },
  'cn.ppi_cpi': { inputs: ['cn.ppi.yoy', 'cn.cpi.yoy'], formula: 'PPI 同比 − CPI 同比', unit: '百分点', apply: points },
  'cn.pmi.output_orders': { inputs: ['cn.pmi.output', 'cn.pmi.orders'], formula: '制造业生产指数 − 新订单指数', unit: '指数点', apply: points },
  'fx.usdjpy': { inputs: ['fx.eurjpy', 'fx.eurusd'], formula: '每欧元日元数 ÷ 每欧元美元数', unit: 'JPY/USD', apply: ratio },
  'metals.copper_gold': { inputs: ['metals.copper', 'metals.gold'], formula: '铜价 ÷ 金价', unit: '金衡盎司/吨', apply: ratio },
  'us.net_liquidity': { inputs: ['us.fed.assets', 'us.tga', 'us.onrrp'], formula: '美联储总资产 − TGA − ON RRP',
    unit: '亿美元', apply: (a, b, c) => a - b - c },
}

type Fact = NonNullable<ReturnType<typeof observationAt>>
type Result = {
  metric: string, period: string, formula: string, window: number, unit: string, value: number,
  alignment?: { mode: 'same_trading_day', simultaneous: false, sources: string[], knownAt: string[] }
  continuity?: 'period_checked' | 'calendar_checked' | 'observed_only'
  inputs: { observationIds: number[], forecast?: { sourceId: string, series: string, capturedAt: string } },
  knownAt: string
}
type Calculation = Result | { value: null, reason: string }
const missing = (reason: string) => ({ value: null, reason })
const rounded = (n: number) => Math.round(n * 1e8) / 1e8
function result(metric: string, period: string, formula: string, unit: string, value: number,
  facts: Fact[], window = 1, forecast?: Result['inputs']['forecast']): Calculation {
  if (!Number.isFinite(value) || !Number.isSafeInteger(Math.round(value * 1e8))) return missing('invalid_result')
  const times = facts.map(f => f.release.knownAt)
  if (forecast) times.push(forecast.capturedAt)
  return { metric, period, formula, window, unit, value: rounded(value), knownAt: times.sort().at(-1)!,
    inputs: { observationIds: facts.map(f => f.observation.id), forecast } }
}

export function combine(metric: string, period: string, facts: (Fact | undefined)[]): Calculation {
  if (!Object.hasOwn(definitions, metric)) return missing('unknown_metric')
  const def = definitions[metric]
  if (facts.length !== def.inputs.length || !facts.every((f): f is Fact => f !== undefined)) {
    return missing('missing_input')
  }
  for (const [index, f] of facts.entries()) {
    const expected = catalog.find(i => i.id === def.inputs[index])!
    if (f.observation.period !== period) return missing('period_mismatch')
    if (f.indicator.unit !== expected.unit) return missing('unit_mismatch')
    if (f.indicator.id !== expected.id || f.observation.indicatorId !== expected.id
      || f.indicator.validFrom !== (expected.validFrom ?? '') || f.indicator.basis !== expected.basis
      || f.indicator.adjustment !== expected.adjustment || f.indicator.change !== expected.change
      || f.indicator.frequency !== expected.frequency || f.indicator.annualized !== expected.annualized) {
      return missing('basis_mismatch')
    }
  }
  // Pair rates only within the same policy decision or the same daily bulletin.
  if ((metric === 'ea.mro_dfr' || metric === 'fr.de.10y') && facts[0].release.id !== facts[1].release.id) {
    return missing('edition_mismatch')
  }
  // A trading date alone does not establish simultaneous commodity valuations.
  if (metric === 'metals.copper_gold' && (!facts[0].release.releasedAt
    || facts.some(f => f.release.timeBasis !== 'valuation' || f.release.releasedAt !== facts[0].release.releasedAt))) {
    return missing('valuation_mismatch')
  }
  const [a, b, c] = facts.map(f => f.observation.value)
  if (def.apply === ratio && b === 0) return missing('zero_denominator')
  const calc = result(metric, period, def.formula, def.unit, def.apply(a, b, c), facts)
  if (metric === 'it.de.10y' && calc.value !== null) {
    const sources = facts.map(f => f.release.sourceId)
    if (sources[0] !== 'banca-italia' || sources[1] !== 'riksbank') return missing('basis_mismatch')
    calc.alignment = { mode: 'same_trading_day', simultaneous: false, sources, knownAt: facts.map(f => f.release.knownAt) }
  }
  return calc
}

function changeUnit(f: Fact) {
  if (f.indicator.family === 'CN-PMI') return '指数点'
  return f.indicator.unit === '%' ? '百分点' : f.indicator.unit
}

function surprise(db: DatabaseSync, metric: string, fact: Fact, asOf: string): Calculation {
  const { indicator, observation, release } = fact
  if (observation.before !== null || !isOriginal(release.vintage)) {
    return missing('original_release_only')
  }
  if (!release.releasedAt || observation.period !== release.period) return missing('unknown_release_time')
  const candidates = forecastsAt(db, release.family, observation.period, asOf)
    .filter(f => f.kind === 'survey' && f.surveyCutoff && f.indicatorId === indicator.id
      && f.validFrom === indicator.validFrom && f.capturedAt < release.releasedAt!)
  if (!candidates.length) return missing('no_verified_consensus')
  if (new Set(candidates.map(f => JSON.stringify([f.sourceId, f.series]))).size > 1) return missing('multiple_surveys')
  const { sourceId, series, capturedAt, value } = candidates.at(-1)!
  return result(metric, observation.period, '公布值 − 发布前调查共识', changeUnit(fact),
    observation.value - value, [fact], 1, { sourceId, series, capturedAt })
}

function continuity(db: DatabaseSync, facts: Fact[], asOf: string) {
  const { indicator, observation } = facts.at(-1)!
  const periods = facts.map(f => f.observation.period)
  const start = periods[0], end = observation.period
  if (indicator.family === 'CN-INDICES') {
    const sessions = db.prepare(`WITH dates AS (
        SELECT day,is_open,row_number() OVER (PARTITION BY day ORDER BY received_at DESC,receipt_id DESC) AS pos
        FROM index_sessions JOIN commercial_receipts ON receipt_id=commercial_receipts.id
        WHERE day BETWEEN ? AND ? AND received_at<=?
      ) SELECT day,is_open FROM dates WHERE pos=1 ORDER BY day`).all(start,end,asOf)
    const span = 1 + (Date.parse(end) - Date.parse(start)) / 86400000
    const open = sessions.filter(row => row.is_open === 1)
    return sessions.length === span && open.length === periods.length && open.every((row,i) => row.day === periods[i])
      ? 'calendar_checked' : 'incomplete_window'
  }
  if (indicator.frequency === '日') return dailyContinuity(indicator.family, periods)
  if (indicator.frequency === '月' || indicator.frequency === '季' || indicator.family === 'US-GDPNOW') {
    const serial = (p: string) => Number(p.slice(0, 4)) * (p.includes('Q') ? 4 : 12) + Number(p.slice(p.includes('Q') ? 6 : 5))
    return periods.every((p,i) => serial(p) === serial(start) + i) ? 'period_checked' : 'incomplete_window'
  }
  if (indicator.frequency === '周') {
    return periods.every((p,i) => Date.parse(p) === Date.parse(start) + i * 604800000) ? 'period_checked' : 'incomplete_window'
  }
  return 'observed_only'
}

function history(db: DatabaseSync, metric: string, fact: Fact, asOf: string, window: number): Calculation {
  if (!Number.isInteger(window) || window < 2 || window > 252) return missing('invalid_window')
  const { indicator, observation } = fact
  const basis = releaseBasis(fact.release)
  const facts = observationWindow(db, indicator.id, observation.period, asOf, window)
  if (facts.length !== window) return missing('insufficient_history')
  if (!facts.every((f): f is Fact => f !== undefined)) return missing('incomplete_window')
  if (facts.some(f=>sourceConflict(f,asOf))) return missing('source_conflict')
  const first = facts[0].observation
  // A break before the first observation is outside the comparison. A
  // non-standard definition anywhere in the window remains incomparable.
  if (facts.some((f,i) => {
    const flag = eurostatBreak(indicator.id, f.release.locator)
    return f.indicator.validFrom !== indicator.validFrom || releaseBasis(f.release) !== basis ||
      flag === 'definition' || (flag === 'break' && i > 0)
  })) return missing('basis_mismatch')
  const boundary = seriesBreaks.get(indicator.family)
  if (boundary && first.period < boundary && observation.period >= boundary) {
    return missing('basis_mismatch')
  }
  if (['年初累计','累计增量'].includes(indicator.change) && first.period.slice(0,4) !== observation.period.slice(0,4)) {
    return missing('cumulative_reset')
  }
  const checked = continuity(db, facts, asOf)
  if (checked === 'incomplete_window') return missing(checked)
  const calc = metric.startsWith('trend.')
    ? result(metric, observation.period, '窗口末值 − 窗口首值', changeUnit(fact),
      observation.value - first.value, facts, window)
    : result(metric, observation.period, '不高于当前值的观测数 ÷ 窗口观测数 × 100', '%',
      facts.filter(f => f.observation.value <= observation.value).length * 100 / window, facts, window)
  if (calc.value !== null) calc.continuity = checked
  return calc
}

export function calculate(db: DatabaseSync, metric: string, period: string, asOf: string, window = 20): Calculation {
  instant(asOf)
  if (!validPeriod(period)) return missing('invalid_period')
  if (Object.hasOwn(definitions, metric)) {
    return combine(metric, period, definitions[metric].inputs.map(id => observationAt(db, id, period, asOf)))
  }
  const match = /^(surprise|trend|percentile)\.(.+)$/.exec(metric)
  if (!match || !catalog.some(i => i.id === match[2])) return missing('unknown_metric')
  const fact = observationAt(db, match[2], period, asOf)
  if (!fact) return missing('missing_input')
  return match[1] === 'surprise' ? surprise(db, metric, fact, asOf) : history(db, metric, fact, asOf, window)
}

export function archiveCalculation(db: DatabaseSync, calc: Calculation) {
  if (calc.value === null) return
  db.prepare(`INSERT INTO derived_values (metric, period, formula, window, unit, value, inputs, known_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(metric, period, formula, window, inputs) DO NOTHING`)
    .run(calc.metric, calc.period, calc.formula, calc.window, calc.unit, calc.value, JSON.stringify(calc.inputs), calc.knownAt)
}
