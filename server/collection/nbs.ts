import type { Release } from '../data/types.ts'
import { htmlDocument } from './documents.ts'
import { archivedDay, archivedNbs } from './nbsArchive.ts'
import { articleDay, check, makeRelease, parseNbs, target, type NbsFamily } from './nbsParse.ts'
export { parseNbs, type NbsFamily }

const directory = 'https://www.stats.gov.cn/sj/zxfb/'
const beijing = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' })

// NBS 2026 annual schedule, item 4 and note 5. Do not extrapolate it to a new year.
export function pmiPlannedAt(period: string) {
  if (!/^2026-(0[1-9]|1[012])$/.test(period)) return null
  const day = period === '2026-02' ? '2026-03-04'
    : new Date(Date.UTC(2026, Number(period.slice(5)), 0)).toISOString().slice(0, 10)
  return new Date(day + 'T09:30:00+08:00').toISOString()
}

// 引自国家统计局网站 www.stats.gov.cn。These are dated sample values, not cached inputs to live requests.
export const nbsSample: Release[] = [
  makeRelease('CN-PMI', '2026-11', directory + '202611/t20261130_1965955.html',
    '2026-11-30T01:30:00.000Z', '2026-12-27T18:59:17.374Z', {
      'cn.pmi.manufacturing': [49.4, 49.3], 'cn.pmi.output': [50.5, 49.8], 'cn.pmi.orders': [49.4, 49.4],
      'cn.pmi.output_prices': [46.3, 51.7], 'cn.pmi.nonmanufacturing': [49.7, 49.7],
    }),
  makeRelease('CN-CPI', '2026-11', directory + '202612/t20261209_1966050.html',
    '2026-12-09T01:30:00.000Z', '2026-12-27T18:59:19.037Z', { 'cn.cpi.yoy': 0.6, 'cn.core_cpi.yoy': 0.8 }),
  makeRelease('CN-PPI', '2026-11', directory + '202612/t20261209_1966049.html',
    '2026-12-09T01:30:00.000Z', '2026-12-27T18:59:21.397Z', { 'cn.ppi.yoy': 5.3 }),
  makeRelease('CN-ACTIVITY', '2026-11', directory + '202612/t20261215_1966084.html',
    '2026-12-15T02:00:00.000Z', '2026-12-27T18:59:24.298Z', {
      'cn.industrial_output': 4.6, 'cn.retail.yoy': 0.5, 'cn.unemployment': 5.1, 'cn.investment.total': -8.9,
      'cn.investment.manufacturing': -3.7, 'cn.investment.real_estate': -22.1,
      'cn.housing.area': 66377, 'cn.housing.sales': 63479, 'cn.investment.infrastructure_broad': -6,
    }),
  makeRelease('CN-GDP', '2026-Q3', directory + '202610/t20261020_1965658.html',
    '2026-10-20T01:30:00.000Z', '2026-12-27T18:59:26.581Z', { 'cn.gdp.yoy': [4.5, 4.3], 'cn.gdp.qoq': [1.2, 0.9] }),
  makeRelease('CN-INFRA', '2025-11', 'https://www.stats.gov.cn/sj/zxfbhjd/202512/t20251215_1962073.html',
    '2025-12-15T02:00:00.000Z', '2026-12-27T19:01:50.175Z', { 'cn.investment.infrastructure': -1.1 }),
]

function archive(family: NbsFamily, period: string) {
  return archivedNbs(family, period) ?? nbsSample.find(r => r.family === family && r.period === period)?.url
}

async function download(url: string, request: typeof fetch) {
  const res = await request(url, { redirect: 'error', signal: AbortSignal.timeout(20_000),
    headers: { 'User-Agent': 'macroeconomic-report/0.1 (personal study)' } })
    .catch(() => { throw Error('read_failed') })
  if (res.status === 404) return null
  if (res.status !== 200) throw Error('http_' + res.status)
  check(!res.redirected && (!res.url || res.url === url) && /^text\/html\b/i.test(res.headers.get('content-type') ?? '')
    && Number(res.headers.get('content-length')) <= 2_097_152)
  const html = await res.text().catch(() => { throw Error('read_failed') })
  check(Buffer.byteLength(html) <= 2_097_152)
  return html
}

