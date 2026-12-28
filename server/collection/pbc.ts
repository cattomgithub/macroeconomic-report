import type { Release } from '../data/types.ts'
import { htmlDocument } from './documents.ts'

const origin = 'https://www.pbc.gov.cn'
const news = origin + '/goutongjiaoliu/113456/113469/'
const statistics = origin + '/diaochatongjisi/116219/116319/'
const attachments = origin + '/diaochatongjisi/attachDir/'
const dated = /^https:\/\/www\.pbc\.gov\.cn\/goutongjiaoliu\/113456\/113469\/(20\d{6})\d{11}\/index\.html$/
const attachment = /^https:\/\/www\.pbc\.gov\.cn\/diaochatongjisi\/attachDir\/(20\d\d)\/(0[1-9]|1[012])\/\d{19}\.htm$/
const published = new Map([
  ['2025-12', news + '2026011509294440745/index.html'],
  ['2026-01', news + '2026021314205610794/index.html'],
  ['2026-03', news + '2026041311133582598/index.html'],
  ['2026-06', news + '2026071512340454869/index.html'],
  ['2026-09', news + '2026101415422529740/index.html'],
  ['2026-11', news + '2026121415432414320/index.html'],
])
const locators = {
  'CN-AFRE': '金融统计数据报告，社会融资规模月末存量及同比，初步统计',
  'CN-MONEY': '金融统计数据报告，广义与狭义货币月末同比，注 5 可比口径',
  'CN-LOANS': '金融统计数据报告，人民币贷款增加额及分部门段落，单月明示',
  'CN-AFRE-FLOW': '社会融资规模增量统计表，当月行，社会融资规模增量及政府债券',
  'CN-LOAN-STOCK': '金融机构人民币信贷收支表，当月列，各项贷款及分部门中长期余额',
}
type Family = keyof typeof locators
type Reading = number | [number, number | null]

function release(family: Family, period: string, url: string, seen: string, publishedAt: string | null,
  values: Record<string, Reading>): Release {
  return {
    family, period, url, sourceId: 'pbc', zone: 'Asia/Shanghai', locator: locators[family],
    plannedAt: null, firstSeenAt: seen, knownAt: seen, releasedAt: publishedAt,
    timeBasis: publishedAt ? 'page' : 'retrieval', vintage: publishedAt ? 'release' : 'current',
    observations: Object.entries(values).map(([indicatorId, datum]) => {
      const [value, previous] = typeof datum === 'number' ? [datum, null] : datum
      return { indicatorId, period, value, previous, before: null }
    }),
  }
}

// 稿件来源：中国人民银行网站。Dated report values and the monthly tables have independent cutoffs.
const nov = '2026-11'
const novPage = [nov, published.get(nov)!, '2026-12-27T19:05:31.826Z', '2026-12-14T09:00:01.000Z'] as const
export const pbcSample = [
  release('CN-MONEY', ...novPage, { 'cn.m1.yoy': 4.2, 'cn.m2.yoy': 7.1 }),
  release('CN-AFRE', ...novPage, { 'cn.afre.stock': 470.67, 'cn.afre.stock.yoy': 7 }),
  release('CN-AFRE-FLOW', nov, attachments + '2026/12/2026121418022068355.htm', '2026-12-27T19:05:33.492Z', null,
    { 'cn.afre.monthly': [15998, 11487], 'cn.afre.government': [12977, 11835] }),
  release('CN-LOAN-STOCK', nov, attachments + '2026/12/2026121418035924319.htm', '2026-12-27T19:05:35.168Z', null, {
    'cn.loans.rmb.stock': [2835502.27, 2833303.57], 'cn.loans.households.stock': [627091.85, 628249.13],
    'cn.loans.enterprise.stock': [1252242.74, 1247640.13],
  }),
  release('CN-LOANS', '2026-01', published.get('2026-01')!, '2026-12-27T19:06:40.574Z', '2026-02-13T09:00:04.000Z',
    { 'cn.loans.rmb': 47100, 'cn.loans.households': 3469, 'cn.loans.enterprise': 31800 }),
]

function check(ok: unknown): asserts ok {
  if (!ok) throw Error('check_manually')
}

function unique<T>(items: T[]) {
  check(items.length === 1)
  return items[0]
}

const compact = (s: string) => s.replace(/\s+/g, '').replaceAll('（', '(').replaceAll('）', ')')

function names(period: string) {
  const year = period.slice(0, 4)
  const month = Number(period.slice(5))
  const alias = ({ 3: '一季度', 6: '上半年', 9: '前三季度', 12: '' } as Record<number, string>)[month]
  const labels = [month + '月']
  if (alias !== undefined) labels.push(alias)
  return labels.map(label => year + '年' + label + '金融统计数据报告')
}

