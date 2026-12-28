import type { Observation, Release } from '../data/types.ts'
import { localDate, validateMonth } from './csv.ts'
import { htmlDocument } from './documents.ts'
import { check, clean, monthLabel, prices, tables, wages, type Table } from './japanTables.ts'
import { fetchSheet } from './workbook.ts'

const zone = 'Asia/Tokyo'
const clock = () => new Date().toISOString()
const today = () => localDate(zone, clock())
const estat = 'https://www.e-stat.go.jp'
const cpi = 'https://www.stat.go.jp/data/cpi/sokuhou/tsuki/'
const labor = 'https://www.mhlw.go.jp/toukei/itiran/roudou/monthly/'

// Only dates checked against the official e-Stat calendar carry planned times.
const scheduled: Record<string, string> = {
  'JP-CPI:2026-11:current': '2026-12-18', 'JP-TOKYO:2026-12:flash': '2026-12-25',
  'JP-WAGES:2026-10:initial': '2026-12-08', 'JP-WAGES:2026-10:full': '2026-12-23',
}

function release(family: string, vintage: string, url: string, locator: string, observed: string,
  observations: Observation[]): Release {
  const period = observations[0].period
  const date = scheduled[[family, period, vintage].join(':')]
  const plannedAt = date ? new Date(date + 'T08:30:00+09:00').toISOString() : null
  if (plannedAt && plannedAt > observed) throw new Error('not_due')
  return {
    family, period, vintage, sourceId: family === 'JP-WAGES' ? 'mhlw' : 'stat-jp', url, locator,
    zone, plannedAt, releasedAt: null, timeBasis: 'retrieval', firstSeenAt: observed, knownAt: observed, observations,
  }
}

function validate(period: string) {
  validateMonth(period)
  if (period > today().slice(0, 7)) throw new Error('not_due')
}

async function page(url: string, request: typeof fetch): Promise<Document | null> {
  const res = await request(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) })
    .catch(() => { throw new Error('read_failed') })
  if (res.status === 404) return null
  if (res.status !== 200) throw new Error('http_' + res.status)
  check(/^text\/html\b/i.test(res.headers.get('content-type') ?? '') && Number(res.headers.get('content-length')) <= 4_194_304)
  const bytes = await res.arrayBuffer().catch(() => { throw new Error('read_failed') })
  check(bytes.byteLength <= 4_194_304)
  try {
    return htmlDocument(new TextDecoder(url.startsWith(estat) ? 'utf-8' : 'shift_jis', { fatal: true }).decode(bytes))
  } catch { throw new Error('check_manually') }
}

function issueDate(year: string, month: string, day: string) {
  const iso = year + '-' + month.padStart(2, '0') + '-' + day.padStart(2, '0')
  check(Number.isFinite(Date.parse(iso)) && new Date(iso).toISOString().slice(0, 10) === iso && iso <= today())
  return iso
}

// Only a checked e-Stat identifier is taken from the directory. Never follow arbitrary page links.
function workbook(doc: Document, table: Table) {
  const links = Array.from(doc.querySelectorAll('article.stat-dataset_list-item a.js-data')).filter(a =>
    clean(a.textContent) === '月次' && clean(a.closest('article')?.textContent).includes(tables[table].title))
  if (!links.length) return null
  const id = links[0].getAttribute('data-value')
  check(links.length === 1 && id && /^\d{12}$/.test(id))
  const meta = new URL(links[0].getAttribute('href') ?? '', estat)
  check(meta.origin === estat)
  const params = meta.searchParams
  check(params.get('toukei') === '00200573' && params.get('tstat') === '000001243876'
    && params.get('stat_infid') === id && params.get('cycle') === '1')
  const path = '/stat-search/file-download?statInfId=' + id + '&fileKind=0'
  check(links[0].closest('article')?.querySelector('a[data-file_type="EXCEL"]')?.getAttribute('href') === path)
  return estat + path
}

