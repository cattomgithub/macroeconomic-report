import type { DatabaseSync } from 'node:sqlite'
import { instant, observationHistory } from '../data/store.ts'
import { catalog } from '../collection/catalog.ts'
import { localMetric } from '../collection/commercial/review.ts'
import { sourceConflict } from '../collection/conflicts.ts'
import { coverage, type Coverage } from '../collection/coverage.ts'
import { localDate } from '../collection/csv.ts'
import { combine, definitions } from '../collection/derived.ts'
import { calendarDay } from '../collection/historyCalendar.ts'
import { sessions } from '../collection/historySessions.ts'
import { displayBasis } from '../collection/releaseBasis.ts'
import { shift } from '../collection/schedule.ts'
import { listCalendar, type CalendarEntry } from '../monitor/calendar.ts'

export type ReaderIndicator = Pick<
  Coverage,
  'id' | 'name' | 'economy' | 'dimension' | 'unit' | 'frequency' | 'source' | 'basis' | 'kind'
> & {
  market: boolean
  // Null when the series can be read. Never treat a coverage note as historical data.
  reason: string | null
}

export interface ReaderVersion {
  id: string
  name: string
  releasePeriod: string
  value: number
  previous: number | null
  before: number | null
  vintage: string
  basis: string
  unit: string
  adjustment: string
  annualized: boolean
  source: string
  usage: string
  url: string | null
  locator: string
  zone: string
  timeBasis: string
  plannedAt: string | null
  releasedAt: string | null
  firstSeenAt: string | null
  knownAt: string
  conflict: boolean
}

export interface ReaderPoint {
  period: string
  scope: string | null
  value: number | null
  knownAt: string | null
  basis: string
  reason: string | null
  // Direct series have one selected version (unless withdrawn) and zero or more alternatives.
  // Calculated series expose the actual inputs instead of inventing a publication.
  selected: ReaderVersion | null
  alternatives: ReaderVersion[]
  inputs: ReaderVersion[]
}

export interface ReaderSeries {
  indicator: ReaderIndicator
  points: ReaderPoint[] // ascending period then scope
  reason: string | null
  next:
    | (Pick<CalendarEntry, 'family' | 'period' | 'plannedAt' | 'date' | 'zone'> & {
        source: string | null
        attribution: string | null
      })
    | null
}

export interface ReaderMarket extends ReaderIndicator {
  period: string | null
  value: number | null
  knownAt: string | null
  releasedAt: string | null
  zone: string | null
  stale: boolean
  // Difference from the indicated prior observation, not necessarily the previous session.
  previousPeriod: string | null
  change: number | null
  changeUnit: string
  spark?: { period: string; value: number | null }[]
}

const dictionary = new Map(catalog.map((entry) => [entry.id, entry]))
const inventory = new Map(coverage.map((row) => [row.id, row]))
const markets = new Set(['利率与信用', '波动率', '外汇', '商品与贵金属', '权益'])
const missing = '该截点暂无可用观测'
const restricted = '暂无网页展示授权'

function inputs(row: Coverage) {
  return row.kind === 'direct' ? [row.id] : (definitions[row.id]?.inputs ?? [])
}

function access(row: Coverage) {
  if (localMetric(row.id)) return '限本机研究，未授权网页展示'
  if (row.status === '权限受限') return restricted
  if (row.status === '来源缺失') return '尚无可核验来源'
  const keys = inputs(row)
  if (keys.some((id) => localMetric(id) || inventory.get(id)?.status === '权限受限')) return restricted
  if (row.status !== '已验证' || !keys.length || keys.some((id) => !dictionary.has(id))) return '待同步'
  return null
}

function describe(row: Coverage): ReaderIndicator {
  const { id, name, economy, dimension, unit, frequency, basis, source, kind } = row
  const market = frequency === '日' && (markets.has(dimension) || dimension === '财政信用')
  return { id, name, economy, dimension, unit, frequency, source, basis, kind, market, reason: access(row) }
}

