import type { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import { and, desc, eq, gte, lt, lte, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { dataset, transaction } from '../db.ts'
import * as t from './tables.ts'
import type { Forecast, Indicator, Release, Source } from './types.ts'

export function instant(value: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)
    || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
    throw new Error('invalid_utc_instant')
  }
  return value
}

function checkReplay(saved: unknown, incoming: unknown) {
  if (!isDeepStrictEqual(saved, incoming)) throw new Error('conflicting_replay')
}

export const scopedFamily = (family: string) => ['CN-HOUSING', 'CN-RRR', 'EA-WAGES'].includes(family)

export function registerDictionary(db: DatabaseSync, sources: Source[], indicators: Indicator[]) {
  const orm = drizzle({ client: db })
  transaction(db, () => {
    for (const source of sources) {
      const saved = orm.select().from(t.sources).where(eq(t.sources.id, source.id)).get()
      if (saved) checkReplay(saved, source)
      else orm.insert(t.sources).values(source).run()
    }
    for (const entry of indicators) {
      const row = { ...entry, validFrom: entry.validFrom ?? '' }
      if (entry.validFrom !== null) instant(entry.validFrom + 'T00:00:00.000Z')
      const saved = orm.select().from(t.indicators).where(and(
        eq(t.indicators.id, row.id), eq(t.indicators.validFrom, row.validFrom))).get()
      if (saved) checkReplay(saved, row)
      else orm.insert(t.indicators).values(row).run()
    }
  })
}

export function validPeriod(period: string) {
  if (typeof period !== 'string') return false
  if (/^[1-9]\d{3}-(0[1-9]|1[012]|Q[1-4])$/.test(period)) return true
  return /^[1-9]\d{3}-\d\d-\d\d$/.test(period) && Number.isFinite(Date.parse(period))
    && new Date(period).toISOString().slice(0, 10) === period
}

function periodEnd(period: string) {
  if (!validPeriod(period)) throw new Error('invalid_period')
  if (period.length === 10) return period
  const month = period[5] === 'Q' ? Number(period[6]) * 3 : Number(period.slice(5))
  return new Date(Date.UTC(Number(period.slice(0, 4)), month, 0)).toISOString().slice(0, 10)
}

// Select the definition effective at the end of the reference period, never at ingestion.
function definition(db: DatabaseSync, id: string, family: string, period: string) {
  const end = periodEnd(period)
  const row = drizzle({ client: db }).select().from(t.indicators).where(and(
    eq(t.indicators.id, id), lte(t.indicators.validFrom, end)))
    .orderBy(desc(t.indicators.validFrom)).get()
  const aligned = row?.frequency === '周' ? period.length === 10 && new Date(period).getUTCDay() === (family === 'US-CLAIMS' ? 6 : 3)
    : row?.frequency === '随更新' ? family === 'US-GDPNOW' && period.includes('Q')
    : period.length === 10 ? !!row && ['日','事件','操作日','会议'].includes(row.frequency)
    : row?.frequency === (period.includes('Q') ? '季' : '月')
  if (!row || row.family !== family || !aligned) {
    throw new Error('indicator_mismatch')
  }
  return row
}