function oneLink(links: string[]) {
  if (!links.length) return null
  const href = unique([...new Set(links.map(link => link.startsWith(origin + '/') ? link.slice(origin.length) : link))])
  check(href.startsWith('/') && !href.startsWith('//') && !href.includes('..') && !href.includes('\\'))
  return origin + href
}

function monthlyLoans(lines: string[], month: number) {
  // A quarter, YTD narrative, change in loan balances or an AFRE component is never a substitute.
  const rows = lines.filter(line => line.startsWith(month + '月份人民币贷款') && line.includes('分部门看'))
  if (!rows.length) return null
  const match = /^\d{1,2}月份人民币贷款(增加|减少)(\d+(?:\.\d{1,4})?)(万亿元|亿元)。分部门看，住户贷款[^；。]*?，中长期贷款(增加|减少)(\d+(?:\.\d{1,4})?)(万亿元|亿元)；企\(事\)业单位贷款[^；。]*?，中长期贷款(增加|减少)(\d+(?:\.\d{1,4})?)(万亿元|亿元)[，；。]/.exec(unique(rows))
  check(match)
  const amount = (offset: number) => {
    const signed = match[offset] === '增加' ? 1 : -1
    const value = Number(match[offset + 1])
    check(Number.isFinite(value))
    return signed * (match[offset + 2] === '万亿元' ? Math.round(value * 1e4) : value)
  }
  return { 'cn.loans.rmb': amount(1), 'cn.loans.households': amount(4), 'cn.loans.enterprise': amount(7) }
}

function checkSeen(seen: string) {
  check(Number.isFinite(Date.parse(seen)) && new Date(seen).toISOString() === seen && Date.parse(seen) <= Date.now())
}