// The inventory includes planned and restricted sources. Presence in a dictionary or a
// successful collector probe cannot establish that a value was known at the given time.
export function readerIndicators(db: DatabaseSync, asOf: string): ReaderIndicator[] {
  const rows = db
    .prepare(
      `SELECT DISTINCT o.indicator_id AS id, r.source_id AS source
    FROM observations o JOIN releases r ON r.id=o.release_id WHERE r.known_at<=?`,
    )
    .all(instant(asOf))
  const seen = new Set(rows.filter((r) => dictionary.get(String(r.id))?.sourceId === r.source).map((r) => r.id))
  return coverage.map((row) => {
    const item = describe(row)
    if (!item.reason && !inputs(row).every((id) => seen.has(id))) {
      item.reason = row.kind === 'derived' ? '该截点缺少计算所需的观测' : missing
    }
    return item
  })
}

type Fact = ReturnType<typeof observationHistory>[number]
type Read = (id: string) => Fact[]

// A request-local cache shares e.g. the same 10Y vintage across the curve and
// breakeven. Keep the homepage query bounded, without skipping a withdrawn cell.
function observations(db: DatabaseSync, asOf: string, limit?: number): Read {
  const spans = db.prepare(`SELECT DISTINCT o.period FROM observations o JOIN releases r ON r.id=o.release_id
    WHERE o.indicator_id=? AND r.known_at<=? ORDER BY o.period DESC LIMIT ?`)
  const cache = new Map<string, Fact[]>()
  return (id) => {
    const prior = cache.get(id)
    if (prior) return prior
    const entry = dictionary.get(id)
    const row = inventory.get(id)
    if (!entry || !row || access(row)) return []
    const from = limit ? spans.all(id, asOf, limit).at(-1)?.period : '1000-01'
    const facts = from
      ? observationHistory(db, id, String(from), '9999-Q4', asOf).filter(
          (f) => f.source.id === entry.sourceId && f.indicator.family === entry.family,
        )
      : []
    cache.set(id, facts)
    return facts
  }
}

// Only query fields used by the public statistical downloads may reach a link.
const fields = new Set([
  'lang',
  'time',
  'geo',
  'unit',
  'coicop18',
  's_adj',
  'na_item',
  'indic',
  'partner',
  'stk_flow',
  'age',
  'sex',
  'indic_bt',
  'nace_r2',
  'page',
  'layout',
  'lid',
  'fileKind',
  'statInfId',
  'filter',
  'page[size]',
  'startPeriod',
  'endPeriod',
  'format',
  'type',
  '_format',
  'field_tdr_date_value_month',
  'field_tdr_date_value',
  'startDate',
  'endDate',
])

export function sourceLink(raw: string) {
  const url = URL.parse(raw)
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    (url.hash && !/^#page=\d+$/.test(url.hash)) ||
    [...url.searchParams.keys()].some((key) => !fields.has(key))
  )
    return null
  return url.href
}

function version(fact: Fact, asOf: string): ReaderVersion {
  const { observation, indicator, release, source } = fact
  const { value, previous, before } = observation
  const { id, name, unit, adjustment, annualized } = indicator
  const { vintage, locator, zone, timeBasis, plannedAt, releasedAt, firstSeenAt, knownAt } = release
  return {
    id,
    name,
    value,
    previous,
    before,
    vintage,
    basis: displayBasis(indicator, release),
    unit,
    adjustment,
    annualized,
    source: source.name,
    usage: source.usage,
    url: sourceLink(release.url),
    locator,
    zone,
    timeBasis,
    plannedAt,
    releasedAt,
    firstSeenAt,
    knownAt,
    releasePeriod: release.period,
    conflict: sourceConflict(fact, asOf),
  }
}

// The store orders the preferred edition first. A discarded or conflicting
// value remains inspectable in the audit trail, never as a chart point.
function direct(facts: Fact[], asOf: string): ReaderPoint[] {
  const groups = Map.groupBy(facts, (f) => f.observation.period + '/' + f.observation.scope)
  return Array.from(groups.values(), (group) => {
    const first = group[0]
    const { period, scope } = first.observation
    const selected = first.selected ? version(first, asOf) : null
    const reason = !selected ? '新版缺失，旧值已停用' : selected.conflict ? '来源冲突，待核实' : null
    return {
      period,
      scope: scope || null,
      value: reason ? null : selected!.value,
      knownAt: selected?.knownAt ?? null,
      basis: displayBasis(first.indicator, first.release),
      reason,
      selected,
      alternatives: group.filter((f) => !f.selected).map((f) => version(f, asOf)),
      inputs: [],
    }
  })
}

