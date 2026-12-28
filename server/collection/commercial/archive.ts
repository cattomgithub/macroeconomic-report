import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { dataset, transaction } from '../../db.ts'
import { instant, observationAt, validPeriod } from '../../data/store.ts'
import { appendEdition } from '../pipeline.ts'
import type { IndexBatch } from './fuyao.ts'
import { equitySymbols, indexIndicators, indexLocator, indexUrl } from './indices.ts'
import { leadLabel, validEtfirst } from './etfirst.ts'
import { validWindAction, validWindCheck, windSeriesCount } from './wind.ts'
import { validFutuCheck } from './futu.ts'
import { outcomes, providers, type Check, type Receipt } from './types.ts'

export type Batch = IndexBatch | { receipt: Receipt, rows?: never, days?: never }

function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new Error('invalid_commercial_record')
}

function date(d: string) { return validPeriod(d) && d.length === 10 }

// Only approved fields enter the replay identity. A second read with a different
// capture time can be a new version. The very same receipt cannot change.
function fingerprint({ receipt, days, rows }: Batch) {
  const columns = ['provider','action','receivedAt','outcome','calls','checks','leads','metric','symbol',
    'kind','count','first','last','at','state','note','delay','id','title','origin','listedAt','createdAt',
    'modifiedAt','anomalyAt','tradeDate','family','period','vintage','sourceId','url','locator','zone',
    'plannedAt','releasedAt','firstSeenAt','knownAt','timeBasis','observations','indicatorId','value','previous','before',
    'points','day','comparison','referenceId','sameAtTwoDecimals']
  return createHash('sha256').update(JSON.stringify([receipt, days, rows], columns)).digest('hex')
}

// Validate before computing the replay fingerprint. Neither a new receipt nor
// a replay can smuggle vendor fields into the identity of a comparison.
function validateWindDays(db: DatabaseSync, c: Check, r: Receipt, from: string, to: string) {
  requireValid(Object.keys(c).every(k => ['metric','symbol','kind','count','first','last','delay','note','points'].includes(k)))
  if (c.points === undefined) {
    // Old receipts carry the verified range only.
    requireValid(c.first && c.last && c.first >= from && c.last <= to)
    return
  }
  const points = c.points
  requireValid(Array.isArray(points) && points.length > 0 && points.length <= 7)
  // A direct adapter call without a reference can verify availability only.
  // Unlike a comparison receipt, it cannot assert any match or attach a version.
  const compare = indexIndicators.some(i => i.id === c.metric) && c.note !== 'close_time_unverified'
  for (const [i, point] of points.entries()) {
    requireValid(point && Object.keys(point).every(k => ['day','comparison','referenceId','sameAtTwoDecimals'].includes(k)) &&
      date(point.day) && point.day >= from && point.day <= to && (!i || points[i-1].day < point.day))
    requireValid(point.sameAtTwoDecimals === undefined ||
      (point.comparison === 'different' && typeof point.sameAtTwoDecimals === 'boolean'))
    if (!compare) requireValid(point.comparison === undefined && point.referenceId === undefined)
    else if (point.comparison !== 'equal' && !point.sameAtTwoDecimals) requireValid(r.outcome === 'partial')
  }
  const sampled = points.filter(p => p.comparison !== 'missing_vendor')
  requireValid(c.count === sampled.length && c.first === sampled[0]?.day && c.last === sampled.at(-1)?.day)
  if (!compare) return

  // Include every local day in the requested interval, even if a supplier
  // omitted a bar. Bind comparisons to the version available at capture.
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86400000) {
    const day = new Date(t).toISOString().slice(0,10)
    const point = points.find(p => p.day === day)
    const fact = observationAt(db, c.metric, day, r.receivedAt)
    if (fact) {
      requireValid(fact.release.sourceId === 'fuyao' && point?.referenceId === fact.observation.id &&
        (point.comparison === 'equal' || point.comparison === 'different' || point.comparison === 'missing_vendor'))
    } else if (point) {
      requireValid(point.comparison === 'missing_local' && point.referenceId === undefined)
    }
  }
}

