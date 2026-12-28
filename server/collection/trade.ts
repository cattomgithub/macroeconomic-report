import { htmlDocument, xmlDocument } from './documents.ts'
import type { Indicator, Release, Source } from '../data/types.ts'
import { localDate, validateMonth } from './csv.ts'
import { fetchPdfText } from './pdfText.ts'

const chinaTable = 'https://data.mofcom.gov.cn/hwmy/imexmonth.shtml'
const endpoint = 'https://data.mofcom.gov.cn/datamofcom/front/totalmonth/query'
const japanIndex = 'https://www.customs.go.jp/toukei/shinbun/happyou_e.htm'
const zoneCN = 'Asia/Shanghai', zoneJP = 'Asia/Tokyo'

export const tradeSources: Source[] = [
  { id: 'mofcom', name: '中国海关总署（商务部商务数据中心）', usage: '文章来源：商务部网站。仅摘录月表当月美元金额同比。' },
  { id: 'customs-jp', name: 'Ministry of Finance, Japan, Trade Statistics of Japan',
    usage: '本项目摘编日本海关月表，贸易差额从百万日元换算为亿日元，保留发布版本。' },
]
const common = {
  dimension: '外部贸易', frequency: '月', change: '同比', unit: '%', adjustment: '未季调',
  annualized: false, validFrom: null,
} as const
export const tradeIndicators: Indicator[] = [
  ...[['exports', '出口'], ['imports', '进口']].flatMap(([key, label]) => [
    { ...common, id: 'cn.' + key + '.yoy', family: 'CN-TRADE', economy: '中国', sourceId: 'mofcom',
      name: label + '金额', basis: '美元计价，货物' + label + '金额当月同比，排除合并月', adjustment: '未注明', level: 'S' as const },
    { ...common, id: 'jp.' + key + '.yoy', family: 'JP-TRADE', economy: '日本', sourceId: 'customs-jp',
      name: label, basis: '日元计价，货物' + label + '金额当月同比', level: 'A' as const },
  ]),
  { ...common, id: 'jp.trade.balance', family: 'JP-TRADE', economy: '日本', sourceId: 'customs-jp',
    name: '贸易收支', basis: '海关商品贸易差额，未季调', change: '当月金额', unit: '亿日元', level: 'A' },
]

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('check_manually')
}

async function get(url: string, type: RegExp, request: typeof fetch, body?: URLSearchParams) {
  const res = await request(url, { method: body ? 'POST' : 'GET', body, redirect: 'error', signal: AbortSignal.timeout(20_000) })
    .catch(() => { throw new Error('read_failed') })
  if (res.status === 404) return null
  if (res.status !== 200) throw new Error('http_' + res.status)
  check(type.test(res.headers.get('content-type') ?? '') && Number(res.headers.get('content-length')) <= 2097152)
  const text = await res.text().catch(() => { throw new Error('read_failed') })
  check(Buffer.byteLength(text) <= 2097152)
  return text
}

function row(indicatorId: string, period: string, value: number) {
  return { indicatorId, period, value, previous: null, before: null }
}
function china(period: string, seen: string, exports: number, imports: number): Release {
  return {
    family: 'CN-TRADE', period, sourceId: 'mofcom', url: chinaTable, vintage: 'current', zone: zoneCN,
    locator: '海关总署，货物进出口月度统计 ' + period + '，美元金额当月同比 export_per、import_per',
    knownAt: seen, firstSeenAt: seen, timeBasis: 'retrieval', plannedAt: null, releasedAt: null,
    observations: [row('cn.exports.yoy', period, exports), row('cn.imports.yoy', period, imports)],
  }
}

export async function fetchChinaTrade(period: string, request: typeof fetch = fetch) {
  validateMonth(period)
  if (period >= localDate(zoneCN, new Date().toISOString()).slice(0, 7)) throw new Error('not_due')
  // January/February need separate evidence that the comparison is for a single month.
  if (period.slice(-2) < '03') throw new Error('combined_period')
  const date = period.replace('-', '')
  const text = await get(endpoint, /^application\/json\b/i, request, new URLSearchParams({ startDate: date, endDate: date }))
  if (!text) return []
  try {
    const [rows] = JSON.parse(text)
    check(Array.isArray(rows) && rows.length <= 1)
    if (!rows.length) return []
    const [r] = rows
    check(r.trade_date === date && r.type === '月度统计')
    const { export_value: x, import_value: m, total_value: total, imexgap_value: balance, export_per: ex, import_per: im } = r
    if (ex === null && im === null) return []
    check([x, m, ex, im, total, balance].every(Number.isFinite) && x >= 0 && m >= 0 && im >= -100 && ex >= -100
      && Math.abs(x + m - total) <= 0.021 && Math.abs(x - m - balance) <= 0.021)
    return [china(period, new Date().toISOString(), ex, im)]
  } catch { throw new Error('check_manually') }
}

