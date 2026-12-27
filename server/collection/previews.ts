import type { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { difference } from '../../scripts/phase-1/pmi-expectation.mjs'
import { timestamp } from '../../scripts/phase-1/wind-calendar.mjs'
import { macroIds } from '../../scripts/phase-1/futunn.mjs'
import { transaction } from '../db.ts'
import { forecastDeadline, forecastsAt, isOriginal, instant, observationAt, recordForecast, registerDictionary, validPeriod } from '../data/store.ts'
import type { Forecast } from '../data/types.ts'
import { pmiForecasts } from '../data/pmi.ts'
import { blsCalendar } from './blsCalendar.ts'
import { catalog } from './catalog.ts'
import { pmiPlannedAt } from './nbs.ts'

const series: Record<string, [string, number]> = {
  G0000070: ['us.payrolls.change', 75], G0000032: ['us.cpi.mom', 230], G0000027: ['us.cpi.yoy', 234],
  G0000034: ['us.core_cpi.mom', 233], G0000029: ['us.core_cpi.yoy', 232],
}

type Calendar = {
  kind: string, result: string, primary: string, country: string, date: string, receivedAt: string, provenance: string
  rows: {
    edbIndexCode: string, publishDate: string, publishDateTime: string, dataDate: string, country: string,
    source: string, frequency: string, unit: string, present: number | null, forecast: number | null, previous: number | null
  }[]
  crossCheck?: {
    source: string, truncated?: boolean,
    rows: {
      edbIndexCode: string, result: string, gaps: string[], dataDate: string, publishDateTime: string,
      beforeEvent: { wind: boolean, futunn: boolean },
      fields: Record<string, { wind: number | null, futunn: number | null }>,
      futunn: { eventAt: string, dataDate: string, unit: string, receivedAt: string, evidence: {
        indicatorId: number, periodSource: string, unitSource: string, forecastConflict?: boolean,
        detail?: string, schedule?: string, raw?: { dataDate: string | null, unit: string | null },
        hot?: { observedAt: string, unit: string },
        history?: { observedAt: string, dataDate: string, indicatorId: number, unitType: string }
      } }
    }[]
  }
}

type Reading = Omit<Forecast, 'value'> & {
  previous: number | null, value: number | null, status: 'observed' | 'empty' | 'unverified' | 'conflict'
}
function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('invalid_preview')
}

function scale(value: number | null, factor: number) {
  if (value === null) return null
  check(Number.isFinite(value))
  const scaled = value * factor
  if (factor === 1) return value
  check(Number.isSafeInteger(Math.round(scaled)) && Math.abs(Math.round(scaled) - scaled) < 1e-6)
  return Math.round(scaled)
}