// Numeric vendor data has exactly one path to observations. Match the verified
// pair, source and calendar again here, even if a worker replays a saved batch.
function saveIndices(db: DatabaseSync, id: number, batch: Batch) {
  const { receipt: r, rows, days } = batch
  requireValid(r.provider === 'fuyao' && rows && days && r.action.startsWith('daily:'))
  const [, from, to, ...extra] = r.action.split(':')
  requireValid(!extra.length && date(from) && date(to) && from <= to &&
    from.slice(0, 7) === to.slice(0, 7) && Date.parse(to) - Date.parse(from) < 7 * 86400000 &&
    r.receivedAt >= new Date(Date.parse(to + 'T00:00:00+08:00') + 86400000).toISOString())
  requireValid(days.every((p, i) => date(p) && p >= from && p <= to && (!i || days[i - 1] < p)))
  if (r.outcome === 'empty') requireValid(!days.length && !rows.length && r.calls === 1)
  else requireValid(days.length && r.calls === 2 && (r.outcome === 'ok' ? rows.length === days.length : !rows.length))
  const insert = db.prepare('INSERT INTO index_sessions (receipt_id, day, is_open) VALUES (?,?,?)')
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86400000) {
    const period = new Date(t).toISOString().slice(0, 10)
    const open = days.includes(period)
    // A later confirmed trading day can correct an earlier empty calendar.
    // A contradictory closure cannot silently retract prices already on file.
    if (!open && db.prepare("SELECT 1 FROM releases WHERE family='CN-INDICES' AND period=?").get(period)) {
      throw new Error('conflicting_calendar')
    }
    insert.run(id, period, Number(open))
  }
  let inserted = 0
  for (const [i, row] of rows.entries()) {
    requireValid(row.period === days[i] && row.sourceId === 'fuyao' && row.family === 'CN-INDICES' &&
      row.url === indexUrl && row.locator === indexLocator &&
      row.vintage === 'daily' && row.timeBasis === 'retrieval' && row.zone === 'Asia/Shanghai' &&
      row.knownAt === r.receivedAt && row.firstSeenAt === r.receivedAt && !row.releasedAt && !row.plannedAt &&
      row.observations.length === 2 && r.checks?.length === 2)
    for (const [symbol, metric] of Object.entries(equitySymbols)) {
      const check = r.checks.find(c => c.metric === metric && c.symbol === symbol)
      const bar = row.observations.find(o => o.indicatorId === metric)
      requireValid(check?.kind === 'daily' && check.count === days.length && check.first === days[0] &&
        check.last === days.at(-1) && bar && bar.period === row.period && Number.isFinite(bar.value) &&
        bar.value > 0 && bar.before === null && bar.previous === null)
    }
    if (appendEdition(db, row) !== null) inserted++
  }
  return inserted
}