export function parsePbcArticle(period: string, url: string, html: string, seen: string) {
  validMonth(period)
  checkSeen(seen)
  const doc = htmlDocument(html)
  const title = compact(unique([...doc.querySelectorAll('title')]).textContent)
  const heading = Array.from(doc.querySelectorAll('h2'), e => e.textContent).join('')
  check(names(period).includes(title) && compact(heading) === title
    && doc.querySelector('meta[name="ArticleTitle"]')?.getAttribute('content') === title)
  const article = unique([...doc.querySelectorAll('#zoom')])
  const day = doc.querySelector('meta[name="PubDate"]')?.getAttribute('content')
  check(day && dated.exec(url)?.[1] === day.replaceAll('-', '') && day.slice(0, 7) > period)
  const stamp = unique(doc.body.textContent.match(/20\d\d-\d\d-\d\d (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d/g) ?? [])
  check(stamp.startsWith(day + ' ') && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().startsWith(day))
  const publishedAt = new Date(stamp.replace(' ', 'T') + '+08:00').toISOString()
  check(seen >= publishedAt)
  const lines = Array.from(article.querySelectorAll('p'), p => compact(p.textContent))
  return { lines, publishedAt }
}

export function parsePbcReport(period: string, url: string, html: string, seen: string, loansOnly = false): Release[] {
  const { lines, publishedAt } = parsePbcArticle(period, url, html, seen)
  const month = Number(period.slice(5))
  if (loansOnly) {
    const values = monthlyLoans(lines, month)
    return values ? [release('CN-LOANS', period, url, seen, publishedAt, values)] : []
  }
  const stockDates = [period.slice(0, 4) + '年' + month + '月末']
  if (month === 12) stockDates.push(period.slice(0, 4) + '年末')
  const stocks = unique(lines.filter(p => stockDates.some(date => p.startsWith('初步统计，' + date + '社会融资规模存量'))))
  const values = /社会融资规模存量为(\d+(?:\.\d+)?)万亿元，同比(增长|下降)(\d+(?:\.\d+)?)%/.exec(stocks)
  const balances = unique(lines.filter(p => p.startsWith(month + '月末，广义货币(M2)')))
  const money = /^\d{1,2}月末，广义货币\(M2\)余额\d+(?:\.\d+)?万亿元，同比(增长|下降)(\d+(?:\.\d+)?)%。狭义货币\(M1\)余额\d+(?:\.\d+)?万亿元，同比(增长|下降)(\d+(?:\.\d+)?)%/.exec(balances)
  check(values && money && lines.some(p => p.includes('2025年1月份数据起') && p.includes('个人活期存款、非银行支付机构客户备付金')))
  const rate = (dir: string, n: string) => numeric(n) * (dir === '下降' ? -1 : 1)
  return [
    release('CN-MONEY', period, url, seen, publishedAt, {
      'cn.m1.yoy': rate(money[3], money[4]), 'cn.m2.yoy': rate(money[1], money[2]),
    }),
    release('CN-AFRE', period, url, seen, publishedAt, {
      'cn.afre.stock': numeric(values[1]), 'cn.afre.stock.yoy': rate(values[2], values[3]),
    }),
  ]
}

const sheetKinds = {
  'CN-AFRE-FLOW': { title: '社会融资规模增量统计表', menu: '社会融资规模', code: 'shrzgm' },
  'CN-LOAN-STOCK': { title: '金融机构人民币信贷收支表', menu: '金融机构信贷收支统计', code: 'jrjgxdsztj' },
}
type SheetKind = keyof typeof sheetKinds

function numeric(cell: string) {
  check(/^-?\d{1,10}(?:\.\d{1,4})?$/.test(cell))
  return Number(cell)
}

function monthlyRow(rows: string[][], period: string) {
  const key = period.replace('-', '.')
  return unique(rows.filter(r => r[0] === key))
}

function afreFlow(rows: string[][], period: string) {
  check(rows[2][0] === '单位：亿元人民币' && rows[4][0] === '项目Items月份Month')
  // The first cell spans all three header rows. It is absent from the name row.
  check(rows[5][0] === '社会融资规模增量' && rows[5][7] === '政府债券' &&
    rows[6][0] === 'AFRE(flow)' && rows[6][7] === 'Governmentbonds')
  const current = monthlyRow(rows, period)
  if (!current[1] && !current[8]) return null
  const prior = period.endsWith('-01') ? null : monthlyRow(rows, period.slice(0, 5) + String(+period.slice(5) - 1).padStart(2, '0'))
  const read = (i: number): Reading => [numeric(current[i]), prior?.[i] ? numeric(prior[i]) : null]
  return { 'cn.afre.monthly': read(1), 'cn.afre.government': read(8) }
}

function loanStock(rows: string[][], period: string) {
  check(rows[2].join('') === '单位：亿元')
  const header = unique(rows.filter(row => row[0] === '项目Item'))
  const column = Number(period.slice(5))
  for (let i = 1; i <= 12; i++) check(header[i] === period.slice(0, 4) + '.' + String(i).padStart(2, '0'))
  const locate = (name: string) => unique(rows.filter(r => r[0].startsWith(name)))
  const total = locate('一、各项贷款TotalLoans')
  const resident = locate('1.住户贷款')
  const enterprise = locate('2.企(事)业单位贷款')
  const other = locate('3.非银行业金融机构贷款')
  check(rows.indexOf(total) < rows.indexOf(resident) && rows.indexOf(resident) < rows.indexOf(enterprise)
    && rows.indexOf(enterprise) < rows.indexOf(other))
  const term = (begin: string[], end: string[]) =>
    unique(rows.slice(rows.indexOf(begin), rows.indexOf(end)).filter(row => row[0].startsWith('(2)中长期贷款')))
  const households = term(resident, enterprise)
  const companies = term(enterprise, other)
  const read = (r: string[]): Reading => {
    const amount = numeric(r[column])
    check(amount >= 0)
    return [amount, column > 1 && r[column - 1] ? numeric(r[column - 1]) : null]
  }
  if ([total, households, companies].every(r => !r[column])) return null
  return { 'cn.loans.rmb.stock': read(total), 'cn.loans.households.stock': read(households),
    'cn.loans.enterprise.stock': read(companies) }
}

export function parsePbcTable(family: SheetKind, period: string, url: string, html: string, seen: string): Release[] {
  validMonth(period)
  checkSeen(seen)
  check(attachment.test(url) && Object.hasOwn(sheetKinds, family))
  const table = unique([...htmlDocument(html).querySelectorAll('table')])
  const rows = Array.from(table.rows, row =>
    Array.from(row.cells).filter(c => c.localName === 'td').map(c => compact(c.textContent)))
  check(rows.length > 7 && rows[0][0] === sheetKinds[family].title)
  const data = family === 'CN-AFRE-FLOW' ? afreFlow(rows, period) : loanStock(rows, period)
  return data ? [release(family, period, url, seen, null, data)] : []
}

const maxBytes = 2_097_152
async function read(url: string, request: typeof fetch) {
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(20_000),
    headers: { 'User-Agent': 'macroeconomic-report/0.1 (personal study)' } })
    .catch(() => { throw Error('read_failed') })
  if (response.status === 404) return null
  if (response.status !== 200) throw Error('http_' + response.status)
  check(!response.redirected && (!response.url || response.url === url)
    && /^text\/html\b/i.test(response.headers.get('content-type') ?? '')
    && Number(response.headers.get('content-length')) <= maxBytes)
  const bytes = Buffer.from(await response.arrayBuffer().catch(() => { throw Error('read_failed') }))
  check(bytes.length <= maxBytes)
  const charset = /charset=["']?gb(?:2312|k|18030)/i.test(bytes.subarray(0, 1024).toString('latin1')) ? 'gb18030' : 'utf-8'
  try {
    return new TextDecoder(charset, { fatal: true }).decode(bytes)
  } catch {
    throw Error('check_manually')
  }
}

