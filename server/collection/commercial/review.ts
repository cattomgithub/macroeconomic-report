import type { DatabaseSync } from 'node:sqlite'
import { instant, observationAt, validPeriod } from '../../data/store.ts'
import { coverage } from '../coverage.ts'
import { calculate } from '../derived.ts'
import { frontMonths } from './frontMonth.ts'
import { goldCalendar } from './goldCalendar.ts'
import { indexIndicators } from './indices.ts'
import { commercialPmi } from './pmi.ts'
import { shippingCalendar } from './shippingCalendar.ts'
import { benchmarkReferences, checkId, details, gold, goldIdentifiedAt, ismSeries, wtiFeb } from './windCatalog.ts'
import { providers, type CheckDay } from './types.ts'

export function localMetric(id: string) {
  return indexIndicators.some(i => i.id === id)
}

// Apply the two-decimal convention only to explicit diagnostics. Missing
// precision evidence cannot turn an older strict difference into a match.
function verdict(comparison: CheckDay['comparison'], sameAtTwoDecimals?: boolean) {
  if (comparison === 'equal') return 'exact_match'
  if (comparison === 'different') return sameAtTwoDecimals ? 'precision_match' : 'mismatch'
  return comparison
}

type CheckPoint = CheckDay & { verdict?: ReturnType<typeof verdict> }

export function channelStatus(db: DatabaseSync, asOf: string) {
  instant(asOf)
  const receipts = db.prepare(`SELECT id, provider, action, received_at AS receivedAt, outcome, calls
    FROM commercial_receipts WHERE received_at <= ? ORDER BY received_at DESC, id DESC LIMIT 100`).all(asOf)
  const channels = providers.map(provider => ({
    provider, automatic: false,
    retention: provider === 'etfirst' ? 'leads_only' : provider === 'fuyao' ? 'local_index_closes' : 'checks_only',
    ...db.prepare(`SELECT count(*) AS receipts, coalesce(sum(calls),0) AS recordedCalls, max(received_at) AS lastAttempt
      FROM commercial_receipts WHERE provider=? AND received_at<=?`).get(provider, asOf),
    pause: db.prepare(`SELECT outcome FROM commercial_receipts WHERE provider=? AND calls>0
      AND received_at <= ? AND date(received_at, '+8 hours')=date(?, '+8 hours')
      AND outcome IN ('auth','permission','rate_limited','daily_limited') ORDER BY received_at DESC LIMIT 1`)
      .get(provider, asOf, asOf)?.outcome ?? null,
  }))
  const recent = 'SELECT id FROM commercial_receipts WHERE received_at<=? ORDER BY received_at DESC,id DESC LIMIT 100'
  const dates = db.prepare(`SELECT receipt_id,metric,day,comparison,reference_id,same_at_two_decimals
    FROM commercial_check_days WHERE receipt_id IN (${recent}) ORDER BY receipt_id,metric,day`).all(asOf)
  const byCheck = new Map<string, CheckPoint[]>()
  for (const row of dates) {
    const key = row.receipt_id + ':' + row.metric
    const points = byCheck.get(key) ?? []
    const p: CheckPoint = { day: String(row.day) }
    if (row.comparison !== null) p.comparison = row.comparison as CheckDay['comparison']
    if (row.reference_id !== null) p.referenceId = Number(row.reference_id)
    if (row.same_at_two_decimals !== null) p.sameAtTwoDecimals = row.same_at_two_decimals === 1
    if (p.comparison) p.verdict = verdict(p.comparison,p.sameAtTwoDecimals)
    points.push(p)
    byCheck.set(key,points)
  }
  const checks = db.prepare(`SELECT c.receipt_id AS receiptId, r.provider, r.received_at AS receivedAt, c.metric, c.symbol,
      c.kind, c.samples, c.first_day AS firstDay, c.last_day AS lastDay, c.quote_time AS quoteTime, c.delay, c.state, c.note
    FROM commercial_checks c JOIN commercial_receipts r ON r.id=c.receipt_id
    WHERE r.id IN (${recent}) ORDER BY r.received_at DESC,r.id DESC,c.metric`).all(asOf).map(c => {
      const points = byCheck.get(c.receiptId + ':' + c.metric)
      return points ? { ...c, points } : c
    })
  return { asOf, channels, receipts, checks }
}

