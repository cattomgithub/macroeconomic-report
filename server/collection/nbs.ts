import type { Release } from '../data/types.ts'
import { htmlDocument } from './documents.ts'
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

// 引自国家统计局网站 www.stats.gov.cn。These are dated article identifiers
// from the NBS index, keyed by observation period. Never infer a URL from a
// calendar date or assume consecutive article numbers. Jan/Feb activity is
// combined and has no individual-month release in this series.
const publications: Partial<Record<NbsFamily, Record<string, string>>> = {
  'CN-PMI': {
    '2024-12': '20241231_1958118', '2025-12': '20251231_1962218',
    '2026-01': '20260131_1962416', '2026-02': '20260304_1962699', '2026-03': '20260331_1962889',
    '2026-04': '20260430_1963473', '2026-05': '20260531_1963824', '2026-06': '20260630_1964032',
    '2026-07': '20260731_1964253', '2026-08': '20260831_1965154', '2026-09': '20260930_1965449',
    '2026-10': '20261031_1965718',
  },
  'CN-CPI': {
    '2026-01': '20260211_1962588', '2026-02': '20260309_1962732', '2026-03': '20260410_1963264',
    '2026-04': '20260511_1963659', '2026-05': '20260610_1963923', '2026-06': '20260709_1964084',
    '2026-07': '20260809_1965008', '2026-08': '20260909_1965263', '2026-09': '20261014_1965477',
    '2026-10': '20261109_1965795',
  },
  'CN-PPI': {
    '2026-01': '20260211_1962587', '2026-02': '20260309_1962729', '2026-03': '20260410_1963263',
    '2026-04': '20260511_1963658', '2026-05': '20260610_1963922', '2026-06': '20260709_1964083',
    '2026-07': '20260809_1965007', '2026-08': '20260909_1965262', '2026-09': '20261014_1965476',
    '2026-10': '20261109_1965794',
  },
  'CN-ACTIVITY': {
    '2026-03': '20260416_1963330', '2026-04': '20260518_1963732', '2026-05': '20260616_1963954',
    '2026-06': '20260715_1964121', '2026-07': '20260817_1965056', '2026-08': '20260915_1965307',
    '2026-09': '20261019_1965618', '2026-10': '20261116_1965844',
  },
  'CN-INFRA': {
    '2024-03': '20240416_1948569', '2024-04': '20240520_1950419', '2024-05': '20240617_1954714',
    '2024-06': '20240715_1955598', '2024-07': '20240815_1955983', '2024-08': '20240914_1956483',
    '2024-09': '20241018_1957041', '2024-10': '20241115_1957429', '2024-11': '20241216_1957763',
    '2024-12': '20250117_1958329', '2025-02': '20250317_1959015', '2025-03': '20250416_1959318',
    '2025-04': '20250519_1959860', '2025-05': '20250616_1960171', '2025-06': '20250715_1960412',
    '2025-07': '20250815_1960788', '2025-08': '20250915_1961178', '2025-09': '20251020_1961610',
    '2025-10': '20251114_1961854', '2025-12': '20260119_1962326',
  },
  'CN-GDP': { '2026-Q1': '20260417_1963336', '2026-Q2': '20260716_1964142' },
}

function archive(family: NbsFamily, period: string) {
  const article = publications[family]?.[period]
  if (article) return directory + article.slice(0, 6) + '/t' + article + '.html'
  return nbsSample.find(r => r.family === family && r.period === period)?.url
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
  const day = articleDay(source)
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

const initialQ4 = directory + '202601/t20260120_1962349.html'

// A table in a later quarterly release may contain a revised seasonal
// adjustment. Establish a revision only after both editions are available.
export function compareNbsGdp(initial: Release, later: Release): Release[] {
  check(initial.family === 'CN-GDP' && initial.family === later.family &&
    initial.sourceId === 'nbs' && later.sourceId === 'nbs' &&
    initial.period === '2025-Q4' && later.period === initial.period &&
    initial.url === initialQ4 && later.url === archive('CN-GDP','2026-Q3') &&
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
  if (period !== '2025-Q4') return fetchNbs('CN-GDP',period,request)
  const first = await fetchNbs('CN-GDP',period,request,initialQ4)
  if (beijing.format(new Date()) < '2026-10-20') return first
  const later = await fetchNbs('CN-GDP',period,request)
  return first.length && later.length ? compareNbsGdp(first[0],later[0]) : [...first, ...later]
}

export { download as downloadNbs, discover as discoverNbs }
