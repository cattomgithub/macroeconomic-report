import type { DatabaseSync } from 'node:sqlite'
import { dataset, transaction } from '../db.ts'
import { claim, complete, enqueue, fail } from '../jobs.ts'
import { latestEdition, missingSince, recordRelease, validPeriod } from '../data/store.ts'
import type { Release } from '../data/types.ts'
import { appliesInMonth, catalog } from './catalog.ts'
import { fedDates } from './fed.ts'
import { claimsDates, isClaimsSuspended } from './claims.ts'
import { gdpNowArchiveUrl, gdpNowCommentaryUrl } from './gdpNow.ts'
import { archiveCalculation, calculate, definitions } from './derived.ts'
import { feedFamilies, quarterly, type Feed } from './feeds.ts'
import { missingEditions } from './historyEditions.ts'
import { sessions } from './historySessions.ts'
export type { Feed } from './feeds.ts'

type Issue = { period: string, indicatorId?: string, code: string, detectedAt?: string }
type Summary = {
  status: 'ok' | 'partial' | 'pending' | 'failed' | 'skipped'
  inserted: number, unchanged: number, issues: Issue[]
}

// A monthly file is fetched more than once. Ignore a fresh read time or a
// dataset-wide Eurostat update when the cell values and status flags are unchanged.
export function appendEdition(db: DatabaseSync, row: Release) {
  const last = db.prepare(`SELECT id, locator, known_at, released_at, source_id, url FROM releases WHERE family = ? AND period = ?
    AND (vintage = ? OR vintage GLOB ? OR vintage GLOB ?) ORDER BY known_at DESC, id DESC LIMIT 1`)
    .get(row.family, row.period, row.vintage, row.vintage + '.v[0-9]*', row.vintage + '.add[0-9]*')
  if (!last) return recordRelease(db, row)
  const old = db.prepare('SELECT indicator_id, period, scope, value, previous, before FROM observations WHERE release_id = ?').all(last.id)
  const prior = new Map(old.map(o => [o.indicator_id + '/' + o.period + '/' + o.scope, o]))
  const lookup = (o: Release['observations'][number]) => prior.get(o.indicatorId + '/' + o.period + '/' + (o.scope ?? ''))
  // The Atlanta Fed prints one decimal in commentary. A workbook for the
  // same model date retains more digits. Never round two workbook updates.
  if (row.family === 'US-GDPNOW' && row.sourceId === 'atlanta-fed' && last.source_id === row.sourceId &&
      /^model\.\d{4}-\d\d-\d\d$/.test(row.vintage) && row.url !== last.url &&
      [row.url,last.url].every(url=>url===gdpNowArchiveUrl || url===gdpNowCommentaryUrl) &&
      old.length === 1 && row.observations.length === 1) {
    const point = row.observations[0], previous = lookup(point)
    if (point.indicatorId === 'us.gdpnow' && point.period === row.period && typeof previous?.value === 'number') {
      const [exact, printed] = row.url === gdpNowArchiveUrl ? [point.value,previous.value] : [previous.value,point.value]
      if (Number(exact.toFixed(1)) === printed &&
          !missingSince(db, point.indicatorId, row.period, String(last.known_at), row.knownAt)) return null
    }
  }
  const same = old.length === row.observations.length && row.observations.every(o => {
    const stored = lookup(o)
    return stored?.value === o.value && stored.previous === o.previous &&
      (row.timeBasis === 'retrieval' || stored.before === o.before)
  })
  const locator = (s: string) => s.split('，数据集更新于 ')[0]
  if (same && locator(String(last.locator)) === locator(row.locator) &&
    !row.observations.some(o => missingSince(db, o.indicatorId, row.period, String(last.known_at), row.knownAt))) return null
  // The same dated publication may gain a supporting table. Only extend a
  // strict subset, preserving every earlier figure and the identity of the release.
  const supplement = ['US-GDP', 'US-NFP', 'US-CPI'].includes(row.family) && row.releasedAt !== null &&
    last.source_id === row.sourceId && last.url === row.url && last.released_at === row.releasedAt &&
    (old.length < row.observations.length || row.observations.some(o => lookup(o)?.previous === null && o.previous !== null))
    && old.every(o => row.observations.some(next =>
      next.indicatorId === o.indicator_id && next.period === o.period && o.scope === (next.scope ?? '') && next.value === o.value
      && next.before === o.before && (o.previous === null || next.previous === o.previous)))
  if ((!supplement && row.timeBasis !== 'retrieval') || row.knownAt <= String(last.known_at)) throw new Error('conflicting_replay')
  return recordRelease(db, {
    ...row, vintage: row.vintage + (supplement ? '.add' : '.v') + Date.parse(row.knownAt),
    observations: row.observations.map(o => {
      const before = lookup(o)?.value
      return { ...o, before: typeof before === 'number' && before !== o.value ? before : o.before }
    }),
  })
}