function usReadings(record: Calendar, now: string): Reading[] {
  check(['nfp', 'cpi'].includes(record.kind) && record.country === '美国' && record.primary === 'wind'
    && record.provenance === 'wind_mcp_via_ssh' && record.result === 'matched' && Array.isArray(record.rows))
  const nfp = record.kind === 'nfp'
  const family = nfp ? 'US-NFP' : 'US-CPI'
  const plan = blsCalendar.find(e => e.family === family && e.date === record.date)
  check(plan?.plannedAt && plan.timeSource)
  const { period, plannedAt } = plan
  const capturedAt = instant(record.receivedAt)
  check(capturedAt <= now && capturedAt < plannedAt)
  const rows: Reading[] = []
  const seen = new Set<string>()
  for (const row of record.rows) {
    const code = row.edbIndexCode
    check(Object.hasOwn(series, code) && (code === 'G0000070') === nfp && !seen.has(code))
    seen.add(code)
    const [indicatorId, futuId] = series[code]
    check(row.country === '美国' && row.source === '美国劳工部' && row.frequency === '月'
      && row.unit === (nfp ? '千人' : '%') && row.present === null && row.dataDate === period
      && row.publishDate === record.date && timestamp(row.publishDateTime) === Date.parse(plannedAt))
    const common = { family, indicatorId, period, plannedAt, kind: 'vendor' as const, surveyCutoff: null }
    rows.push({ ...common, sourceId: 'wind', series: code, capturedAt, previous: scale(row.previous, nfp ? 1000 : 1),
      status: row.forecast === null ? 'empty' : 'observed', value: scale(row.forecast, nfp ? 1000 : 1),
      details: { originalUnit: row.unit, originalValue: row.forecast, calendar: plan.timeSource } })

    // A failed or inconsistent secondary source must never erase a valid primary reading.
    const cross = record.crossCheck
    if (cross?.source !== 'futunn' || !Array.isArray(cross.rows)) continue
    const matches = cross.rows.filter(x => x?.edbIndexCode === code)
    const peer = matches[0]
    if (matches.length !== 1 || !peer?.futunn) continue
    const f = peer.futunn, proof = f.evidence
    if (!Number.isFinite(timestamp(f.receivedAt))) continue
    const times = [f.receivedAt, proof?.hot?.observedAt, proof?.history?.observedAt].filter(t => t !== undefined)
    if (times.some(t => !Number.isFinite(timestamp(t)) || timestamp(t) > Date.parse(now)
      || timestamp(t) >= Date.parse(plannedAt) || timestamp(t) < timestamp(f.receivedAt))) continue
    const historyId = macroIds[code as keyof typeof macroIds]
    const historyValid = !proof?.history || (proof.history.dataDate === period && !!proof.history.observedAt &&
      !!historyId && proof.history.indicatorId === historyId && proof.history.unitType === (nfp ? 'VALUE' : 'PERCENT'))
    const validPeriodEvidence = (proof?.periodSource === 'bls_schedule' && proof.schedule === plan.timeSource)
      || (proof?.periodSource === 'search' && proof.raw?.dataDate === period)
      || (proof?.periodSource === 'futunn_macro_history' && proof.history?.dataDate === period)
    const validUnitEvidence = (proof?.unitSource === 'futunn_detail'
      && proof.detail === 'https://news.futunn.com/new-calendar/detail?indicatorId=' + futuId)
      || (proof?.unitSource === 'search' && proof.raw?.unit === f.unit)
      || (proof?.unitSource === 'futunn_hot' && proof.hot?.unit === f.unit && !!proof.hot.observedAt)
    const verified = historyValid && validPeriodEvidence && validUnitEvidence && !cross.truncated && peer.result === 'compared'
      && Array.isArray(peer.gaps) && peer.gaps.length === 0
      && peer.beforeEvent?.wind && peer.beforeEvent?.futunn && proof?.indicatorId === futuId
      && f.unit === (nfp ? '万人' : '%') && f.dataDate === period && peer.dataDate === period
      && timestamp(f.eventAt) === Date.parse(plannedAt) && timestamp(peer.publishDateTime) === Date.parse(plannedAt)
      && peer.fields?.present?.futunn === null && peer.fields?.present?.wind === null
      && peer.fields?.forecast?.wind === row.forecast && peer.fields?.previous?.wind === row.previous
      && (peer.fields.forecast.futunn === null || Number.isFinite(peer.fields.forecast.futunn))
      && (peer.fields.previous.futunn === null || Number.isFinite(peer.fields.previous.futunn))
    let status: Reading['status'] = !verified ? 'unverified' : proof.forecastConflict ? 'conflict'
      : peer.fields.forecast.futunn === null ? 'empty' : 'observed'
    let previous: number | null = null, value: number | null = null
    try {
      if (verified) previous = scale(peer.fields.previous.futunn, nfp ? 10000 : 1)
      if (status === 'observed') value = scale(peer.fields.forecast.futunn, nfp ? 10000 : 1)
    } catch { status = 'unverified' }
    rows.push({ ...common, sourceId: 'futunn', series: String(futuId), status,
      capturedAt: new Date(Math.max(...times.map(t => timestamp(t)))).toISOString(),
      value, previous,
      details: { originalUnit: f.unit, originalValue: peer.fields?.forecast?.futunn, receivedAt: f.receivedAt,
        calendar: plan.timeSource, indicatorId: futuId } })
  }
  check(rows.length)
  return rows
}