export function recordRelease(db: DatabaseSync, input: Release) {
  const { observations, ...release } = input
  instant(release.knownAt)
  for (const at of [release.plannedAt, release.releasedAt, release.firstSeenAt]) {
    if (at !== null) instant(at)
  }
  if (!observations.some(row => row.period === release.period)
    || (!release.firstSeenAt && dataset(db) === 'live')) {
    throw new Error('incomplete_release')
  }
  const orm = drizzle({ client: db })
  const { family, period, vintage } = release
  const end = periodEnd(period)
  return transaction(db, () => {
    const saved = orm.select().from(t.releases).where(and(eq(t.releases.family, family),
      eq(t.releases.period, period), eq(t.releases.vintage, vintage))).get()
    if (saved) {
      const { id, ...metadata } = saved
      checkReplay(metadata, release)
      const rows = orm.select().from(t.observations).where(eq(t.observations.releaseId, id))
        .orderBy(t.observations.id).all()
      checkReplay(rows.map(({ id, releaseId, validFrom, ...row }) => row),
        observations.map(o => ({ scope: '', ...o })))
      return id
    }
    orm.insert(t.events).values({ family, period }).onConflictDoNothing().run()
    const { id } = orm.insert(t.releases).values(release).returning({ id: t.releases.id }).get()
    for (const row of observations) {
      if (periodEnd(row.period) > end) throw new Error('future_period')
      const needsScope = scopedFamily(family)
      if (needsScope ? !row.scope || row.scope.length > 120 || row.scope.trim() !== row.scope
        : row.scope !== undefined) throw new Error('invalid_scope')
      const def = definition(db, row.indicatorId, family, row.period)
      if (def.sourceId !== release.sourceId || [row.value, row.previous, row.before]
        .some(n => n !== null && !Number.isFinite(n))) throw new Error('invalid_observation')
      orm.insert(t.observations).values({ ...row, releaseId: id, validFrom: def.validFrom }).run()
    }
    return id
  })
}

// Both early publication and a discovery without an exact publication time
// can shorten the window. Later corrections must not rewrite an older snapshot.
export function forecastDeadline(db: DatabaseSync, family: string, period: string, asOf: string) {
  const row = db.prepare(`SELECT min(min(coalesce(released_at, known_at), coalesce(first_seen_at, known_at))) AS deadline
    FROM releases WHERE family = ? AND period = ? AND known_at <= ?`).get(family, period, asOf)
  return String(row?.deadline ?? '9999-12-31T23:59:59.999Z')
}

export function forecastsAt(db: DatabaseSync, family: string, period: string, asOf: string) {
  const deadline = forecastDeadline(db, family, period, instant(asOf))
  const f = t.forecasts
  return drizzle({ client: db }).select().from(f).where(and(
    eq(f.family, family), eq(f.period, period), lte(f.capturedAt, asOf), lt(f.capturedAt, deadline),
    sql`NOT EXISTS (SELECT 1 FROM forecast_receipts c
      WHERE c.indicator_id=${f.indicatorId} AND c.period=${f.period} AND c.source_id=${f.sourceId}
      AND c.series=${f.series} AND c.captured_at > ${f.capturedAt} AND c.captured_at <= ${asOf}
      AND c.captured_at < ${deadline} AND c.status <> 'observed')`))
    .orderBy(f.capturedAt, f.series).all()
}

export function recordForecast(db: DatabaseSync, input: Forecast) {
  const { family, period, indicatorId, sourceId, series, capturedAt } = input
  instant(capturedAt)
  instant(input.plannedAt)
  if (input.surveyCutoff !== null) instant(input.surveyCutoff)
  if (!Number.isFinite(input.value)) throw new Error('invalid_forecast')
  const orm = drizzle({ client: db })
  transaction(db, () => {
    const { validFrom } = definition(db, indicatorId, family, period)
    const f = t.forecasts
    const prior = orm.select().from(f).where(and(eq(f.indicatorId, indicatorId), eq(f.period, period),
      eq(f.sourceId, sourceId), eq(f.series, series), eq(f.capturedAt, capturedAt))).get()
    if (prior) return checkReplay(prior, { ...input, validFrom })
    if (capturedAt >= forecastDeadline(db, family, period, '9999-12-31T23:59:59.999Z')) {
      throw new Error('invalid_forecast')
    }
    orm.insert(t.events).values({ family, period }).onConflictDoNothing().run()
    orm.insert(f).values({ ...input, validFrom }).run()
  })
}

// An explicit absence in a newer file supersedes the old cell, but only after discovery.
export function missingSince(db: DatabaseSync, id: string, period: string, knownAt: string, asOf: string) {
  return !!db.prepare(`SELECT 1 FROM quality_issues WHERE code = 'missing_observation'
    AND indicator_id = ? AND period = ? AND detected_at > ? AND detected_at <= ? LIMIT 1`)
    .get(id, period, knownAt, asOf)
}