function discover(html: string, matches: (name: string) => boolean) {
  const doc = htmlDocument(html)
  const links = new Set<string>()
  for (const a of doc.querySelectorAll('a[href]')) {
    if (!matches(a.getAttribute('title') ?? a.textContent)) continue
    const href = a.getAttribute('href')!
    check(!href.includes('..') && !href.includes('\\') && !href.startsWith('//'))
    const url = new URL(href, directory).href
    articleDay(url)
    links.add(url)
  }
  check(links.size <= 1)
  return [...links][0]
}

export async function fetchNbs(family: NbsFamily, period: string, request: typeof fetch = fetch,
  url?: string): Promise<Release[]> {
  const requested = target(family, period)
  // Only a fixed, verified later publication can supply a historical table.
  // An explicit URL is always treated as a dated article for its own period.
  const older = url === undefined && (requested.year === 2024 || requested.year === 2025)
  const publication = older && family === 'CN-PMI' ? requested.year + '-12' :
    older && family === 'CN-GDP' ? '2026-Q3' : period
  const info = target(family, publication)
  const planned = family === 'CN-PMI' ? pmiPlannedAt(period) : null
  if (planned && planned > new Date().toISOString()) throw Error('not_due')
  const today = beijing.format(new Date())
  if ((family === 'CN-PMI' ? publication : info.next) > today.slice(0, 7)) throw Error('not_due')
  if (family === 'CN-ACTIVITY' && info.month < 3) return []
  let source = url ?? archive(family, publication)
  if (!source) {
    const html = await download(directory, request)
    if (html === null) return []
    source = discover(html, info.matches)
    if (!source) return []
  }
  const day = archivedDay(family, publication, source) ?? articleDay(source)
  check(day.startsWith(info.next) || (family === 'CN-PMI' && day.startsWith(publication)))
  if (day > today) throw Error('not_due')
  const raw = await download(source, request)
  if (raw === null) return []
  const rows = await parseNbs(family, publication, source, raw, new Date().toISOString(),
    publication === period ? undefined : period)
  return planned ? rows.map(row => ({ ...row, plannedAt: planned })) : rows
}

const reader = (family: NbsFamily) => (period: string, request?: typeof fetch) => fetchNbs(family, period, request)
export const fetchPmi = reader('CN-PMI')
export const fetchChinaCpi = reader('CN-CPI')
export const fetchChinaPpi = reader('CN-PPI')
export const fetchChinaActivity = reader('CN-ACTIVITY')
export const fetchChinaInfra = reader('CN-INFRA')

// A table in a later quarterly release may contain a revised seasonal
// adjustment. Establish a revision only after both editions are available.
export function compareNbsGdp(initial: Release, later: Release): Release[] {
  check(initial.family === 'CN-GDP' && initial.family === later.family &&
    initial.sourceId === 'nbs' && later.sourceId === 'nbs' &&
    /^202[45]-Q[1-4]$/.test(initial.period) && later.period === initial.period &&
    initial.url === archivedNbs('CN-GDP', initial.period) && later.url === archive('CN-GDP','2026-Q3') &&
    initial.vintage === 'initial' && later.vintage === 'historical.2026-Q3' &&
    initial.releasedAt && later.releasedAt && initial.releasedAt < later.releasedAt)
  const observations = ['cn.gdp.yoy','cn.gdp.qoq'].map(id => {
    const first = initial.observations.find(o => o.indicatorId === id)
    const next = later.observations.find(o => o.indicatorId === id)
    check(first?.period === initial.period && next?.period === later.period)
    return { ...next, before: first.value === next.value ? null : first.value }
  })
  if (observations.every(o => o.before === null)) return [initial,later]
  return [initial, { ...later, vintage: 'revised.2026-Q3', observations,
    knownAt: initial.knownAt > later.knownAt ? initial.knownAt : later.knownAt }]
}

export async function fetchChinaGdp(period: string, request: typeof fetch = fetch) {
  if (!/^202[45]-Q[1-4]$/.test(period)) return fetchNbs('CN-GDP',period,request)
  const first = await fetchNbs('CN-GDP',period,request,archivedNbs('CN-GDP', period))
  if (beijing.format(new Date()) < '2026-10-20') return first
  const later = await fetchNbs('CN-GDP',period,request)
  return first.length && later.length ? compareNbsGdp(first[0],later[0]) : [...first, ...later]
}

export { download as downloadNbs, discover as discoverNbs }
