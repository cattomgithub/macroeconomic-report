import type { DatabaseSync } from 'node:sqlite'
import { catalog } from '../collection/catalog.ts'
import { calculate } from '../collection/derived.ts'
import { instant, observationWindow, scopedFamily } from '../data/store.ts'
import { officialDocument } from './signalsEvidence.ts'
import type { FlashFact } from './signals.ts'
import type { releases } from '../data/tables.ts'

type Rule = {
  surprise?: number
  revision?: number
  reversal?: number
  invalidation?: { op: 'gte' | 'lte', value: number, from: string, until: string, reference: string, scope?: string }
  divergence?: { peer: string, minimum: number, peerMinimum: number }
}
export type SignalRules = Record<string, Rule>
export type Signal = {
  code: 'fixed' | 'policy_change' | 'surprise' | 'revision' | 'reversal' | 'invalidation' | 'divergence'
  indicatorId: string
  observationIds: number[]
  threshold?: number
  change?: number
  priorChange?: number
  condition?: Rule['invalidation']
  peer?: string
  peerChange?: number
  peerThreshold?: number
}

// Trial values in each indicator's change units. Reversals require BOTH
// consecutive changes to reach the floor. None of these are calibrated.
function trial(ids: string, surprise: number, revision: number, reversal: number) {
  return Object.fromEntries(ids.split(' ').map(id => [id, { surprise, revision, reversal }]))
}
export const defaultRules: SignalRules = {
  ...trial('jp.gdp.qoq jp.gdp.domestic jp.gdp.external ea.gdp.qoq de.gdp.qoq fr.gdp.qoq', 0.3, 0.2, 0.3),
  ...trial('jp.gdp.annualized us.gdp.annualized', 0.5, 0.3, 0.5),
  ...trial('us.gdp.pce us.gdp.equipment us.gdp.net_exports jp.gdp.consumption jp.gdp.investment', 0.4, 0.3, 0.4),
  ...trial('ea.hicp.yoy ea.core_hicp.yoy jp.tokyo.cpi jp.tokyo.core_cpi jp.core_core_cpi', 0.2, 0.2, 0.2),
  ...trial('us.claims.initial', 20000, 10000, 20000),
  ...trial('us.claims.continuing', 50000, 30000, 50000),
  ...trial('ea.unemployment cn.unemployment', 0.2, 0.2, 0.2),
  ...trial('jp.wages.real jp.wages.nominal jp.spending', 1, 0.5, 1),
  ...trial('us.retail.control ea.retail ea.wages', 0.5, 0.3, 0.5),
  ...trial('ea.confidence', 3, 2, 3),
  ...trial('de.manufacturing cn.industrial_output cn.retail.yoy', 1, 0.5, 1),
  ...trial('cn.investment.total cn.investment.manufacturing cn.investment.real_estate', 1, 0.5, 1),
  ...trial('cn.investment.infrastructure cn.investment.infrastructure_broad', 1, 0.5, 1),
  ...trial('cn.lpr.1y cn.lpr.5y', 0.05, 0.05, 0.05),
  ...trial('cn.loans.rmb.stock cn.loans.enterprise.stock cn.loans.households.stock', 5000, 3000, 5000),
  ...trial('us.trade.exports us.trade.imports us.trade.balance', 10000, 5000, 10000),
  ...trial('ea.trade.exports ea.trade.imports ea.trade.balance', 10000, 5000, 10000),
  ...trial('us.budget.deficit', 50000, 25000, 50000),
  ...trial('jp.exports.yoy jp.imports.yoy', 5, 3, 5),
  ...trial('jp.trade.balance', 5000, 3000, 5000),
  'cn.housing.new': { revision: 0.5 },
  'cn.housing.used': { revision: 0.5 },
  'cn.housing.area': { surprise: 3000, revision: 1500 },
  'cn.housing.sales': { surprise: 3000, revision: 1500 },
}

const positive = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n > 0
const market = (id: string) => catalog.find(i => i.id === id && i.dimension === '跨资产'
  && i.frequency === '日' && !['metals', 'fuyao'].includes(i.sourceId))