async function cpiMonth(period: string, tokyo: boolean, request: typeof fetch): Promise<Release[]> {
  validate(period)
  const doc = await page(cpi + (tokyo ? 'index-t.html' : 'index-z.html'), request)
  if (!doc) return []
  // The Statistics Bureau also uses an image-only h1 for its site logo.
  const headings = Array.from(doc.querySelectorAll('h1')).filter(h => clean(h.textContent))
  check(headings.length === 1)
  const [heading] = headings
  const title = clean(heading.textContent)
  const header = /^2025年基準消費者物価指数(全国|東京都区部)(\d{4})年\(令和(\d+)年\)(\d{1,2})月分/.exec(title)
  check(header && header[1] === (tokyo ? '東京都区部' : '全国') && +header[2] === +header[3] + 2018)
  const latest = header[2] + '-' + header[4].padStart(2, '0')
  validate(latest)
  if (period > latest) return []
  const date = /(\d{4})年(\d{1,2})月(\d{1,2})日公表/.exec(tokyo ? clean(heading.nextElementSibling?.textContent) : title)
  check(date && (!tokyo || title.endsWith('(中旬速報値)')))
  const published = issueDate(date[1], date[2], date[3])
  check(published.slice(0, 7) >= latest)
  const href = Array.from(doc.querySelectorAll('a')).find(a => clean(a.textContent).startsWith('最新の詳細結果表'))?.getAttribute('href')
  check(href && /^https:\/\/www\.e-stat\.go\.jp\/stat-search\/files\?page=1&layout=datalist&lid=\d{12}$/.test(href))
  const directory = await page(href, request)
  if (!directory) return []
  const sheets: Table[] = tokyo ? ['1-2'] : ['1-1', '2-1']
  const present: Table[] = []
  const observations: Observation[] = []
  for (const table of sheets) {
    const url = workbook(directory, table)
    if (!url) continue
    const data = await fetchSheet(url, 3, request)
    if (!data) continue
    const items = prices(data, table, period, latest)
    if (items.length) {
      present.push(table)
      observations.push(...items)
    }
  }
  if (!observations.length) return []
  const vintage = tokyo ? (period === latest ? 'flash' : 'full') : 'current'
  const locator = '2025 年基准，表 ' + present.join('、') + '，月度同比，' + period +
    (vintage === 'flash' ? '，区部中旬速報' : '')
  return [release(tokyo ? 'JP-TOKYO' : 'JP-CPI', vintage, href, locator, clock(), observations)]
}

export function fetchJapanCpi(period: string, request: typeof fetch = fetch) {
  return cpiMonth(period, false, request)
}

export function fetchTokyoCpi(period: string, request: typeof fetch = fetch) {
  return cpiMonth(period, true, request)
}

function wagePath(period: string, stage: 'p' | 'r') {
  const era = String(+period.slice(0, 4) - 2018).padStart(2, '0')
  const token = period.slice(2, 4) + period.slice(5)
  const dir = labor + 'r' + era + '/' + token + stage + '/'
  return { page: dir + token + stage + '.html', sheet: 'xls/' + token + 't01' + stage + '.xlsx',
    real: 'xls/' + token + 't06' + stage + '.xlsx' }
}