const calculationIssues: Record<string, string> = {
  missing_input: '同一报告期缺少输入值',
  zero_denominator: '分母为零，无法计算',
  edition_mismatch: '输入来自不同批次',
  valuation_mismatch: '估值时点无法对齐',
  unit_mismatch: '输入单位不一致',
  basis_mismatch: '统计口径不一致',
}

function derived(row: Coverage, read: Read, asOf: string): ReaderPoint[] {
  const periods = new Set<string>()
  const series = inputs(row).map((id) => {
    const selected = new Map<string, Fact>()
    for (const f of read(id)) {
      // Daily repo results alone do not create weekly liquidity observations.
      if (f.indicator.frequency === row.frequency) periods.add(f.observation.period)
      if (f.selected) selected.set(f.observation.period, f)
    }
    return selected
  })
  return [...periods].sort().map((period) => {
    const facts = series.map((items) => items.get(period))
    const evidence = facts.flatMap((f) => (f ? [version(f, asOf)] : []))
    const calc = combine(row.id, period, facts)
    const reason = evidence.some((v) => v.conflict)
      ? '输入来源冲突，暂停计算'
      : calc.value === null
        ? (calculationIssues[calc.reason] ?? '暂时无法计算')
        : null
    return {
      period,
      scope: null,
      value: reason ? null : calc.value,
      basis: row.basis,
      knownAt: calc.value === null || reason ? null : calc.knownAt,
      reason,
      inputs: evidence,
      selected: null,
      alternatives: [],
    }
  })
}

function series(row: Coverage, read: Read, asOf: string): Omit<ReaderSeries, 'next'> {
  const indicator = describe(row)
  const points = indicator.reason
    ? []
    : row.kind === 'direct'
      ? direct(read(row.id), asOf)
      : derived(row, read, asOf)
  return { indicator, points, reason: indicator.reason ?? (points.length ? null : missing) }
}