function check(ok: unknown): asserts ok {
  if (!ok) throw Error('invalid_signal_rules')
}
function object(value: unknown, allowed?: string[]) {
  check(value && typeof value === 'object' && !Array.isArray(value))
  if (allowed) check(Object.keys(value).every(k => allowed.includes(k)))
}

export function validateRules(input: unknown): SignalRules {
  object(input)
  const rules = input as SignalRules
  for (const [id, rule] of Object.entries(rules)) {
    const indicator = catalog.find(i => i.id === id)
    check(indicator)
    object(rule, ['surprise', 'revision', 'reversal', 'invalidation', 'divergence'])
    if (indicator.level === 'B') check('divergence' in rule && Object.keys(rule).length === 1)
    for (const k of ['surprise', 'revision', 'reversal'] as const) if (k in rule) check(positive(rule[k]))
    if ('invalidation' in rule) {
      const line = rule.invalidation!
      object(line, ['op', 'value', 'from', 'until', 'reference', 'scope'])
      check(['gte', 'lte'].includes(line.op) && Number.isFinite(line.value) && instant(line.from) < instant(line.until))
      check(typeof line.reference === 'string' && /^[\p{L}\p{N}._/#-]{1,100}$/u.test(line.reference))
      check(scopedFamily(indicator.family) ? typeof line.scope === 'string' && line.scope.trim() && line.scope.length <= 120
        : line.scope === undefined)
    }
    if ('divergence' in rule) {
      const pair = rule.divergence!
      object(pair, ['peer', 'minimum', 'peerMinimum'])
      const peer = market(pair.peer)
      check(market(id) && peer && peer.family !== indicator.family && positive(pair.minimum) && positive(pair.peerMinimum))
      check(rules[pair.peer]?.divergence?.peer !== id)
    }
  }
  return rules
}

type Edition = typeof releases.$inferSelect
const delta = (a: number, b: number) => Number((a - b).toFixed(8))

// The continuing-claims headline covers a week earlier than initial claims.
export function currentReading(r: Edition, f: FlashFact) {
  return f.period === r.period || (f.indicatorId === 'us.claims.continuing' &&
    Date.parse(r.period) - Date.parse(f.period) === 7 * 86400000)
}

// Let the existing calculation engine check continuity, definition changes,
// missing readings, and conflicting editions before assigning any signal.
function windowFor(db: DatabaseSync, id: string, period: string, asOf: string, count: 2 | 3) {
  const result = calculate(db, 'trend.' + id, period, asOf, count)
  if (result.value === null || result.continuity === 'observed_only') return
  const window = observationWindow(db, id, period, asOf, count)
  if (!window.every((f): f is NonNullable<typeof f> => !!f && officialDocument(f.release))) return
  if (count === 3 && window[0].indicator.change.includes('累计') &&
      window[0].observation.period.slice(0, 4) !== period.slice(0, 4)) return
  return window.map(f => f.observation)
}

// Repo tenors changed in 2026. Require the immediately preceding operation
// of the same tenor, not an arbitrary earlier rate across a gap in coverage.
function policyChange(db: DatabaseSync, r: Edition, f: FlashFact, asOf: string): Signal | undefined {
  if (r.family === 'CN-RRR') return f.value === 0 ? undefined : {
    code: 'policy_change', indicatorId: f.indicatorId, observationIds: [f.observationId], change: f.value,
  }
  const [prior, current] = observationWindow(db, f.indicatorId, f.period, asOf, 2)
  if (!prior || current?.observation.id !== f.observationId || !officialDocument(prior.release) ||
    prior.observation.validFrom !== current.observation.validFrom) return
  if (r.family === 'CN-LPR') {
    if (!windowFor(db, f.indicatorId, f.period, asOf, 2)) return
  } else {
    const issue = (s: string) => Number(s.match(/公开市场业务交易公告第 (\d+) 号/)?.[1])
    if (prior.observation.period.slice(0, 4) !== f.period.slice(0, 4) ||
        issue(r.locator) !== issue(prior.release.locator) + 1) return
  }
  if (prior.observation.value !== f.value) return {
    code: 'policy_change', indicatorId: f.indicatorId, observationIds: [prior.observation.id, f.observationId],
    change: delta(f.value, prior.observation.value),
  }
}

function divergence(db: DatabaseSync, f: FlashFact, asOf: string, pair: NonNullable<Rule['divergence']>): Signal | undefined {
  const left = windowFor(db, f.indicatorId, f.period, asOf, 2)
  const right = windowFor(db, pair.peer, f.period, asOf, 2)
  if (!left || !right || left[1].id !== f.observationId || left[0].period !== right[0].period) return
  const change = delta(left[1].value, left[0].value)
  const peerChange = delta(right[1].value, right[0].value)
  if (change * peerChange < 0 && Math.abs(change) >= pair.minimum && Math.abs(peerChange) >= pair.peerMinimum) {
    return { code: 'divergence', indicatorId: f.indicatorId, peer: pair.peer,
      observationIds: [...left, ...right].map(o => o.id), threshold: pair.minimum, peerThreshold: pair.peerMinimum,
      change, peerChange }
  }
}

export function classify(db: DatabaseSync, r: Edition, facts: FlashFact[], asOf: string, rules: SignalRules) {
  let level: 'S' | 'A' | 'B' = 'B'
  const signals: Signal[] = []
  const policy = ['CN-RRR', 'CN-REPO', 'CN-OVERNIGHT', 'CN-LPR'].includes(r.family)
  for (const f of facts) {
    const { indicatorId, observationId } = f
    const ref = { indicatorId, observationIds: [observationId] }
    const lead = currentReading(r, f)
    const rule = { ...defaultRules[indicatorId], ...rules[indicatorId] }
    const rank = catalog.find(i => i.id === indicatorId)!.level
    if (rank === 'B') {
      const anomaly = rule.divergence && divergence(db, f, asOf, rule.divergence)
      if (anomaly) {
        signals.push(anomaly)
        if (level === 'B') level = 'A'
      }
      continue
    }
    if (policy) {
      const adjustment = policyChange(db, r, f, asOf)
      if (adjustment) signals.push(adjustment)
      if (r.family !== 'CN-LPR') {
        if (adjustment) level = 'S'
        continue
      }
    }
    if (rank === 'S' && lead && (r.family !== 'US-GDP' || r.vintage.startsWith('initial'))
      && (r.family !== 'EA-HICP' || r.vintage.startsWith('flash'))) {
      level = 'S'
      signals.push({ code: 'fixed', ...ref })
      continue
    }
    if (level === 'B') level = 'A'
    if (rule.revision && f.revision !== null && Math.abs(f.revision) >= rule.revision) {
      const observationIds = f.priorObservationId === null ? [observationId] : [f.priorObservationId, observationId]
      signals.push({ code: 'revision', indicatorId, observationIds, threshold: rule.revision, change: f.revision })
    }
    if (!lead) continue
    if (rule.surprise && f.surprise !== null && Math.abs(f.surprise) >= rule.surprise) {
      signals.push({ code: 'surprise', ...ref, threshold: rule.surprise, change: f.surprise })
    }
    const line = rule.invalidation
    const at = r.releasedAt ?? r.firstSeenAt ?? r.knownAt
    if (line && (line.scope ?? null) === f.scope && line.from < at && at <= line.until &&
        (line.op === 'gte' ? f.value >= line.value : f.value <= line.value)) {
      signals.push({ code: 'invalidation', ...ref, condition: line })
    }
    if (!rule.reversal || f.scope) continue
    const rows = windowFor(db, indicatorId, f.period, asOf, 3)
    if (!rows || rows[2].id !== observationId || (f.previous !== null && rows[1].value !== f.previous)) continue
    const change = delta(rows[2].value, rows[1].value)
    const priorChange = delta(rows[1].value, rows[0].value)
    if (change * priorChange < 0 && Math.min(Math.abs(change), Math.abs(priorChange)) >= rule.reversal) {
      signals.push({ code: 'reversal', indicatorId, observationIds: rows.map(o => o.id),
        threshold: rule.reversal, change, priorChange })
    }
  }
  return { level, research: signals.length > 0, signals }
}
