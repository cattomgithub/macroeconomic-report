import type { Release } from '../data/types.ts'
import { localDate } from './csv.ts'

const base = 'https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/'
const zone = 'Europe/Luxembourg'

type Series = {
  family: string, dataset: string, filters: Record<string, string>,
  axis: string, ids: Record<string, string>, quarterly?: boolean
}

// Exactly one axis can have multiple members. The other dimensions must
// match the requested codes, including area, frequency and adjustment.
const series = {
  gdp: { family: 'EU-GDP', dataset: 'namq_10_gdp', quarterly: true, axis: 'geo',
    ids: { EA21: 'ea.gdp.qoq', DE: 'de.gdp.qoq', FR: 'fr.gdp.qoq' },
    filters: { unit: 'CLV_PCH_PRE', s_adj: 'SCA', na_item: 'B1GQ' } },
  hicp: { family: 'EA-HICP', dataset: 'prc_hicp_minr', axis: 'geo',
    ids: { EA21: 'ea.hicp.yoy' }, filters: { unit: 'RCH_A', coicop18: 'TOTAL' } },
  'eu-prices': { family: 'EA-PRICES', dataset: 'prc_hicp_minr', axis: 'coicop18',
    ids: { TOT_X_NRG_FOOD: 'ea.core_hicp.yoy', NRG: 'ea.hicp.energy', SERV: 'ea.hicp.services' },
    filters: { geo: 'EA21', unit: 'RCH_A' } },
  'eu-unemployment': { family: 'EA-LABOR', dataset: 'une_rt_m', axis: 'geo', ids: { EA21: 'ea.unemployment' },
    filters: { unit: 'PC_ACT', age: 'TOTAL', sex: 'T', s_adj: 'SA' } },
  'eu-confidence': { family: 'EA-CONFIDENCE', dataset: 'ei_bsco_m', axis: 'geo', ids: { EA21: 'ea.confidence' },
    filters: { indic: 'BS-CSMCI', s_adj: 'SA', unit: 'BAL' } },
  'eu-retail': { family: 'EA-RETAIL', dataset: 'sts_trtu_m', axis: 'geo', ids: { EA21: 'ea.retail' },
    filters: { indic_bt: 'VOL_SLS', nace_r2: 'G47', s_adj: 'SCA', unit: 'PCH_PRE' } },
  'de-output': { family: 'DE-OUTPUT', dataset: 'sts_inpr_m', axis: 'geo', ids: { DE: 'de.manufacturing' },
    filters: { indic_bt: 'PRD', nace_r2: 'C', s_adj: 'SCA', unit: 'PCH_PRE' } },
  'eu-trade': { family: 'EA-TRADE', dataset: 'ei_etea_m', axis: 'stk_flow',
    ids: { EXP: 'ea.trade.exports', IMP: 'ea.trade.imports', BAL_RT: 'ea.trade.balance' },
    filters: { geo: 'EA21', partner: 'EXT_EA21', indic: 'ET-T', unit: 'MIO-EUR-SA' } },
} satisfies Record<string, Series>
export type EuroFeed = keyof typeof series

function query(period: string, feed: EuroFeed = period.includes('Q') ? 'gdp' : 'hicp') {
  if (!/^\d{4}-(0[1-9]|1[012]|Q[1-4])$/.test(period) || period < '2026' || !Object.hasOwn(series, feed)) {
    throw new Error('check_manually')
  }
  const spec: Series = series[feed]
  if (!!spec.quarterly !== period.includes('Q')) throw new Error('check_manually')
  const params = new URLSearchParams({ lang: 'en', time: period })
  for (const code of Object.keys(spec.ids)) params.append(spec.axis, code)
  for (const [key, value] of Object.entries(spec.filters)) params.set(key, value)
  return { ...spec, period, url: base + spec.dataset + '?' + params,
    dimensions: { freq: spec.quarterly ? 'Q' : 'M', time: period, ...spec.filters } }
}

type Query = ReturnType<typeof query>
type Cell = [category: string, value: number, status?: string]

function release(q: Query, seen: string, updated: string, cells: Cell[]): Release {
  const flags = cells.map(([code, , status]) => status ? code + '=' + status : code).join('、')
  return {
    family: q.family, period: q.period, sourceId: 'eurostat', vintage: 'current', url: q.url, zone,
    locator: `${q.dataset}，${q.period}，${flags}，现行序列，数据集更新于 ${updated}`,
    timeBasis: 'retrieval', plannedAt: null, releasedAt: null, firstSeenAt: seen, knownAt: seen,
    observations: cells.map(([code, value]) => ({
      indicatorId: q.ids[code], period: q.period, value, previous: null, before: null,
    })),
  }
}

type Cube = {
  version: string, class: string, source: string, extension: { id: string, agencyId: string }, updated: string
  id: string[], size: number[], dimension: Record<string, { category: { index: Record<string, number> } }>
  value: Record<number, number | null>, status?: string | Record<number, string | null>
}

function check(ok: boolean) {
  if (!ok) throw new Error('check_manually')
}