export async function fetchWages(period: string, request: typeof fetch = fetch): Promise<Release[]> {
  validate(period)
  check(period >= '2020-01')
  const results: Release[] = []
  const era = +period.slice(0, 4) - 2018
  let firstDate: string | undefined
  for (const stage of ['p', 'r'] as const) {
    const url = wagePath(period, stage)
    const doc = await page(url.page, request)
    if (!doc) continue
    const initial = stage === 'p'
    const eraOnly = period < '2025-09'
    const label = eraOnly ? '令和' + era + '年' + Number(period.slice(5)) + '月'
      : monthLabel(period).replace('年', '(令和' + era + ')年')
    const titles = doc.querySelectorAll('h1')
    const title = '毎月勤労統計調査' + label + '分結果' + (initial ? '速報' : '確報')
    // Some preliminary issues include a separate seasonal bonus appendix.
    check(titles.length === 1 && [title, ...(initial ? [title + '等'] : [])].includes(clean(titles[0].textContent)))
    const stamp = clean(titles[0].nextElementSibling?.textContent)
    const match = /^(?:(\d{4})\(令和(\d+)\)|令和(\d+))年(\d{1,2})月(\d{1,2})日/.exec(stamp)
    check(match && !!match[3] === eraOnly && (eraOnly || +match[1] === 2018 + +match[2]))
    const date = issueDate(eraOnly ? String(2018 + +match[3]) : match[1], match[4], match[5])
    check(date.slice(0, 7) > period)
    if (initial) firstDate = date
    else if (firstDate) check(firstDate < date)
    const links = Array.from(doc.querySelectorAll('a')).filter(a => clean(a.textContent) === '時系列第1表賃金指数')
    check(links.length === 1 && links[0].getAttribute('href') === url.sheet)
    const rows = await fetchSheet(new URL(url.sheet, url.page).href, 1, request)
    if (!rows) continue
    const split = period < '2025-03'
    if (split) {
      const realLinks = Array.from(doc.querySelectorAll('a')).filter(a => clean(a.textContent) === '時系列第6表実質賃金指数')
      check(realLinks.length === 1 && realLinks[0].getAttribute('href') === url.real)
    }
    const real = split ? await fetchSheet(new URL(url.real, url.page).href, 1, request) : undefined
    if (real === null) continue
    const observations = wages(rows, period, initial, real)
    if (!observations.length) continue
    if (!initial) for (const row of observations) {
      row.before = results[0]?.observations.find(o => o.indicatorId === row.indicatorId)?.value ?? null
    }
    const locator = date + (initial ? ' 速報' : ' 确报') + '，时序表 ' + (split ? '1 与 6' : '1') + '，5 人以上，现金工资总额' +
      (period === '2024-01' && initial ? '，2024-04-02 更正前原稿' : '')
    results.push(release('JP-WAGES', initial ? 'initial' : 'full', url.page, locator, clock(), observations))
  }
  return results
}

// Extracted from the e-Stat worksheets and both original editions of the MHLW October issue.
const issue = estat + '/stat-search/files?page=1&layout=datalist&lid=000001497209'
export const japanSample: Release[] = [
  release('JP-CPI', 'current', issue, '2025 年基准，表 1-1、2-1，月度同比，2026-11', '2026-12-27T19:11:14.443Z', [
    { indicatorId: 'jp.core_cpi', period: '2026-11', value: 2.6, previous: 2.2, before: null },
    { indicatorId: 'jp.core_core_cpi', period: '2026-11', value: 2.2, previous: 2.2, before: null },
    { indicatorId: 'jp.cpi.energy', period: '2026-11', value: 7.7, previous: 2.2, before: null },
    { indicatorId: 'jp.cpi.services', period: '2026-11', value: 1.4, previous: 1.4, before: null },
  ]),
  release('JP-TOKYO', 'flash', issue, '2025 年基准，表 1-2，月度同比，2026-12，区部中旬速報', '2026-12-27T19:11:15.522Z', [
    { indicatorId: 'jp.tokyo.cpi', period: '2026-12', value: 3.1, previous: 2.8, before: null },
    { indicatorId: 'jp.tokyo.core_cpi', period: '2026-12', value: 3.1, previous: 2.8, before: null },
  ]),
  release('JP-WAGES', 'initial', wagePath('2026-10', 'p').page,
    '2026-12-08 速報，时序表 1，5 人以上，现金工资总额', '2026-12-27T19:11:16.592Z', [
      { indicatorId: 'jp.wages.nominal', period: '2026-10', value: 3.6, previous: 4.4, before: null },
      { indicatorId: 'jp.wages.real', period: '2026-10', value: 0.9, previous: 2, before: null },
    ]),
  release('JP-WAGES', 'full', wagePath('2026-10', 'r').page,
    '2026-12-23 确报，时序表 1，5 人以上，现金工资总额', '2026-12-27T19:11:17.244Z', [
      { indicatorId: 'jp.wages.nominal', period: '2026-10', value: 3.5, previous: 4.4, before: 3.6 },
      { indicatorId: 'jp.wages.real', period: '2026-10', value: 0.7, previous: 2, before: 0.9 },
    ]),
]
