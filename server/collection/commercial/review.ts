import type { DatabaseSync } from 'node:sqlite'
import { instant, observationAt, validPeriod } from '../../data/store.ts'
import { coverage } from '../coverage.ts'
import { calculate } from '../derived.ts'
import { indexIndicators } from './indices.ts'
import { providers } from './types.ts'

export function localMetric(id: string) {
  return indexIndicators.some(i => i.id === id)
}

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
  const checks = db.prepare(`SELECT c.receipt_id AS receiptId, r.provider, r.received_at AS receivedAt, c.metric, c.symbol,
      c.kind, c.samples, c.first_day AS firstDay, c.last_day AS lastDay, c.quote_time AS quoteTime, c.delay, c.state, c.note
    FROM commercial_checks c JOIN commercial_receipts r ON r.id=c.receipt_id
    WHERE r.id IN (SELECT id FROM commercial_receipts WHERE received_at<=? ORDER BY received_at DESC,id DESC LIMIT 100)
    ORDER BY r.received_at DESC,c.metric`).all(asOf)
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
// check is not an observation. A range with gaps proves only its two endpoints.
export function marketDay(db: DatabaseSync, period: string, asOf: string, local = false) {
  if (!validPeriod(period) || period.length !== 10) throw new Error('invalid_market_day')
  instant(asOf)
  const evidence = db.prepare(`WITH checks AS (
    SELECT c.metric,r.provider,c.kind,c.note,c.delay,c.first_day AS firstDay,c.last_day AS lastDay,
      c.samples,c.quote_time AS quoteTime,r.received_at AS receivedAt,
      row_number() OVER (PARTITION BY c.metric,r.provider,c.kind ORDER BY r.received_at DESC) AS pos
    FROM commercial_checks c JOIN commercial_receipts r ON r.id=c.receipt_id
    WHERE r.received_at<=? AND r.outcome IN ('ok','partial') AND c.kind IN ('daily','series','snapshot')
      AND c.samples>0 AND (? IN (c.first_day, c.last_day) OR
        (? BETWEEN c.first_day AND c.last_day AND julianday(c.last_day)-julianday(c.first_day)+1=c.samples)))
    SELECT metric,provider,kind,note,delay,firstDay,lastDay,samples,quoteTime,receivedAt
    FROM checks WHERE pos=1 ORDER BY provider,kind`)
    .all(asOf, period, period)
  const session = db.prepare(`SELECT s.is_open FROM index_sessions s JOIN commercial_receipts r ON s.receipt_id=r.id
    WHERE s.day=? AND r.received_at<=? ORDER BY r.received_at DESC LIMIT 1`).get(period, asOf)
  const rows = targets.map(({ id, name, unit, basis, dimension, kind, status }) => {
    const checks = evidence.filter(row => row.metric === id)
    const common = { id, name, unit, basis, dimension, checks }
    if (kind === 'derived') {
      const calc = calculate(db, id, period, asOf)
      return calc.value === null ? { ...common, value: null, status: calc.reason }
        : { ...common, value: calc.value, status: 'calculated', inputs: calc.inputs, knownAt: calc.knownAt }
    }
    const fact = observationAt(db, id, period, asOf)
    if (fact) {
      const hide = !local && localMetric(id)
      return { ...common, source: fact.source.name, knownAt: fact.release.knownAt, zone: fact.release.zone,
        status: hide ? 'local_only' : 'observed', value: hide ? null : fact.observation.value }
    }
    return { ...common, value: null, status: localMetric(id) && session?.is_open === 0 ? 'closed'
      : checks.length ? 'checked_only' : status === '权限受限' ? 'restricted' : 'missing' }
  })
  return { period, asOf, alignment: 'local_trading_date', simultaneous: false, rows }
}