// A discovery window never establishes an official release date. Retain the
// source's local calendar day when the issuer did not give an exact time.
function nextRelease(
  db: DatabaseSync,
  indicator: ReaderIndicator,
  asOf: string,
  last?: string,
): ReaderSeries['next'] {
  const entry = dictionary.get(indicator.id)
  if (
    !entry ||
    indicator.reason ||
    indicator.kind !== 'direct' ||
    !db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='calendar_versions'").get()
  )
    return null
  const quarter = entry.frequency === '季' || entry.family === 'US-GDPNOW'
  const known = db.prepare('SELECT 1 FROM releases WHERE family=? AND period=? AND known_at<=? LIMIT 1')
  const plans = listCalendar(db, asOf).filter(
    (p) =>
      p.family === entry.family &&
      p.status !== 'cancelled' &&
      p.period.includes('Q') === quarter &&
      (!last || p.period > last) &&
      (p.plannedAt ? p.plannedAt > asOf : !p.date || p.date >= localDate(p.zone, asOf)) &&
      !known.get(p.family, p.period, asOf),
  )
  const next = plans.sort(
    (a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.period.localeCompare(b.period),
  )[0]
  if (!next) return null
  const { family, period, plannedAt, date, zone, source, attribution } = next
  return { family, period, plannedAt, date, zone, source: sourceLink(source), attribution: attribution ?? null }
}

export function readerSeries(db: DatabaseSync, id: string, asOf: string): ReaderSeries | null {
  instant(asOf)
  const row = inventory.get(id)
  if (!row) return null
  const result = series(row, observations(db, asOf), asOf)
  return { ...result, next: nextRelease(db, result.indicator, asOf, result.points.at(-1)?.period) }
}

// Use the same reviewed session calendars and release lags as historical
// coverage. In particular, JGB arrives next business day and Italy monthly.
function publicationDates(db: DatabaseSync, asOf: string) {
  const expected = new Map<string, Set<string>>()
  const month = asOf.slice(0, 7)
  return (row: Coverage, period: string) => {
    const dates = inputs(row).map((id) => {
      const family = dictionary.get(id)!.family
      if (!expected.has(family)) {
        const days = [-2, -1, 0, 1].flatMap((n) => {
          const m = shift(month, n)
          return /^[1-9]\d{3}-/.test(m) ? (sessions(db, family, m, asOf)?.expected ?? []) : []
        })
        expected.set(family, new Set(days))
      }
      return expected.get(family)!
    })
    return [...dates[0]].some((day) => day > period && dates.every((calendar) => calendar.has(day)))
  }
}

const highlights = ['us.ust.10y', 'fx.eurusd', 'jp.jgb.10y', 'us.ust.10y_2y', 'fx.usdjpy', 'de.bond.10y']
const rank = (id: string) => (highlights.includes(id) ? highlights.indexOf(id) : highlights.length)

const sparkLimit = 30

// The same disclosure and calculation rules as the detail series apply.
// A missing observation on a known trading day breaks the line, a holiday
// does not. Never bridge an unverified interval or a change in measurement.
function sparkline(row: Coverage, read: Read, asOf: string, last: ReaderPoint): ReaderMarket['spark'] {
  const { points } = series(row, read, asOf)
  if (points.at(-1)?.period !== last.period || points.at(-1)?.value !== last.value) return
  const families = inputs(row).map((id) => dictionary.get(id)!.family)
  const result: NonNullable<ReaderMarket['spark']> = []
  for (let i = points.length - 1; i >= 0 && result.length < sparkLimit; i--) {
    const p = points[i]
    if (p.scope !== last.scope || p.basis !== last.basis) break
    if (
      p.selected &&
      last.selected &&
      (p.selected.unit !== last.selected.unit ||
        p.selected.adjustment !== last.selected.adjustment ||
        p.selected.annualized !== last.selected.annualized)
    )
      break
    const newer = result.at(-1)
    if (newer) {
      for (let t = Date.parse(newer.period) - 86_400_000; t > Date.parse(p.period); t -= 86_400_000) {
        const period = new Date(t).toISOString().slice(0, 10)
        const states = families.map((family) => calendarDay(family, period))
        if (states.includes('unknown')) return result.reverse()
        if (states.includes('closed')) continue
        result.push({ period, value: null })
        if (result.length === sparkLimit) return result.reverse()
      }
    }
    result.push({ period: p.period, value: p.value })
  }
  return result.reverse()
}

export function readerMarkets(db: DatabaseSync, asOf: string, withSpark = false): ReaderMarket[] {
  const read = observations(db, instant(asOf), 2)
  const history = withSpark ? observations(db, asOf, sparkLimit) : null
  const stale = publicationDates(db, asOf)
  const result: ReaderMarket[] = []
  for (const row of coverage) {
    if (!describe(row).market) continue
    const { indicator, points, reason } = series(row, read, asOf)
    const latest = points.at(-1)
    const prior = points.at(-2)
    const value = latest?.value ?? null
    const comparable = value !== null && prior && prior.value !== null && prior.basis === latest!.basis
    const rate = indicator.unit === '%'
    result.push({
      ...indicator,
      value,
      period: latest?.period ?? null,
      knownAt: latest?.knownAt ?? null,
      releasedAt: latest?.selected?.releasedAt ?? null,
      zone: latest?.selected?.zone ?? null,
      reason: reason ?? latest?.reason ?? null,
      stale: !!latest && stale(row, latest.period),
      previousPeriod: comparable ? prior.period : null,
      changeUnit: rate ? '基点' : indicator.unit,
      change: comparable ? Number(((value - prior.value!) * (rate ? 100 : 1)).toFixed(8)) : null,
      ...(history && latest && value !== null ? { spark: sparkline(row, history, asOf, latest) } : {}),
    })
  }
  return result.sort(
    (a, b) =>
      Number(a.value === null) - Number(b.value === null) ||
      Number(a.stale) - Number(b.stale) ||
      rank(a.id) - rank(b.id),
  )
}