function decode(q: Query, data: Cube, seen: string): Release[] {
  const { id, size, dimension, updated, status, value } = data
  check(data.version === '2.0' && data.class === 'dataset' && data.source === 'ESTAT'
    && data.extension.agencyId === 'ESTAT' && data.extension.id === q.dataset.toUpperCase())
  check(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:Z|[+-]\d\d:?\d\d)$/.test(updated)
    && new Date(updated.slice(0, 19) + 'Z').toISOString() === updated.slice(0, 19) + '.000Z'
    && Date.parse(updated) <= Date.parse(seen))
  const names = [...Object.keys(q.dimensions), q.axis]
  check(Array.isArray(id) && Array.isArray(size) && id.length === names.length && size.length === id.length
    && names.every(name => id.includes(name)) && Object.keys(dimension).length === id.length)
  for (const [name, code] of Object.entries(q.dimensions)) {
    const index = dimension[name].category.index
    check(size[id.indexOf(name)] === 1 && Object.keys(index).length === 1 && index[code] === 0)
  }

  // Only this axis varies, so its index is the flat JSON-stat offset.
  const axis = dimension[q.axis].category.index
  const count = Object.keys(axis).length
  check(count === size[id.indexOf(q.axis)] && count > 0 && new Set(Object.values(axis)).size === count)
  for (const [code, i] of Object.entries(axis)) {
    check(Object.hasOwn(q.ids, code) && Number.isInteger(i) && i >= 0 && i < count)
  }
  for (const entries of [value, typeof status === 'string' ? {} : status ?? {}]) {
    check(typeof entries === 'object' && Object.keys(entries).every(key => /^\d$/.test(key) && +key < count))
  }
  const cells: Cell[] = []
  for (const code of Object.keys(q.ids)) {
    const i = axis[code]
    if (i === undefined || value[i] == null) continue
    const flag = typeof status === 'string' ? status : status?.[i]
    check(Number.isFinite(value[i]) && (flag == null || (typeof flag === 'string' && /^[a-z ]{1,12}$/.test(flag))))
    cells.push([code, value[i], flag ?? undefined])
  }
  if (q.family === 'EA-TRADE' && cells.length === 3) {
    const byCode = Object.fromEntries(cells.map(([code, number]) => [code, number]))
    check(Math.abs(byCode.EXP - byCode.IMP - byCode.BAL_RT) <= 0.201)
  }
  return cells.length ? [release(q, seen, updated, cells)] : []
}

export async function fetchEurostat(period: string, request: typeof fetch = fetch, feed?: EuroFeed): Promise<Release[]> {
  const q = query(period, feed)
  const today = localDate(zone, new Date().toISOString())
  const current = period.includes('Q') ? today.slice(0, 4) + '-Q' + Math.ceil(+today.slice(5, 7) / 3) : today.slice(0, 7)
  if (period > current) throw new Error('not_due')
  const response = await request(q.url, { redirect: 'error', signal: AbortSignal.timeout(20_000) })
    .catch(() => { throw new Error('read_failed') })
  if (!response.ok) throw new Error('http_' + response.status)
  try {
    check(response.status === 200 && Number(response.headers.get('content-length')) <= 262_144)
    const raw = await response.text()
    check(raw.length <= 262_144)
    return decode(q, JSON.parse(raw), new Date().toISOString())
  } catch {
    throw new Error('check_manually')
  }
}

// Selected fields from two actual responses. Dataset metadata timestamps are distinct from local reads.
export const eurostatSample: Release[] = [
  release(query('2026-03'), '2026-12-27T18:31:57.402Z', '2026-12-17T11:00:00+0100', [['EA21', 2.6]]),
  release(query('2026-Q1'), '2026-12-27T18:31:58.405Z', '2026-12-23T11:00:00+0100',
    [['EA21', 0], ['DE', 0.4, 'p'], ['FR', -0.2]]),
]

// Eurostat, selected October 2026 observations. Never interpret retrieval as first release.
export const euroMonthlySample: Release[] = [
  release(query('2026-10', 'de-output'), '2026-12-27T19:02:38.488Z', '2026-12-17T11:00:00+0100', [['DE', -3]]),
  release(query('2026-10', 'eu-prices'), '2026-12-27T19:02:39.979Z', '2026-12-17T11:00:00+0100',
    [['TOT_X_NRG_FOOD', 2.6], ['NRG', 21], ['SERV', 3.3]]),
  release(query('2026-10', 'eu-confidence'), '2026-12-27T19:02:41.518Z', '2026-11-27T11:00:00+0100', [['EA21', -17.9]]),
  release(query('2026-10', 'eu-trade'), '2026-12-27T19:02:43.289Z', '2026-12-16T11:00:00+0100',
    [['EXP', 264343.2], ['IMP', 284956.6], ['BAL_RT', -20613.4]]),
  release(query('2026-10', 'eu-retail'), '2026-12-27T19:02:44.702Z', '2026-12-23T11:00:00+0100', [['EA21', 0.4]]),
  release(query('2026-10', 'eu-unemployment'), '2026-12-27T19:02:46.101Z', '2026-12-22T11:00:00+0100', [['EA21', 6.6]]),
]
