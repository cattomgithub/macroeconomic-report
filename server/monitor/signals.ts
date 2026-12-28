import type { DatabaseSync } from 'node:sqlite'
import { and, eq, lte } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { appliesInMonth, catalog } from '../collection/catalog.ts'
import { sourceConflict } from '../collection/conflicts.ts'
import { calculate } from '../collection/derived.ts'
import { eurostatBreak } from '../collection/eurostat.ts'
import { evidenceAt } from '../collection/evidence.ts'
import { displayBasis, releaseBasis } from '../collection/releaseBasis.ts'
import { forecastsAt, instant, isOriginal, latestEdition, missingSince, observationAt } from '../data/store.ts'
import { indicators, observations, releases, sources } from '../data/tables.ts'
import { officialDocument } from './signalsEvidence.ts'
import { classify, currentReading, validateRules, type Signal, type SignalRules } from './signalsRules.ts'
export { defaultRules, validateRules, type Signal, type SignalRules } from './signalsRules.ts'

type Edition = typeof releases.$inferSelect
type Cell = typeof observations.$inferSelect
type Definition = typeof indicators.$inferSelect
type Survey = {
  sourceId: string, organization: string, series: string, capturedAt: string, surveyCutoff: string,
  publishedAt: string, plannedAt: string, url: string, value: number
}
export type FlashFact = {
  observationId: number, indicatorId: string, period: string, scope: string | null,
  frequency: string, change: string, adjustment: string, annualized: boolean, validFrom: string | null,
  name: string, basis: string, unit: string, value: number, previous: number | null, before: number | null,
  revision: number | null, priorObservationId: number | null, deltaUnit: string,
  consensus: Survey | null, consensusStatus: string, surprise: number | null
}
export type ReleaseDecision =
  | { verified: false, releaseId: number, reason: string }
  | (Omit<Edition, 'id'> & {
    verified: true, releaseId: number, source: string, usage: string, facts: FlashFact[], missingIndicators: string[],
    level: 'S' | 'A' | 'B', research: boolean, signals: Signal[]
  })

function noSurvey(consensusStatus: string) {
  return { consensusStatus, consensus: null, surprise: null }
}

// Use exactly the survey selected by Phase 3, with its server-stamped
// captureSurvey receipt. Do not copy a vendor panel, commentary or raw JSON.
function expectation(db: DatabaseSync, r: Edition, o: Cell, forecasts: ReturnType<typeof forecastsAt>, asOf: string) {
  if (!isOriginal(r.vintage) || o.period !== r.period || o.before !== null || o.scope) {
    return noSurvey('original_release_only')
  }
  if (!forecasts.some(f => f.indicatorId === o.indicatorId)) return noSurvey('no_verified_consensus')
  const result = calculate(db, 'surprise.' + o.indicatorId, o.period, asOf)
  if (result.value === null) return noSurvey(result.reason)
  const selected = result.inputs.forecast
  const f = forecasts.find(row => row.indicatorId === o.indicatorId &&
    row.sourceId === selected?.sourceId && row.series === selected.series && row.capturedAt === selected.capturedAt)
  if (!f || f.validFrom !== o.validFrom || !f.surveyCutoff || !/^survey-[a-f0-9]{16}$/.test(f.sourceId) ||
      !['median', 'mean'].includes(f.series) || result.inputs.observationIds[0] !== o.id ||
      !r.releasedAt || f.capturedAt >= r.releasedAt || f.details?.statistic !== f.series) {
    return noSurvey('no_verified_consensus')
  }
  const { url, publishedAt } = f.details
  const link = typeof url === 'string' && URL.parse(url)
  if (!link || link.protocol !== 'https:' || link.username || link.password || link.hash || link.search ||
      typeof publishedAt !== 'string' || f.surveyCutoff > publishedAt || publishedAt > f.capturedAt) {
    return noSurvey('no_verified_consensus')
  }
  const receipt = db.prepare("SELECT name FROM forecast_receipts c JOIN sources s ON s.id=c.source_id " +
    "WHERE c.family=? AND c.period=? AND c.indicator_id=? AND c.source_id=? AND c.series=? " +
    "AND c.captured_at=? AND c.planned_at=? AND c.status='observed'")
    .get(r.family, r.period, o.indicatorId, f.sourceId, f.series, f.capturedAt, f.plannedAt)
  if (!receipt) return noSurvey('no_verified_consensus')
  const consensus: Survey = { sourceId: f.sourceId, organization: String(receipt.name), series: f.series,
    capturedAt: f.capturedAt, surveyCutoff: f.surveyCutoff, publishedAt, plannedAt: f.plannedAt,
    url: link.href, value: f.value }
  return { consensusStatus: 'available', consensus, surprise: result.value }
}

