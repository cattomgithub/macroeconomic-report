import type { DatabaseSync } from 'node:sqlite'
import { instant, isOriginal, observationHistory, scopedFamily, validPeriod } from '../data/store.ts'
import type { Indicator } from '../data/types.ts'
import { appliesInMonth, catalog } from './catalog.ts'
import { localDate } from './csv.ts'
import { coverage } from './coverage.ts'
import { eurostatBreak } from './eurostat.ts'
import { seriesBreaks, sourceConflict } from './conflicts.ts'
import { hicpEvidence } from './euroHistory.ts'
import { fedDates } from './fed.ts'
import { claimsDates, isClaimsSuspended } from './claims.ts'
import { loanEstimate } from './loanEstimates.ts'
import { displayBasis, releaseBasis } from './releaseBasis.ts'
import { sessions } from './historySessions.ts'
import { shift } from './schedule.ts'
import { localMetric } from './commercial/review.ts'

const dayMs = 86400000
const connected = new Set(coverage.filter(c=>c.connected).map(c=>c.id))
const series = new Map(catalog.map(i=>[i.id,i]))
const monthIndex = (s: string) => +s.slice(0,4)*12 + +s.slice(5)

export function validHistoryRange(from: string, to: string) {
  return [from,to].every(m=>validPeriod(m) && m.length===7 && m[5]!=='Q') &&
    from <= to && monthIndex(to)-monthIndex(from) < 60
}

function months(from: string, to: string) {
  if (!validHistoryRange(from,to)) throw Error('invalid_history_range')
  return Array.from({length:monthIndex(to)-monthIndex(from)+1},(_,i)=>shift(from,i))
}

function range(indicator: Indicator, span: string[]) {
  const quarterly = indicator.frequency === '季' || indicator.family === 'US-GDPNOW'
  const periods = quarterly ? span.filter(m=>+m.slice(5)%3===0).map(m=>m.slice(0,5)+'Q'+ +m.slice(5)/3) : span
  if (!periods.length) return null
  const daily = !quarterly && indicator.frequency !== '月'
  return [periods[0]+(daily?'-01':''), periods.at(-1)!+(daily?'-31':'')]
}

type Point = ReturnType<typeof observationHistory>[number]
function originalForPeriod(fact: Point) {
  const {observation, release} = fact
  if (!isOriginal(release.vintage) || observation.before!==null) return false
  const expected = observation.indicatorId === 'us.claims.continuing'
    ? new Date(Date.parse(release.period)-7*dayMs).toISOString().slice(0,10) : release.period
  return observation.period === expected
}

// A recovered first edition is not evidence that the project had it on
// release day. Preserve both clocks, including a missing publication time.
function availability(items: Point[]) {
  const first = items.filter(originalForPeriod).sort((a,b)=>a.release.knownAt.localeCompare(b.release.knownAt))[0]?.release
  return {
    earliestKnownAt: items.reduce((at,f)=>f.release.knownAt < at ? f.release.knownAt : at,items[0].release.knownAt),
    original: first ? {releaseId:first.id, releasedAt:first.releasedAt, firstSeenAt:first.firstSeenAt, knownAt:first.knownAt} : null,
  }
}

function read(db: DatabaseSync, i: Indicator, span: string[], asOf: string) {
  const bounds = range(i,span)
  return bounds ? observationHistory(db,i.id,bounds[0],bounds[1],asOf) : []
}