function checkClaimsTable(row: Release) {
  const national = row.vintage === 'current' && row.timeBasis === 'retrieval' &&
    row.url === 'https://oui.doleta.gov/unemploy/wkclaims/report.asp' && row.releasedAt === null
  const dated = row.vintage === 'historical.2025-11-20' &&
    row.url === 'https://oui.doleta.gov/press/2025/112025.pdf' && row.releasedAt === '2025-11-20T13:30:00.000Z'
  if ((!national && !dated) || row.sourceId !== 'dol' || row.observations.length !== 2 ||
    row.plannedAt !== null || row.knownAt < '2025-11-20T13:30:00.000Z') throw new Error('check_manually')
}

function checkPriorPeriods(row: Release, history: boolean) {
  if (row.family === 'US-CLAIMS') {
    const table = isClaimsSuspended(row.period)
    if (table && history) checkClaimsTable(row)
    else if (table || row.vintage !== 'initial') throw new Error('check_manually')
    for (const [id, lag] of [['us.claims.initial', 0], ['us.claims.continuing', 7]] as const) {
      const series = row.observations.filter(o => o.indicatorId === id)
      const point = (days: number) => series.find(o => Date.parse(row.period) - Date.parse(o.period) === days * 86400000)
      const current = point(lag), prior = point(lag + 7)
      if (table) {
        if (!current || series.length !== 1 || current.before !== null || current.previous !== null ||
          !Number.isSafeInteger(current.value) || current.value < 0) throw new Error('check_manually')
      } else if (!current || !prior || series.length !== 2 || current.before !== null || prior.value !== current.previous) {
        throw new Error('check_manually')
      }
    }
  }
  if (row.family === 'US-NFP') {
    const series = row.observations.filter(o => o.indicatorId === 'us.payrolls.change')
    const point = (lag: number) => {
      const month = new Date(Date.UTC(+row.period.slice(0,4), +row.period.slice(5) - 1 - lag, 1))
      return series.find(o => o.period === month.toISOString().slice(0, 7))
    }
    if (!point(0) || series.length !== 3 || !point(1) || !point(2) || point(0)?.previous !== point(1)?.value) {
      throw new Error('check_manually')
    }
  }
}