function receipt(db: DatabaseSync, row: Reading) {
  const { family, period, indicatorId, sourceId, series, capturedAt, plannedAt, previous, status, value } = row
  const key = [indicatorId, period, sourceId, series, capturedAt]
  const existing = db.prepare(`SELECT status, previous, planned_at FROM forecast_receipts
    WHERE indicator_id=? AND period=? AND source_id=? AND series=? AND captured_at=?`).get(...key)
  if (existing && (existing.status !== status || existing.previous !== previous || existing.planned_at !== plannedAt)) {
    throw new Error('conflicting_replay')
  }
  db.prepare('INSERT INTO events (family, period) VALUES (?,?) ON CONFLICT DO NOTHING').run(family, period)
  if (value !== null) {
    const { previous: _prior, status: _status, ...forecast } = row
    recordForecast(db, { ...forecast, value })
  }
  if (!existing) db.prepare(`INSERT INTO forecast_receipts
    (indicator_id,period,source_id,series,captured_at,family,planned_at,previous,status)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(...key, family, plannedAt, previous, status)
}

export function importPreview(db: DatabaseSync, data: unknown, now = new Date().toISOString()) {
  instant(now)
  check(data && typeof data === 'object' && !Array.isArray(data))
  const rows: Reading[] = 'code' in data && data.code === 'M0017126'
    ? pmiForecasts(data as Parameters<typeof pmiForecasts>[0], Date.parse(now))
      .map(f => ({ ...f, previous: null, status: 'observed' as const }))
    : usReadings(data as Calendar, now)
  for (const r of rows) {
    if (r.family !== 'CN-PMI') continue
    const planned = pmiPlannedAt(r.period)
    check(!planned || r.plannedAt === planned)
  }
  return transaction(db, () => {
    for (const r of rows) {
      // A later audit can establish an earlier official publication. Preserve
      // original receipts, but never accept a newly imported post-release quote.
      const prior = db.prepare(`SELECT status FROM forecast_receipts WHERE indicator_id=? AND period=?
        AND source_id=? AND series=? AND captured_at=?`).get(r.indicatorId, r.period, r.sourceId, r.series, r.capturedAt)
      if ((!prior || prior.status === 'unverified') && r.capturedAt >= forecastDeadline(db, r.family, r.period, now)) {
        r.status = 'unverified'
        r.value = null
      }
      receipt(db, r)
    }
    return rows.map(({ family, period, indicatorId, sourceId, series, status, capturedAt, plannedAt }) =>
      ({ family, period, indicatorId, sourceId, series, status, capturedAt, plannedAt }))
  })
}

// Only for an independently inspected, named survey. The server clocks receipt;
// neither an imported file nor a past publication date can backdate capture.
export function captureSurvey(db: DatabaseSync, input: {
  organization: string, url: string, indicatorId: string, period: string, unit: string, basis: string,
  surveyCutoff: string, publishedAt: string, plannedAt: string, value: number, statistic: 'mean' | 'median'
}) {
  const at = new Date().toISOString()
  const i = catalog.find(r => r.id === input?.indicatorId)
  check(i && validPeriod(input.period) && input.unit === i.unit && input.basis === i.basis &&
    typeof input.organization === 'string' && /^[\p{L}\p{N} .&()（）-]{2,80}$/u.test(input.organization.trim())
    && !/wind|万得|富途|futunn/i.test(input.organization) && ['mean','median'].includes(input.statistic)
    && instant(input.surveyCutoff) <= instant(input.publishedAt) && input.publishedAt <= at
    && at < instant(input.plannedAt) && Number.isFinite(input.value))
  const plan = blsCalendar.find(p => p.family === i.family && p.period === input.period)
  const planned = i.family === 'CN-PMI' ? pmiPlannedAt(input.period) : plan?.plannedAt
  check((!planned || planned === input.plannedAt) && (!plan || plan.date === input.plannedAt.slice(0, 10)))
  if (i.family === 'CN-PMI') check(input.value >= 0 && input.value <= 100)
  if (i.unit === '人') check(Number.isSafeInteger(input.value))
  check(i.frequency === '月' || i.frequency === '季')
  check(i.family !== 'EA-WAGES' && i.family !== 'CN-HOUSING')
  const url = new URL(input.url)
  check(url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash)
  const name = input.organization.trim()
  const sourceId = 'survey-' + createHash('sha256').update(name).digest('hex').slice(0, 16)
  const { period, plannedAt, surveyCutoff, statistic, publishedAt, value } = input
  return transaction(db, () => {
    registerDictionary(db, [{ id: sourceId, name, usage: '经人工确认的具名调查，限本人研究，保留原文链接。' }], [])
    const existing = db.prepare(`SELECT captured_at, survey_cutoff, planned_at, value FROM forecasts
        WHERE kind='survey' AND source_id=? AND indicator_id=? AND period=? AND series=?
        AND json_extract(details, '$.url')=? AND json_extract(details, '$.publishedAt')=?`)
      .get(sourceId, i.id, period, statistic, url.href, publishedAt)
    if (existing) {
      if (existing.value !== value || existing.planned_at !== plannedAt || existing.survey_cutoff !== surveyCutoff) {
        throw new Error('conflicting_replay')
      }
      return { indicatorId: i.id, period, sourceId, capturedAt: String(existing.captured_at) }
    }
    const forecast: Forecast = { family: i.family, period, indicatorId: i.id, sourceId, series: statistic,
      value, plannedAt, capturedAt: at, surveyCutoff, kind: 'survey', details: { url: url.href, publishedAt, statistic } }
    receipt(db, { ...forecast, previous: null, status: 'observed' })
    return { indicatorId: i.id, period, sourceId, capturedAt: at }
  })
}

export function previewAt(db: DatabaseSync, family: string, period: string, asOf: string) {
  instant(asOf)
  const receipts = db.prepare(`SELECT indicator_id AS indicatorId, source_id AS sourceId, series,
    captured_at AS capturedAt, planned_at AS plannedAt, status FROM forecast_receipts
    WHERE family = ? AND period = ? AND captured_at <= ? ORDER BY captured_at, indicator_id`).all(family, period, asOf)
  const forecasts = forecastsAt(db, family, period, asOf)
  const latest = new Map<string, typeof forecasts[number]>()
  for (const f of forecasts) latest.set([f.indicatorId, f.sourceId, f.series].join('/'), f)
  const comparisons = []
  for (const f of latest.values()) {
    if (f.kind !== 'vendor') continue
    const fact = observationAt(db, f.indicatorId, period, asOf)
    const official = fact && fact.indicator.validFrom === f.validFrom && fact.release.period === period && fact.observation.before === null
      && isOriginal(fact.release.vintage) && fact.release.releasedAt
    if (!official || !fact) continue
    const unit = f.family === 'CN-PMI' ? '指数点' : fact.indicator.unit === '%' ? '百分点' : fact.indicator.unit
    const delta = difference(fact.observation.value, f.value)!.points
    comparisons.push({ indicatorId: f.indicatorId, sourceId: f.sourceId, series: f.series, capturedAt: f.capturedAt,
      role: f.sourceId === 'wind' ? 'primary' : 'cross_check', delta, unit, observationId: fact.observation.id })
  }
  return { receipts, comparisons }
}