// Local CLI only. Reduce listing and detail records separately before merging by ID.
// Never synthesize an agency publication time from these fields.
export function newsLeads(db: DatabaseSync, asOf: string) {
  const rows = db.prepare(`WITH ranked AS (
    SELECT l.*, r.received_at, row_number() OVER (PARTITION BY l.kind, l.item_id,
      CASE WHEN r.action LIKE 'article-detail:%' THEN 1 ELSE 0 END ORDER BY r.received_at DESC,r.id DESC) AS pos
    FROM commercial_leads l JOIN commercial_receipts r ON r.id=l.receipt_id WHERE r.received_at<=?)
    SELECT kind, item_id AS id,
      coalesce(max(CASE WHEN created_at IS NOT NULL THEN nullif(title,'') END), max(nullif(title,''))) AS title,
      max(origin) AS origin, max(listed_at) AS listedAt, max(created_at) AS createdAt, max(modified_at) AS modifiedAt,
      max(anomaly_at) AS anomalyAt, max(trade_date) AS tradeDate, max(received_at) AS receivedAt
    FROM ranked WHERE pos=1 GROUP BY kind,item_id
    ORDER BY receivedAt DESC, coalesce(anomalyAt,listedAt,createdAt) DESC,item_id LIMIT 100`).all(instant(asOf))
  return { source: '南方基金 ETFirst', asOf, confirmsPublication: false, rows }
}

const dimensions = ['利率与信用', '波动率', '外汇', '商品与贵金属', '权益']
const targets = coverage.filter(c => (dimensions.includes(c.dimension) && c.frequency === '日') ||
  ['jp.jgb.10y','jp.jgb.30y','de.bond.10y','fr.bond.10y','it.bond.10y','fr.de.10y','it.de.10y'].includes(c.id))

// One trading date, never an implicit "latest" across time zones. A capability
// check is not an observation. Infer dates from endpoints only on legacy
// receipts which did not archive an exact list of days.
function dayEvidence(db: DatabaseSync, period: string, asOf: string) {
  return db.prepare(`WITH checks AS (
    SELECT c.metric,c.symbol,r.provider,c.kind,c.note,c.delay,c.first_day AS firstDay,c.last_day AS lastDay,
      c.samples,c.quote_time AS quoteTime,r.received_at AS receivedAt,
      d.comparison,d.reference_id,d.same_at_two_decimals,
      row_number() OVER (PARTITION BY c.metric,r.provider,c.kind ORDER BY r.received_at DESC,r.id DESC) AS pos
    FROM commercial_checks c JOIN commercial_receipts r ON r.id=c.receipt_id
    LEFT JOIN commercial_check_days d ON d.receipt_id=c.receipt_id AND d.metric=c.metric AND d.day=:period
    WHERE r.received_at<=:asOf AND r.outcome IN ('ok','partial') AND c.kind IN ('daily','series','snapshot','settlement')
      AND (d.day IS NOT NULL OR (c.samples>0 AND
        NOT EXISTS (SELECT 1 FROM commercial_check_days e WHERE e.receipt_id=c.receipt_id AND e.metric=c.metric)
        AND (:period IN (c.first_day,c.last_day) OR
          (:period BETWEEN c.first_day AND c.last_day AND julianday(c.last_day)-julianday(c.first_day)+1=c.samples)))))
    SELECT metric,symbol,provider,kind,note,delay,firstDay,lastDay,samples,quoteTime,receivedAt,
      comparison,reference_id AS referenceId,same_at_two_decimals AS rounded
    FROM checks WHERE pos=1 ORDER BY provider,kind`)
    .all({ asOf, period })
}

type Evidence = ReturnType<typeof dayEvidence>[number]

// Link by the vendor's observation month, independently of the original
// publisher's release date and edition. No equality or vintage is inferred.
export function pmiChecks(db: DatabaseSync, period: string, asOf: string) {
  const report = commercialPmi(period, asOf)
  const end = new Date(Date.UTC(Number(period.slice(0,4)), Number(period.slice(5)), 0)).toISOString().slice(0,10)
  const evidence = dayEvidence(db,end,asOf)
  const rows = report.rows.map(row => {
    const series = ismSeries.find(([metric]) => metric === 'candidate.' + row.id)
    const match = series && evidence.find(c => c.provider === 'wind' && c.kind === 'series' &&
      c.metric === series[0] && c.symbol === series[1])
    const vendorCheck = series && match ? {
      status: 'candidate_only', provider: 'wind', symbol: series[1], name: series[2], source: series[3],
      unit: series[4], vintage: null, periodEnd: end, receivedAt: match.receivedAt, note: match.note,
    } : null
    return { ...row, vendorCheck }
  })
  return { ...report, vendorTargets: rows.filter(r => r.vendorCheck).length, rows }
}