function ingest(db: DatabaseSync, feed: Feed, target: string, rows: Release[], history: boolean, added: number[]): Summary {
  if (!rows.length) return { status: 'pending', inserted: 0, unchanged: 0, issues: [{ period: target, code: 'no_data' }] }
  const expected = feed === 'china' ? ['cn.cpi.yoy','cn.ppi.yoy','cn.m1.yoy','cn.m2.yoy']
    : catalog.filter(i => feedFamilies[feed].includes(i.family) &&
      (i.frequency === '季' || i.family === 'US-GDPNOW') === quarterly(feed)).map(i => i.id)
  const periods = new Map<string, Set<string>>()
  const unique = new Set<string>()
  let inserted = 0
  const published = new Map<string, Release>()
  for (const row of rows) {
    const identity = row.family + ':' + row.period
    const key = identity + ':' + row.vintage
    if (!feedFamilies[feed].includes(row.family) || unique.has(key) || row.period.slice(0, 7) !== target
      || !row.observations.length || (row.vintage === 'indexed' && dataset(db) !== 'replay')) {
      throw new Error('check_manually')
    }
    unique.add(key)
    checkPriorPeriods(row,history)
    const keys = new Set<string>()
    for (const o of row.observations) {
      const obs = o.indicatorId + '/' + o.period + '/' + (o.scope ?? '')
      if (keys.has(obs) || !Number.isFinite(o.value) || !expected.includes(o.indicatorId)) throw new Error('check_manually')
      keys.add(obs)
      if (o.period !== row.period && !(feed === 'nfp' && o.indicatorId === 'us.payrolls.change' && o.before !== null)
        && feed !== 'claims') throw new Error('check_manually')
    }
    const id = appendEdition(db, row)
    if (id !== null) {
      added.push(id)
      inserted++
    }
    // A partial earlier edition fetched later must not retract fields from
    // the latest official edition. Account for all prior batches in the database.
    published.set(identity, row)
  }
  for (const row of published.values()) {
    const actual = periods.get(row.period) ?? new Set<string>()
    const head = latestEdition(db, row.family, row.period)!
    const cells = db.prepare('SELECT indicator_id, period FROM observations WHERE release_id=?').all(head.id)
    for (const cell of cells) {
      if (cell.period === row.period || (feed === 'claims' && cell.indicator_id === 'us.claims.continuing' &&
        Date.parse(row.period) - Date.parse(String(cell.period)) === 7 * 86400000)) actual.add(String(cell.indicator_id))
    }
    periods.set(row.period, actual)
  }

  const issues: Issue[] = []
  if (history && (feed === 'hicp' || feed === 'eu-prices') && !rows.some(row=>row.vintage==='current.ea')) {
    issues.push({period:target,code:'missing_current'})
  }
  if ((feed === 'fed' || feed === 'claims') && dataset(db) === 'live') {
    for (const period of feed === 'fed' ? fedDates(target) : claimsDates(target)) {
      if (!periods.has(period)) issues.push({ period, code: 'missing_week' })
      else if (history && feed === 'claims' && isClaimsSuspended(period)) {
        const versions = rows.filter(r=>r.period===period).map(r=>r.vintage)
        if (!versions.includes('current')) issues.push({period,code:'missing_current'})
        if (!versions.includes('historical.2025-11-20')) issues.push({period,code:'missing_archive'})
      }
    }
  }
  const cutoff = new Date().toISOString()
  if (history && dataset(db) === 'live') {
    for (const edition of missingEditions(db,feed,target,cutoff)) {
      issues.push({period:target, code:'missing_edition_' + edition.toLowerCase().replaceAll(/[.-]/g,'_')})
    }
  }
  if (history && dataset(db) === 'live' && !quarterly(feed)) {
    // Entirely absent dates have no row to trigger the per-cell check
    // below. Do not revoke an older observation on an incomplete download.
    for (const family of feedFamilies[feed]) {
      const calendar = sessions(db,family,target,cutoff)
      if (!calendar) continue
      const ids = catalog.filter(i=>i.family===family).map(i=>i.id)
      for (const period of calendar.expected) {
        if (!periods.has(period)) for (const indicatorId of ids) issues.push({period,indicatorId,code:'missing_session'})
      }
      for (const period of calendar.closed) {
        for (const indicatorId of ids) if (periods.get(period)?.has(indicatorId)) {
          issues.push({period,indicatorId,code:'calendar_conflict'})
        }
      }
    }
  }
  for (const [period, actual] of periods) {
    for (const indicatorId of expected) {
      if (!appliesInMonth(indicatorId,period)) continue
      if (!actual.has(indicatorId)) {
        const detectedAt = rows.filter(r => r.period === period).map(r => r.knownAt).sort().at(-1)
        const absentPeriod = indicatorId === 'us.claims.continuing'
          ? new Date(Date.parse(period) - 7 * 86400000).toISOString().slice(0, 10) : period
        issues.push({ period: absentPeriod, indicatorId, code: 'missing_observation', detectedAt })
      }
    }
    for (const id of actual) {
      const survey = db.prepare("SELECT 1 FROM forecasts WHERE indicator_id=? AND period=? AND kind='survey'").get(id, period)
      if (survey) archiveCalculation(db, calculate(db, 'surprise.' + id, period, cutoff))
    }
    for (const [metric, def] of Object.entries(definitions)) {
      if (!def.inputs.some(id => actual.has(id))) continue
      if (def.inputs.some(id => expected.includes(id) && !actual.has(id))) continue
      const calc = calculate(db, metric, period, cutoff)
      if (calc.value === null) {
        if (calc.reason !== 'missing_input') issues.push({ period, indicatorId: metric, code: calc.reason })
      } else archiveCalculation(db, calc)
    }
  }
  return { status: issues.length ? 'partial' : 'ok', inserted, unchanged: rows.length - inserted, issues }
}