export function archiveBatch(db: DatabaseSync, batch: Batch) {
  if (dataset(db) !== 'live') throw new Error('live_database_required')
  const { receipt: r } = batch
  const checks = r.checks ?? [], leads = r.leads ?? []
  requireValid(providers.includes(r.provider) && outcomes.includes(r.outcome) &&
    /^[a-z][a-z0-9:._-]{0,95}$/.test(r.action) && instant(r.receivedAt) <= new Date().toISOString() &&
    Number.isInteger(r.calls) && r.calls >= 0 && r.calls <= (r.provider === 'fuyao' ? 2 : 1))
  requireValid(r.provider === 'etfirst' ? !checks.length && leads.length <= 20 : !leads.length && checks.length <= 10)
  const [action, target, end, group] = r.action.split(':')
  if (r.provider === 'etfirst') requireValid(validEtfirst(r.action.split(':')))
  if (r.provider === 'wind') {
    requireValid(validWindAction(r.action.split(':')) && end < r.receivedAt.slice(0, 10) &&
      Object.keys(r).every(k => ['provider','action','receivedAt','outcome','calls','checks','leads'].includes(k)))
    if (checks.length) requireValid(r.calls === 1 && ['ok','partial'].includes(r.outcome))
    if (r.outcome === 'ok') requireValid(checks.length === windSeriesCount(action,group) &&
      checks.every(c => c.count > 0 && c.note !== 'sample_differs_from_local_closes' &&
        (group !== 'ism' || (c.first === target && c.last === end))))
  } else if (r.provider !== 'futu') requireValid(checks.every(c => c.points === undefined))
  if (r.provider === 'futu') {
    requireValid(['state','daily','snapshot','permission'].includes(action) && r.action.split(':').length <= 2 &&
      Object.keys(r).every(k => ['provider','action','receivedAt','outcome','calls','checks'].includes(k)))
    if (checks.length) requireValid(r.calls === 1 && checks.every(c =>
      validFutuCheck(c,action,[target ?? c.metric],r.receivedAt,r.outcome)))
    if (checks.some(c => c.points !== undefined)) {
      requireValid(action === 'daily' && !!target && checks.length === 1)
    }
  }
  const localDay = new Date(Date.parse(r.receivedAt) + 9 * 3600000).toISOString().slice(0,10)
  const numeric = r.provider === 'fuyao' && ['ok', 'empty', 'partial'].includes(r.outcome)
  if (!numeric) requireValid(!batch.rows?.length && !batch.days?.length)
  if (r.outcome === 'ok' || r.outcome === 'partial') requireValid(r.calls && (checks.length || leads.length))
  return transaction(db, () => {
    if (r.provider === 'wind') {
      for (const c of checks) {
        validateWindDays(db, c, r, target, end)
        requireValid(validWindCheck(c, group, action))
      }
    }
    const key = [r.provider, r.action, r.receivedAt] as const
    const digest = fingerprint(batch)
    const old = db.prepare('SELECT id, fingerprint FROM commercial_receipts WHERE provider=? AND action=? AND received_at=?').get(...key)
    if (old) {
      if (old.fingerprint !== digest) throw new Error('conflicting_replay')
      return { id: Number(old.id), inserted: 0, unchanged: batch.rows?.length ?? 0, repeated: true }
    }
    const id = Number(db.prepare(`INSERT INTO commercial_receipts
      (provider,action,received_at,outcome,calls,fingerprint) VALUES (?,?,?,?,?,?)`).run(...key, r.outcome, r.calls, digest).lastInsertRowid)
    const addCheck = db.prepare(`INSERT INTO commercial_checks
      (receipt_id,metric,symbol,kind,samples,first_day,last_day,quote_time,delay,state,note) VALUES (?,?,?,?,?,?,?,?,?,?,?)`)
    const addDay = db.prepare(`INSERT INTO commercial_check_days
      (receipt_id,metric,day,comparison,reference_id,same_at_two_decimals) VALUES (?,?,?,?,?,?)`)
    for (const c of checks) {
      requireValid(/^[a-z][a-z0-9_.]{1,48}$/.test(c.metric) && /^[A-Z0-9.]{1,20}$/.test(c.symbol) &&
        Number.isInteger(c.count) && c.count >= 0 && c.count <= 7 && (!c.at || instant(c.at) <= r.receivedAt) &&
        (!c.state || /^[A-Z0-9_]{1,32}$/.test(c.state)) && (!c.note || /^[a-z_]{1,64}$/.test(c.note)) &&
        ((!c.first && !c.last) || (c.first && c.last && date(c.first) && date(c.last) && c.first <= c.last &&
          c.last <= localDay && c.count > 0 && c.count <= 1 + (Date.parse(c.last) - Date.parse(c.first)) / 86400000)))
      if (r.provider === 'fuyao') requireValid(c.kind === 'daily' && Object.entries(equitySymbols)
        .some(([symbol,id]) => c.symbol === symbol && c.metric === id) && !c.state && !c.at &&
        ['calendar_matched','missing_sessions','missing_symbol'].includes(c.note ?? ''))
      addCheck.run(id, c.metric, c.symbol, c.kind, c.count, c.first ?? null, c.last ?? null,
        c.at ?? null, c.delay ?? null, c.state ?? null, c.note ?? null)
      for (const p of c.points ?? []) addDay.run(id, c.metric, p.day, p.comparison ?? null, p.referenceId ?? null,
        p.sameAtTwoDecimals === undefined ? null : Number(p.sameAtTwoDecimals))
    }
    const addLead = db.prepare(`INSERT INTO commercial_leads
      (receipt_id,kind,item_id,title,origin,listed_at,created_at,modified_at,anomaly_at,trade_date)
      VALUES (?,?,?,?,?,?,?,?,?,?)`)
    for (const item of leads) {
      requireValid(/^[1-9]\d{0,18}$/.test(item.id) && leadLabel(item.title,120) === item.title &&
        (!item.origin || leadLabel(item.origin,64) === item.origin) &&
        (action !== 'article-detail' || item.id === target) &&
        item.kind === (action === 'macro-list' ? 'topic' : action === 'flash-focus' ? 'flash' : 'article') &&
        (!item.tradeDate || date(item.tradeDate)) && [item.listedAt, item.createdAt, item.modifiedAt, item.anomalyAt]
          .every(t => t === undefined || instant(t) <= r.receivedAt))
      addLead.run(id, item.kind, item.id, item.title, item.origin ?? null, item.listedAt ?? null,
        item.createdAt ?? null, item.modifiedAt ?? null, item.anomalyAt ?? null, item.tradeDate ?? null)
    }
    const inserted = numeric ? saveIndices(db, id, batch) : 0
    return { id, inserted, unchanged: (batch.rows?.length ?? 0) - inserted, repeated: false }
  })
}