function currentCheck({ comparison, referenceId, rounded, ...check }: Evidence, id?: number) {
  if (comparison === null) {
    if (check.provider === 'wind' && localMetric(String(check.metric)) && check.note !== 'close_time_unverified') {
      return { ...check, note: 'legacy_comparison_unverified', verdict: 'not_compared' }
    }
    return check
  }
  // Never apply a verdict from an earlier edition to a revised local close.
  if ((referenceId !== null && referenceId !== id) || (comparison === 'missing_local' && id !== undefined)) {
    return { ...check, comparison: 'prior_version', verdict: 'prior_version', note: 'prior_version' }
  }
  return { ...check, comparison, note: comparison, verdict: verdict(comparison as CheckDay['comparison'],rounded === 1),
    ...(rounded === null ? {} : { sameAtTwoDecimals: rounded === 1 }) }
}

function supplementFor(evidence: Evidence[]) {
  return evidence.flatMap(row => {
    const meta = details.get(String(row.metric))
    return row.provider === 'wind' && meta && meta.symbol === row.symbol ? [{
      ...meta, status: meta.candidate ? 'candidate_only' : 'checked_only', receivedAt: row.receivedAt,
    }] : []
  })
}

type Calendar = ReturnType<typeof frontMonths>

// Allow the EDB continuous series and a specific delivery to coexist. The
// calendar identifies what to look for, never what the active series used.
function contractChecks(day: string, evidence: Evidence[], calendar: Calendar) {
  const checks = supplementFor(evidence)
  return calendar.products.flatMap(product => {
    const rolling = checks.find(c => c.target === product.target)
    const sample = product.target === wtiFeb.target && evidence.find(c => c.provider === 'wind' &&
      c.metric === wtiFeb.metric && c.symbol === wtiFeb.symbol && c.kind === 'settlement')
    if (!rolling && !sample) return []
    const expected = product.contracts.find(c => c.dates.includes(day))
    const excluded = product.excludedDates.find(d => d.day === day)
    return [{
      day, target: product.target, expectedContract: expected?.contract ?? null,
      expectedDelivery: expected?.deliveryMonth ?? null, excluded: excluded?.reason ?? null,
      rolling: rolling ? { symbol: rolling.symbol, basis: rolling.basis, contract: null } : null,
      specific: sample ? {
        ...wtiFeb, receivedAt: sample.receivedAt, status: 'candidate_only',
        alignment: excluded ? 'calendar_conflict' : !expected ? 'unknown' :
          expected.contract === wtiFeb.contract ? 'front_month' : 'other_month',
      } : null,
    }]
  })
}

function londonInputs(day: string, asOf: string, evidence: Evidence[]) {
  const calendar = goldCalendar(day, asOf)
  const copper = evidence.some(e => e.metric === 'metals.copper' && e.kind === 'series' &&
    e.note === 'cash_settlement_time_unverified')
  const candidate = evidence.some(e => e.provider === 'wind' && e.kind === 'series' &&
    e.metric === checkId(gold) && e.symbol === gold.symbol)
  const conflict = candidate && (calendar.status === 'no_auction' || calendar.status === 'no_pm')
  const scheduled = calendar.status === 'scheduled'
  // An explicit PM benchmark is required, even on days with an auction.
  const goldPm = scheduled && evidence.some(e => e.metric === 'metals.gold' && e.kind === 'series')
  return { ...calendar, copper, goldPm, sameDate: copper && goldPm, candidate, conflict,
    candidateSameDate: scheduled && candidate && copper }
}