export async function collectBatch(db: DatabaseSync, feed: Feed, target: string, slot: string,
  read: () => Promise<Release[]>, verifyWorker?: () => void): Promise<Summary> {
  if (!validPeriod(target) || target.length !== 7 || quarterly(feed) !== target.includes('Q')) {
    throw new Error('invalid_target')
  }
  const key = ['collect', feed, target, slot].join(':')
  enqueue(db, { key, kind: 'collect' })
  const lease = claim(db, key, { worker: 'collection', leaseMs: 300_000 })
  if (!lease) {
    const prior = db.prepare(`SELECT status, code FROM collection_runs LEFT JOIN quality_issues USING(job_key, attempt)
      WHERE job_key = ? ORDER BY attempt DESC LIMIT 1`).get(key)
    return { status: 'skipped', inserted: 0, unchanged: 0,
      issues: prior?.code ? [{ period: target, code: String(prior.code) }] : [] }
  }
  const log = (result: Summary) => {
    db.prepare(`INSERT INTO collection_runs
      (job_key, attempt, feed, target, completed_at, status, inserted, unchanged) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(key, lease.attempt, feed, target, new Date().toISOString(), result.status, result.inserted, result.unchanged)
    for (const issue of result.issues) {
      db.prepare(`INSERT INTO quality_issues (job_key, attempt, period, indicator_id, code, detected_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(key, lease.attempt, issue.period, issue.indicatorId ?? null, issue.code, issue.detectedAt ?? new Date().toISOString())
    }
    return result
  }
  try {
    const rows = await read() // No network waits in SQLite transactions.
    return transaction(db, () => {
      verifyWorker?.()
      const added: number[] = []
      const summary = ingest(db, feed, target, rows, slot.endsWith(':history'), added)
      complete(db, lease)
      log(summary)
      // Commit the inbox in the same transaction. Manual probes, historical
      // backfills, commercial data and a migrated archive cannot trigger news.
      if (added.length && /^\d{4}-\d\d-\d\d:scheduled:\d{4}(:day|:calendar:\d+)?$/.test(slot)) {
        const send = db.prepare('INSERT INTO monitor_inputs(release_id,job_key,attempt) VALUES(?,?,?)')
        for (const id of added) send.run(id, key, lease.attempt)
      }
      return summary
    })
  } catch (e) {
    const message = e instanceof Error ? e.message : ''
    if (message === 'lease_lost' || message === 'collector_lease_lost') throw e
    const code = /^(http_\d{3}|read_failed|not_due|combined_period|no_current_operation|time_unconfirmed|access_pending|pdf_unavailable|check_manually|conflicting_replay|indicator_mismatch|invalid_observation)$/
      .test(message) ? message : 'collection_failed'
    return transaction(db, () => {
      verifyWorker?.()
      fail(db, lease, { code, retryable: /^(read_failed|http_5\d\d)$/.test(code) })
      return log({ status: ['not_due', 'access_pending', 'time_unconfirmed', 'combined_period', 'no_current_operation', 'http_404'].includes(code) ? 'pending' : 'failed',
        inserted: 0, unchanged: 0, issues: [{ period: target, code }] })
    })
  }
}

export function recentQuality(db: DatabaseSync) {
  return db.prepare(`SELECT r.feed, r.target, r.completed_at AS completedAt, r.status, r.inserted, r.unchanged,
    r.attempt, q.period, q.indicator_id AS indicatorId, q.code
    FROM collection_runs r LEFT JOIN quality_issues q USING(job_key, attempt)
    ORDER BY r.completed_at DESC, q.id DESC LIMIT 100`).all()
}