// Date coverage and publication versions have different denominators.
// Only count an indicator once per observation period across all scopes.
function profile(db: DatabaseSync, i: Indicator, span: string[], asOf: string, facts: Point[]) {
  const selected = facts.filter(f=>f.selected)
  const periods = new Set(selected.map(f=>f.observation.period))
  const first = periods.values().next().value ?? null
  const last = selected.at(-1)?.observation.period ?? null
  const allPeriods = new Set(facts.map(f=>f.observation.period))
  const editions = new Set(facts.map(f=>f.release.id))
  const scopeCount = new Set(selected.map(f=>f.observation.scope).filter(Boolean)).size
  const intended = new Set<string>()
  const excluded: string[] = [], unknown: string[] = [], conflicts: string[] = []
  let calendar = 'observed_only'
  // Use the source's period convention. A recent, uncovered tail is
  // reported separately, not asserted to be overdue without a release date.
  const zone = selected.at(-1)?.release.zone ?? 'UTC'
  const current = localDate(zone,asOf).slice(0,7)
  for (const month of span) {
    if (month > current) break
    if (i.frequency === '日') {
      const check = sessions(db,i.family,month,asOf)
      if (check) {
        for (const d of check.expected) intended.add(d)
        for (const d of check.closed) if (periods.has(d)) conflicts.push(d)
        unknown.push(...check.unknown)
        calendar = unknown.length ? 'partial_calendar' : 'calendar'
      }
    } else if (i.frequency === '周') {
      calendar = 'weekly'
      const dates = i.family === 'US-CLAIMS'
        ? claimsDates(month,asOf).map(day=>i.id==='us.claims.continuing'
          ? new Date(Date.parse(day)-7*dayMs).toISOString().slice(0,10) : day)
        : fedDates(month,undefined,asOf)
      for (const day of dates) if (day.slice(0,7)>=span[0]) intended.add(day)
    } else if ((i.frequency === '月' || i.frequency === '季') && month < current) {
      const quarter = i.frequency === '季'
      if (quarter && +month.slice(5)%3) continue
      calendar = quarter ? 'quarterly' : 'monthly'
      const p = quarter ? month.slice(0,5)+'Q'+ +month.slice(5)/3 : month
      // Combined January/February reports are not two observations.
      if (!appliesInMonth(i.id, month) || (quarter && i.validFrom && month < i.validFrom.slice(0,7)) ||
          (i.sourceId === 'eurostat' && month < '2026-01') ||
          (i.family === 'CN-HOUSING' && month < '2026-01') ||
          (i.family === 'CN-INFRA' && (month.endsWith('-01') || month >= '2026-01')) ||
          (['CN-TRADE','CN-ACTIVITY'].includes(i.family) && month.slice(5)<'03')) {
        excluded.push(p)
      } else intended.add(p)
    }
  }
  // A continuing-claims observation at the month boundary is normally
  // reported in the first initial-claims bulletin of the following month.
  if (i.id==='us.claims.continuing' && span.at(-1)! < current) {
    const end = span.at(-1)!
    for (const d of claimsDates(shift(end,1),asOf)) {
      const day = new Date(Date.parse(d)-7*dayMs).toISOString().slice(0,10)
      if (day.slice(0,7)===end) intended.add(day)
    }
  }
  const missed = [...intended].filter(d=>!periods.has(d))
  const internal = missed.filter(d=>first && last && d>first && d<last)
  const changes = new Set<string>()
  const boundary = seriesBreaks.get(i.family)
  for (let n=0; n<selected.length; n++) {
    const f=selected[n], p=f.observation.period
    if (eurostatBreak(i.id,f.release.locator) ||
      (n && (f.observation.validFrom!==selected[n-1].observation.validFrom ||
        releaseBasis(f.release)!==releaseBasis(selected[n-1].release))) ||
      (boundary && p >= boundary && n && selected[n-1].observation.period < boundary)) changes.add(p)
  }
  const sourceConflicts = selected.filter(f=>sourceConflict(f,asOf)).map(f=>f.observation.period)
  const grouped = Map.groupBy(facts,f=>f.observation.period)
  const changed = [...grouped.values()].filter(group=>new Set(group.map(f=>f.release.id)).size>1)
  const firstReleases = [...grouped.values()].filter(group=>group.some(originalForPeriod)).length
  const estimatedPeriods = i.family==='CN-LOANS' ? missed.filter(p=>loanEstimate(i.id,p,asOf)) : []
  const suspended = i.family==='US-CLAIMS' ? [...grouped].filter(([,group])=>
    group.some(f=>isClaimsSuspended(f.release.period))).map(([period])=>period) : []
  return {
    id:i.id, family:i.family, name:i.name, frequency:i.frequency, unit:i.unit, sourceId:i.sourceId,
    periods:periods.size, first, last, scopes:scopeCount, editions:editions.size, multipleEditions:changed.length,
    firstReleasePeriods:firstReleases, cells:selected.length, knownAt:selected.reduce<string|null>((at,row)=>
      !at || row.release.knownAt>at ? row.release.knownAt : at,null),
    zeroCells:localMetric(i.id) ? null : selected.filter(row=>row.observation.value===0).length,
    withdrawn:[...allPeriods].filter(p=>!periods.has(p)), basisChanges:[...changes], sourceConflicts,
    calendar, expected:calendar==='observed_only' ? null : intended.size,
    covered:calendar==='observed_only' ? null : intended.size-missed.length,
    calendarConflicts:conflicts, unknownDays:unknown.length, excludedPeriods:excluded,
    ...(i.family==='CN-LOANS' ? { estimatedPeriods } : {}),
    ...(i.family==='US-CLAIMS' ? { suspendedBulletinPeriods:suspended } : {}),
    beforeFirst:first ? missed.filter(p=>p<first).length : null, afterLast:last ? missed.filter(p=>p>last).length : null,
    internalGaps:internal, uncovered:calendar==='observed_only' ? null : missed.length,
  }
}