const editions = {
  '4': ['initial', '(Provisional)'],
  '5': ['second', '(Exports:Detailed Data;Imports:Provisional(HS-code Basis))'],
  '6': ['full', '(Detailed Data)'],
  '7': ['fixed', '(Fixed Annual)'],
} as const
type Edition = keyof typeof editions
const name = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'long', timeZone: 'UTC' })
const issueDay = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' })
function japanUrl(period: string, code: Edition) {
  return new URL('./trade-st_e/' + period.slice(0, 4) + '/' + period.replace('-', '') + code + 'e.xml', japanIndex).href
}
function japanese(period: string, code: Edition, publicationDay: string, seen: string, exports: number,
  imports: number, balance: number, summaryUrl?: string): Release {
  return {
    family: 'JP-TRADE', period, sourceId: 'customs-jp', url: summaryUrl ?? japanUrl(period, code), vintage: editions[code][0],
    locator: summaryUrl ? '貿易統計（速報）の概要，第 1 页，' + publicationDay + '，总额原值，差额原单位整数亿日元'
      : 'Value of Exports and Imports，表 1，' + publicationDay + ' ' + editions[code][1] + '，差额原单位百万日元',
    zone: zoneJP, knownAt: seen, firstSeenAt: seen, timeBasis: 'retrieval', plannedAt: null, releasedAt: null,
    observations: [row('jp.exports.yoy', period, exports), row('jp.imports.yoy', period, imports),
      row('jp.trade.balance', period, summaryUrl ? balance : balance / 100)],
  }
}

function parseJapan(period: string, code: Edition, xml: string, seen: string) {
  const table = xmlDocument(xml).querySelectorAll('hodoxml > sogakutsuki[name="pg1"]')
  check(table.length === 1)
  const getText = (selector: string) => {
    const cell = table[0].querySelectorAll(selector)
    check(cell.length === 1)
    return cell[0].textContent.trim()
  }
  const expected = name.format(Date.parse(period + '-01'))
  const lastYear = name.format(Date.UTC(+period.slice(0, 4) - 1, +period.slice(-2) - 1, 1))
  const day = getText('kohyoymd')
  check(/^[A-Za-z]+ \d{1,2}, 20\d\d$/.test(day))
  const stamp = Date.parse(day + ' UTC')
  check(Number.isFinite(stamp) && issueDay.format(stamp) === day)
  const published = new Date(stamp).toISOString().slice(0, 10)
  check(published <= localDate(zoneJP, seen) && published.slice(0, 7) > period)
  check(getText('title') === 'Value of Exports and Imports ' + expected + ' ' + editions[code][1]
    && getText('taishoymtonen') === expected && getText('taishoymzennen') === lastYear)
  const amount = (key: string) => {
    const text = getText(key)
    check(/^[△-]?\d{1,3}(,\d{3})*$/.test(text))
    return Number(text.replace('△', '-').replaceAll(',', ''))
  }
  const change = (key: string) => {
    const current = amount(key + ' > sogakutonen'), prior = amount(key + ' > sogakuzennen')
    const label = getText(key + ' > nobiritsu')
    check(/^[△-]?\d+(\.\d+)?$/.test(label) && current >= 0 && prior > 0)
    const yoy = Number(label.replace('△', '-'))
    check(Math.abs((current / prior - 1) * 100 - yoy) < 0.051)
    return yoy
  }
  const balance = amount('sashihiki > sogakutonen')
  check(Math.abs(amount('export > sogakutonen') - amount('import > sogakutonen') - balance) <= 1)
  return { published, release: japanese(period, code, published, seen, change('export'), change('import'), balance) }
}