function validMonth(period: string) {
  check(/^20\d\d-(0[1-9]|1[012])$/.test(period) && period >= '2025-01')
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date())
  if (period >= today.slice(0, 7)) throw Error('not_due')
}

async function discoverReport(period: string, request: typeof fetch) {
  const wanted = names(period)
  const next = news + '11040-2.html'
  for (const page of [news + 'index.html', next]) {
    const directory = await read(page, request)
    if (!directory) break
    const doc = htmlDocument(directory)
    const links = [...doc.querySelectorAll('a[href]')]
    const selected = links.filter(e => wanted.includes(compact(e.getAttribute('title') ?? e.textContent)))
    const url = oneLink(selected.map(e => e.getAttribute('href')!))
    if (url) return url
    // Follow just the advertised second page when the first page only contains
    // news after the reference month. Never evaluate pagination scripts.
    if (page === next || !doc.querySelector('a[tagname="' + new URL(next).pathname + '"]')) break
    const dates = links.map(a => dated.exec(origin + a.getAttribute('href'))?.[1]).filter(d => d !== undefined)
    if (!dates.length || dates.some(d => d.slice(0, 6) <= period.replace('-', ''))) break
  }
  return null
}

export async function readPbcReport(period: string, request: typeof fetch) {
  validMonth(period)
  const url = published.get(period) ?? await discoverReport(period, request)
  if (!url) return null
  check(dated.test(url))
  const html = await read(url, request)
  return html ? { url, html, seen: new Date().toISOString() } : null
}

async function readReport(period: string, request: typeof fetch, loansOnly: boolean) {
  const page = await readPbcReport(period, request)
  return page ? parsePbcReport(period, page.url, page.html, page.seen, loansOnly) : []
}

async function readTable(family: SheetKind, period: string, request: typeof fetch, menus: Map<string, string>) {
  const { title, menu, code } = sheetKinds[family]
  const year = period.slice(0, 4)
  const address = menus.get(menu) ?? (year === '2026' ? statistics + '2026ntjsj/' + code + '/index.html' : null)
  if (!address) return []
  const directory = await read(address, request)
  let url: string | null = null
  if (directory !== null) {
    const doc = htmlDocument(directory)
    const rows = [...doc.querySelectorAll('a[href]')].filter(a => compact(a.textContent) === 'htm'
      && compact(a.closest('tr')?.textContent ?? '').startsWith(title))
    url = oneLink(rows.map(a => a.getAttribute('href')!))
  }
  if (!url) url = pbcSample.find(r => r.family === family && r.period === period)?.url ?? null
  if (!url) return []
  check(attachment.test(url))
  const html = await read(url, request)
  return html ? parsePbcTable(family, period, url, html, new Date().toISOString()) : []
}

function annualMenus(html: string, year: string) {
  const doc = htmlDocument(html)
  let active = false
  const links = new Map<string, string>()
  for (const e of doc.querySelectorAll('a[href]')) {
    const title = compact(e.textContent)
    if (/^20\d\d年统计数据$/.test(title)) active = title === year + '年统计数据'
    if (!active || !Object.values(sheetKinds).some(s => s.menu === title)) continue
    const url = oneLink([e.getAttribute('href')!])
    check(url && url.startsWith(statistics) && /^[a-z0-9]+\/[a-z0-9]+\/index\.html$/.test(url.slice(statistics.length))
      && !links.has(title))
    links.set(title, url)
  }
  return links
}

export async function fetchPbc(period: string, request: typeof fetch = fetch): Promise<Release[]> {
  const records = await readReport(period, request, false)
  const index = await read(statistics + 'index.html', request)
  const menus = annualMenus(index ?? '', period.slice(0, 4))
  for (const kind of ['CN-AFRE-FLOW', 'CN-LOAN-STOCK'] as const) {
    records.push(...await readTable(kind, period, request, menus))
  }
  return records
}

export async function fetchPbcLoans(period: string, request: typeof fetch = fetch): Promise<Release[]> {
  return readReport(period, request, true)
}

export { read as readPbcPage }