export function marketDay(db: DatabaseSync, period: string, asOf: string, local = false) {
  if (!validPeriod(period) || period.length !== 10) throw new Error('invalid_market_day')
  instant(asOf)
  const evidence = dayEvidence(db, period, asOf)
  const session = db.prepare(`SELECT s.is_open FROM index_sessions s JOIN commercial_receipts r ON s.receipt_id=r.id
    WHERE s.day=? AND r.received_at<=? ORDER BY r.received_at DESC LIMIT 1`).get(period, asOf)
  const rows = targets.map(({ id, name, unit, basis, dimension, kind, status }) => {
    const fact = kind === 'direct' ? observationAt(db, id, period, asOf) : undefined
    const matched = evidence.filter(row => row.metric === id)
    const checks = matched.map(row => currentCheck(row, fact?.observation.id))
    const common = { id, name, unit, basis, dimension, checks }
    if (kind === 'derived') {
      const calc = calculate(db, id, period, asOf)
      return calc.value === null ? { ...common, value: null, status: calc.reason }
        : { ...common, value: calc.value, status: 'calculated', inputs: calc.inputs, knownAt: calc.knownAt }
    }
    if (fact) {
      const hide = !local && localMetric(id)
      return { ...common, source: fact.source.name, knownAt: fact.release.knownAt, zone: fact.release.zone,
        status: hide ? 'local_only' : 'observed', value: hide ? null : fact.observation.value }
    }
    return { ...common, value: null, status: localMetric(id) && session?.is_open === 0 ? 'closed'
      : matched.some(c => c.comparison !== 'missing_vendor') ? 'checked_only' : status === '权限受限' ? 'restricted' : 'missing' }
  })
  const calendar = frontMonths(period,period,asOf)
  return { period, asOf, alignment: 'local_trading_date', simultaneous: false, rows,
    supplementaryChecks: supplementFor(evidence), london: londonInputs(period,asOf,evidence),
    shipping: shippingCalendar(period,asOf), frontMonths: calendar,
    contractChecks: contractChecks(period,evidence,calendar) }
}

// Bound a review to a month of dates. Reading the indexed receipt history
// directly keeps old checks visible even beyond the 100-receipt dashboard.
export function validReviewRange(from: string, to: string) {
  return [from,to].every(s => validPeriod(s) && s.length === 10) &&
    from <= to && Date.parse(to) - Date.parse(from) < 31 * 86400000
}

export function marketChecks(db: DatabaseSync, from: string, to: string, asOf: string) {
  if (!validReviewRange(from,to)) throw new Error('invalid_review_range')
  instant(asOf)
  const comparisons: Array<{day: string, metric: string, verdict: string, receivedAt: string | null}> = []
  const series = [...details.values()].map(s => ({
    ...s, dates: [] as string[], latestReceipt: null as string | null,
  }))
  const london: ReturnType<typeof londonInputs>[] = []
  const shipping: ReturnType<typeof shippingCalendar> = []
  const calendar = frontMonths(from,to,asOf)
  const contracts: ReturnType<typeof contractChecks> = []
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86400000) {
    const day = new Date(t).toISOString().slice(0,10)
    const evidence = dayEvidence(db,day,asOf)
    for (const {id} of indexIndicators) {
      const fact = observationAt(db,id,day,asOf)
      const source = evidence.find(e => e.metric === id && e.provider === 'wind' && e.comparison !== null)
      if (!source && !fact) continue
      const check = source && currentCheck(source,fact?.observation.id)
      comparisons.push({day, metric:id, verdict:String(check?.verdict ?? 'not_compared'),
        receivedAt: source ? String(source.receivedAt) : null})
    }
    for (const check of supplementFor(evidence)) {
      const entry = series.find(s => s.symbol === check.symbol)!
      entry.dates.push(day)
      const receivedAt = String(check.receivedAt)
      if (!entry.latestReceipt || receivedAt > entry.latestReceipt) entry.latestReceipt = receivedAt
    }
    london.push(londonInputs(day,asOf,evidence))
    shipping.push(...shippingCalendar(day,asOf))
    contracts.push(...contractChecks(day,evidence,calendar))
  }
  const passed = comparisons.filter(c => ['exact_match','precision_match'].includes(c.verdict)).length
  return {
    from, to, asOf, source: 'Wind Alice 万得金融数据服务', retention: 'checks_only',
    indices: { reference: '同花顺金融数据 API', decimals: 2, passed, comparisons },
    series: series.filter(s => s.symbol !== gold.symbol || asOf >= goldIdentifiedAt || s.dates.length).map(s => ({ ...s,
      status: !s.dates.length ? 'not_checked' : s.candidate ? 'candidate_only' : 'checked_only' })),
    frontMonths: calendar, contractChecks: contracts, shipping, references: benchmarkReferences(asOf),
    copperGold: { zone: 'Europe/London', simultaneous: false, matchedDays: london.filter(c => c.sameDate).length,
      inputs: london.filter(c => c.copper || c.goldPm).map(({ day,copper,goldPm,sameDate }) => ({ day,copper,goldPm,sameDate })),
      candidateMatchedDays: london.filter(c => c.candidateSameDate).length,
      candidateDates: london.filter(c => c.candidateSameDate).map(c => c.day),
      calendarConflicts: london.filter(c => c.conflict).map(c => c.day), calendar: london },
  }
}