// The Japanese summary is preserved when the English provisional XML
// has expired. Only the first, unadjusted total block carries these units.
export function parseJapanTradeSummary(period: string, text: string, seen: string) {
  check(/^2024-0[1-5]$/.test(period))
  const clean = text.normalize('NFKC').replace(/\s/g, '')
  const heading = /^令和6年(\d+)月(\d+)日財務省報道発表令和6年(\d+)月分貿易統計\(速報\)の概要/.exec(clean)
  check(heading && +heading[3] === +period.slice(5) && +heading[1] === +heading[3] + 1)
  const published = '2024-' + heading[1].padStart(2, '0') + '-' + heading[2].padStart(2, '0')
  check(Number.isFinite(Date.parse(published)) && new Date(published).toISOString().startsWith(published) &&
    published <= localDate(zoneJP, seen))
  const block = /●総額(.*?)\(注\)伸率及び増加・減少は、断りなき場合は、対前年同月比による。季節調整値/.exec(clean)?.[1]
  check(block)
  const cells = [...block.matchAll(/(輸出|輸入|差引)金額(▲)?(?:(\d{1,2})兆)?(\d{1,3}|\d,\d{3})億円/g)]
  check(cells.map(m => m[1]).join() === '輸出,輸入,差引')
  const amount = (cell: RegExpExecArray) => {
    const value = Number(cell[3] ?? 0) * 10_000 + Number(cell[4].replace(',', ''))
    return cell[2] ? -value : value
  }
  const change = (cell: RegExpExecArray) => {
    const match = /^([▲+])(\d{1,3}\.\d)%/.exec(block.slice(cell.index + cell[0].length))
    check(match)
    const value = (match[1] === '▲' ? -1 : 1) * Number(match[2])
    check(value >= -100)
    return value
  }
  const [x, m, balance] = cells.map(amount)
  check(x >= 0 && m >= 0 && Math.abs(x - m - balance) <= 1)
  const url = new URL('./trade-st/gaiyo2024_' + period.slice(5) + '.pdf', japanIndex).href
  return { published, release: japanese(period, '4', published, seen, change(cells[0]), change(cells[1]), balance, url) }
}

async function summary(period: string, request: typeof fetch) {
  const path = './trade-st/gaiyo2024_' + period.slice(5) + '.pdf'
  const menu = await get(new URL('./happyou.htm', japanIndex).href, /^text\/html\b/i, request)
  if (!menu || !htmlDocument(menu).querySelector('a[href="' + path + '"]')) return null
  const text = await fetchPdfText(new URL(path, japanIndex).href, 1, request)
  return text ? parseJapanTradeSummary(period, text, new Date().toISOString()) : null
}

export async function fetchJapanTrade(period: string, request: typeof fetch = fetch): Promise<Release[]> {
  validateMonth(period)
  if (period >= localDate(zoneJP, new Date().toISOString()).slice(0, 7)) throw new Error('not_due')
  const directory = await get(japanIndex, /^text\/html\b/i, request)
  if (!directory) return []
  const links = new Set([...htmlDocument(directory).querySelectorAll('a[href]')].map(el => el.getAttribute('href')))
  // Only the monthly series qualifies. Never select the ten/twenty-day releases.
  const stages = ['4', '5', '6', '7'] as const
  const code = stages.findLast(c => links.has('./trade-st_e/' + period.slice(0, 4)
    + '/' + period.replace('-', '') + c + 'e.xml'))
  if (!code) return []
  const reports: Release[] = []
  let last = ''
  for (const edition of stages) {
    if (edition > code) break
    const xml = await get(japanUrl(period, edition), /^(application|text)\/xml\b/i, request)
    const issue = xml ? parseJapan(period, edition, xml, new Date().toISOString())
      : edition === '4' && /^2024-0[1-5]$/.test(period) ? await summary(period, request) : null
    if (!issue) {
      // Old intermediate files may expire. Never mark a historical task
      // complete if the release that the current directory advertises is missing.
      if (edition === code) throw new Error('http_404')
      continue
    }
    check(issue.published > last)
    last = issue.published
    reports.push(issue.release)
  }
  return reports
}

export const tradeSample = [
  china('2026-11', '2026-12-27T19:06:26.040Z', 30.2, 41.8),
  japanese('2026-11', '4', '2026-12-16', '2026-12-27T19:05:22.578Z', 11.5, 27.5, -1216590),
  japanese('2026-11', '5', '2026-12-25', '2026-12-27T19:05:22.388Z', 11.5, 27.5, -1221972),
]