export function historyAudit(db: DatabaseSync, from: string, to: string, asOf: string) {
  instant(asOf)
  const span = months(from,to)
  const rows = [...series.values()].filter(i=>connected.has(i.id)).map(i=>profile(db,i,span,asOf,read(db,i,span,asOf)))
  return {
    from,to,asOf,totals:{
      indicators:rows.length, noHistory:rows.filter(r=>!r.periods).length, single:rows.filter(r=>r.periods===1).length,
      multiple:rows.filter(r=>r.periods>=2).length, withInternalGaps:rows.filter(r=>r.internalGaps.length).length,
      internalGaps:rows.reduce((n,r)=>n+r.internalGaps.length,0),
      sourceConflicts:rows.reduce((n,r)=>n+r.sourceConflicts.length,0),
      calendarConflicts:rows.reduce((n,r)=>n+r.calendarConflicts.length,0),
    },rows,
  }
}

export function historySeries(db: DatabaseSync, id: string, from: string, to: string, asOf: string, local = false) {
  instant(asOf)
  const span = months(from,to)
  const indicator = series.get(id)
  if (!indicator || (!local && localMetric(id))) return null
  const facts = read(db,indicator,span,asOf)
  const grouped = Map.groupBy(facts,f=>f.observation.period)
  const summary = profile(db,indicator,span,asOf,facts)
  return {
    from,to,asOf,summary,
    ...(summary.estimatedPeriods ? { estimates:summary.estimatedPeriods.map(p=>loanEstimate(id,p,asOf)!) } : {}),
    periods:[...grouped].map(([period,items])=>({
      period, availability:availability(items),
      ...(indicator.sourceId==='eurostat' && ['EA-HICP','EA-PRICES'].includes(indicator.family)
        ? {evidence:hicpEvidence(period,asOf)} : {}),
      versions:items.map(f=>({
        ...f.release, selected:f.selected, observationId:f.observation.id,
        scope:scopedFamily(indicator.family) ? f.observation.scope : null,
        value:f.observation.value, previous:f.observation.previous, before:f.observation.before,
        definition:f.indicator.validFrom || null, unit:f.indicator.unit, basis:displayBasis(f.indicator,f.release),
        adjustment:f.indicator.adjustment, annualized:f.indicator.annualized,
        sourceConflict:sourceConflict(f,asOf),
      })),
    })),
  }
}