const r = t.releases
const newest = [
  // An archive summary fills holes. A documented revision outranks the
  // original even if the latter was retrieved later. Flash, first final
  // and current HICP are separate products with independent receipt times.
  desc(sql`CASE WHEN ${r.family} IN ('CN-PMI','CN-GDP') THEN
    CASE WHEN ${r.vintage} LIKE 'historical.%' THEN 0 WHEN ${r.vintage} LIKE 'revised.%' THEN 2 ELSE 1 END
    WHEN ${r.family} IN ('CN-MONEY','CN-LOANS') AND ${r.vintage}='reprint' THEN -1
    WHEN ${r.family}='US-CLAIMS' AND ${r.vintage} LIKE 'current%' THEN -2
    WHEN ${r.family}='US-CLAIMS' AND ${r.vintage}='historical.2025-11-20' THEN 1
    WHEN ${r.family}='CN-AFRE' AND ${r.vintage} LIKE 'current%' THEN 2
    WHEN ${r.family} IN ('EA-HICP','EA-PRICES') THEN
    CASE WHEN ${r.vintage}='current.ea' OR ${r.vintage} LIKE 'current.ea.v%' THEN 4
      WHEN ${r.vintage} LIKE 'current%' THEN 3 WHEN ${r.vintage} LIKE 'flash%' THEN 1 ELSE 2 END
    ELSE 0 END`),
  desc(sql`CASE WHEN ${r.family}='US-GDPNOW' THEN substr(${r.vintage}, 7, 10) END`),
  // Japan publishes monthly and quarterly bulletins in stages. A later download of the
  // provisional file cannot supersede a detailed version already on hand.
  desc(sql`CASE WHEN ${r.family} IN ('JP-TRADE', 'JP-WAGES', 'JP-TOKYO', 'JP-GDP') THEN
    CASE WHEN ${r.vintage} LIKE 'fixed%' OR ${r.vintage} LIKE 'second.revised%' THEN 4
      WHEN ${r.vintage} LIKE 'full%' THEN 3 WHEN ${r.vintage} LIKE 'second%' THEN 2 ELSE 1 END
    ELSE 0 END`),
  desc(sql`coalesce(${r.releasedAt}, ${r.plannedAt}, ${r.knownAt})`), desc(r.knownAt), desc(r.id)]

export function latestEdition(db: DatabaseSync, family: string, period: string, asOf?: string) {
  return drizzle({ client: db }).select().from(r).where(and(eq(r.family, family), eq(r.period, period),
    asOf ? lte(r.knownAt, instant(asOf)) : undefined))
    .orderBy(...newest).get()
}

export function isOriginal(vintage: string) {
  return /^(initial|release|first|flash)(\.add\d+)?$/.test(vintage)
}

function facts(db: DatabaseSync) {
  const o = t.observations, i = t.indicators
  return drizzle({ client: db }).select({ observation: o, release: r, indicator: i, source: t.sources })
    .from(o).innerJoin(r, eq(r.id, o.releaseId))
    .innerJoin(i, and(eq(i.id, o.indicatorId), eq(i.validFrom, o.validFrom)))
    .innerJoin(t.sources, eq(t.sources.id, r.sourceId))
}

type Fact = NonNullable<ReturnType<ReturnType<typeof facts>['get']>>

// A late backfill of an older bulletin must not displace a newer official vintage.
function visible(db: DatabaseSync, fact: Fact | undefined, asOf: string, editions?: Map<string,number>) {
  if (!fact) return
  const { indicatorId, period, scope } = fact.observation
  if (missingSince(db, indicatorId, period, fact.release.knownAt, asOf)) return
  if ((scope || ['US-GDP', 'JP-WAGES', 'JP-TOKYO', 'JP-TRADE', 'JP-GDP', 'EA-RATES', 'EU-BONDS',
    'EA-HICP', 'EA-PRICES', 'CN-AFRE'].includes(fact.release.family))
    && (editions ? editions.get(period) : latestEdition(db, fact.release.family, period, asOf)?.id) !== fact.release.id) return
  return fact
}