// 'previous' compares periods. 'before' compares versions of one period.
// A missing before may be recovered from a comparable *earlier* vintage,
// never from an observation of the previous month or of a different scope.
function revision(db: DatabaseSync, r: Edition, o: Cell, previous: Edition | undefined) {
  let before = o.before
  let priorObservationId: number | null = null
  if (eurostatBreak(o.indicatorId, r.locator)) before = null
  if (previous && o.period === r.period && !isOriginal(r.vintage) && officialDocument(previous)) {
    if (releaseBasis(previous) !== releaseBasis(r) || eurostatBreak(o.indicatorId, previous.locator)) {
      return { before: null, priorObservationId, revision: null }
    }
    const prior = observationAt(db, o.indicatorId, o.period, previous.knownAt, o.scope)
    if (prior?.release.id === previous.id && prior.observation.validFrom === o.validFrom &&
        !sourceConflict(prior, r.knownAt) && !eurostatBreak(o.indicatorId, r.locator) &&
        (before === null ? o.value !== prior.observation.value : before === prior.observation.value)) {
      before = prior.observation.value
      priorObservationId = prior.observation.id
    }
  }
  return { before, priorObservationId, revision: before === null ? null : Number((o.value - before).toFixed(8)) }
}

function missingIndicators(r: Edition, facts: FlashFact[]) {
  const present = new Set(facts.filter(f => currentReading(r, f)).map(f => f.indicatorId))
  return catalog.filter(i => i.family === r.family && (i.frequency === '季') === r.period.includes('Q')
    && appliesInMonth(i.id, r.period) && !present.has(i.id)).map(i => i.id)
}

function matches(r: Edition, i: Definition) {
  return catalog.some(row => row.id === i.id && row.family === r.family && row.sourceId === r.sourceId &&
    row.unit === i.unit && row.basis === i.basis && row.change === i.change && row.frequency === i.frequency &&
    row.adjustment === i.adjustment && row.annualized === i.annualized && (row.validFrom ?? '') === i.validFrom)
}

export function evaluateRelease(db: DatabaseSync, releaseId: number, asOf: string, rules: SignalRules = {}): ReleaseDecision {
  const reject = (reason: string): ReleaseDecision => ({ verified: false, releaseId, reason })
  const orm = drizzle({ client: db })
  const item = orm.select({ release: releases, source: sources }).from(releases)
    .innerJoin(sources, eq(sources.id, releases.sourceId))
    .where(and(eq(releases.id, releaseId), lte(releases.knownAt, instant(asOf)))).get()
  if (!item) return reject('release_unavailable')
  const { release: r, source } = item
  const rows = orm.select({ observation: observations, indicator: indicators }).from(observations)
    .innerJoin(indicators, and(eq(indicators.id, observations.indicatorId), eq(indicators.validFrom, observations.validFrom)))
    .where(eq(observations.releaseId, releaseId)).orderBy(observations.id).all()
  if (rows.some(({ observation }) => sourceConflict({ release: r, observation }, asOf))) return reject('source_conflict')
  if (!officialDocument(r)) return reject('unverified_original')
  if (r.firstSeenAt && r.releasedAt && r.firstSeenAt < r.releasedAt) return reject('invalid_release_time')
  if (latestEdition(db, r.family, r.period, asOf)?.id !== releaseId) return reject('superseded')
  if (!rows.some(({ observation }) => observation.period === r.period)) return reject('missing_current_period')
  if (r.sourceId === 'bls') {
    const conflicts = evidenceAt(db, r.family, r.period, asOf).some(e =>
      'checks' in e && e.checks.some((c: { result: string }) => c.result === 'conflict'))
    if (conflicts) return reject('source_conflict')
  }
  const previous = latestEdition(db, r.family, r.period, new Date(Date.parse(r.knownAt) - 1).toISOString())
  const surveys = forecastsAt(db, r.family, r.period, asOf).filter(f => f.kind === 'survey')
  const facts: FlashFact[] = []
  for (const { observation: o, indicator: i } of rows) {
    if (!matches(r, i)) return reject('basis_mismatch')
    if (missingSince(db, i.id, o.period, r.knownAt, asOf)) return reject('withdrawn')
    const deltaUnit = i.family === 'CN-PMI' ? '指数点' : i.unit === '%' ? '百分点' : i.unit
    facts.push({ observationId: o.id, indicatorId: i.id, period: o.period, scope: o.scope || null,
      frequency: i.frequency, change: i.change, adjustment: i.adjustment, annualized: i.annualized, validFrom: i.validFrom || null,
      name: i.name, basis: displayBasis(i, r), unit: i.unit, value: o.value, previous: o.previous, deltaUnit,
      ...revision(db, r, o, previous), ...expectation(db, r, o, surveys, asOf) })
  }
  const { id, ...metadata } = r
  return { verified: true, releaseId: id, ...metadata, source: source.name, usage: source.usage, facts,
    missingIndicators: missingIndicators(r, facts),
    ...classify(db, r, facts, asOf, validateRules(rules)) }
}