// Ordered by the same release priority as observationAt. The report needs
// every edition for provenance, including a withdrawal with no current value.
export function observationHistory(db: DatabaseSync, indicatorId: string, from: string, to: string, asOf: string) {
  const o = t.observations
  const rows = facts(db).where(and(eq(o.indicatorId,indicatorId),gte(o.period,from),lte(o.period,to),
    lte(r.knownAt,instant(asOf)))).orderBy(o.period,o.scope,...newest).all()
  const editions = new Map<string,number>()
  const family = rows[0]?.release.family
  if (family) {
    const releases = drizzle({client:db}).select({period:r.period,id:r.id}).from(r)
      .where(and(eq(r.family,family),gte(r.period,from),lte(r.period,to),lte(r.knownAt,asOf)))
      .orderBy(r.period,...newest).all()
    for (const row of releases) if (!editions.has(row.period)) editions.set(row.period,row.id)
  }
  return rows.map((fact,i) => {
    const prior = rows[i-1]?.observation
    const first = prior?.period !== fact.observation.period || prior.scope !== fact.observation.scope
    return { ...fact, selected: first && !!visible(db,fact,asOf,editions) }
  })
}

export function observationAt(db: DatabaseSync, indicatorId: string, period: string, asOf: string, scope = '') {
  const o = t.observations
  return visible(db, facts(db)
    .where(and(eq(o.indicatorId, indicatorId), eq(o.period, period), eq(o.scope, scope), lte(r.knownAt, instant(asOf))))
    .orderBy(...newest).get(), asOf)
}

// Limit distinct periods before expanding revisions. Keep an explicitly
// withdrawn period in the window as a hole instead of sliding past it.
export function observationWindow(db: DatabaseSync, indicatorId: string, end: string, asOf: string,
  limit: number, scope = '') {
  if (!validPeriod(end) || !Number.isInteger(limit) || limit < 1 || limit > 252) throw Error('invalid_window')
  const o = t.observations
  const rows = facts(db).where(and(eq(o.indicatorId, indicatorId), eq(o.scope, scope), lte(r.knownAt, instant(asOf)),
    sql`${o.period} IN (SELECT DISTINCT h.period FROM observations h JOIN releases e ON e.id=h.release_id
      WHERE h.indicator_id=${indicatorId} AND h.scope=${scope} AND h.period<=${end} AND e.known_at<=${asOf}
      ORDER BY h.period DESC LIMIT ${limit})`))
    .orderBy(o.period, ...newest).all()
  return rows.filter((row, i) => !i || rows[i-1].observation.period !== row.observation.period)
    .map(row => visible(db,row,asOf))
}

export function observationsByScope(db: DatabaseSync, indicatorId: string, period: string, asOf: string) {
  const definition = db.prepare('SELECT family FROM indicators WHERE id = ? LIMIT 1').get(indicatorId)
  if (!definition || !scopedFamily(String(definition.family))) return
  const edition = latestEdition(db, String(definition.family), period, instant(asOf))
  if (!edition || missingSince(db, indicatorId, period, edition.knownAt, asOf)) return
  const items = db.prepare(`SELECT id, scope, value, previous, before FROM observations
    WHERE release_id=? AND indicator_id=? AND period=? AND scope<>'' ORDER BY scope`).all(edition.id, indicatorId, period)
  if (!items.length) return
  const fact = observationAt(db, indicatorId, period, asOf, String(items[0].scope))
  if (!fact) return
  return { release: edition, source: fact.source, indicator: { ...fact.indicator, validFrom: fact.indicator.validFrom || null },
    observations: items }
}
