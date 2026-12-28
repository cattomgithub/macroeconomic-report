import { htmlDocument } from './documents.ts'
import type { Observation, Release } from '../data/types.ts'
import { check, gdpValues, one, tradeValues } from './beaTables.ts'
import { earlierGdp, earlierGdpValues, type GdpVintage } from './beaGdpHistory.ts'
import { fetchSheet } from './workbook.ts'
import { localDate, validateMonth } from './csv.ts'

const base = 'https://www.bea.gov'
const zone = 'America/New_York'
const months = 'January February March April May June July August September October November December'.split(' ')
const quarters = ['1st', '2nd', '3rd', '4th']
const estimates = { initial: 'Advance', second: 'Second', third: 'Third' }
type Vintage = keyof typeof estimates
const clean = (text: string) => text.replace(/\s+/g, ' ').replace(/\s+([,.])/g, '$1').trim()
const numeric = (value: string) => {
  check(/^-?\d+\.\d$/.test(value) && Number.isFinite(+value))
  return +value
}

const combinedPath = '/news/2026/personal-income-and-outlays-october-and-november-2025'
const textOnly = new Map([
  ['/news/2025/personal-income-and-outlays-december-2024','2025-01-31'],
  ['/news/2025/personal-income-and-outlays-january-2025','2025-02-28'],
])
// 10:00 ET applies only to these dated income bulletins, including the
// delayed September release and the combined October/November release.
const lateIncome = new Map([
  ['/news/2024/personal-income-and-outlays-october-2024','2024-11-27'],
  ['/news/2025/personal-income-and-outlays-march-2025','2025-04-30'],
  ['/news/2025/personal-income-and-outlays-september-2025','2025-12-05'],
  [combinedPath,'2026-01-22'],
])

function publication(raw: string, period: string, seen: string, path: string) {
  const stamp = /^EMBARGOED UNTIL RELEASE AT (8:30|10:00) (?:a\.m\.|A\.M\.) (EDT|EST), (\w+),? ([A-Z][a-z]+) (\d{1,2}), (\d{4})\.?$/.exec(raw)
  check(stamp)
  const [, clock, tz, weekday, month, day, year] = stamp
  const date = year + '-' + String(months.indexOf(month) + 1).padStart(2, '0') + '-' + day.padStart(2, '0')
  const late = lateIncome.get(path)
  check(late ? date === late && clock === '10:00' : clock === '8:30')
  const instant = new Date(date + 'T' + clock.padStart(5,'0') + ':00' + (tz === 'EDT' ? '-04:00' : '-05:00'))
  check(Number.isFinite(+instant) && localDate(zone, instant.toISOString()) === date)
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long', hour: 'numeric', hourCycle: 'h23' })
    .formatToParts(instant)
  const end = period.includes('Q') ? period.slice(0, 5) + String(Number(period[6]) * 3).padStart(2, '0') : period
  check(parts.some(p => p.type === 'weekday' && p.value === weekday)
    && parts.some(p => p.type === 'hour' && Number(p.value) === (late ? 10 : 8)) && date.slice(0, 7) > end)
  if (instant.toISOString() > seen) throw new Error('not_due')
  return { releasedAt: instant.toISOString(), date, published: month + ' ' + Number(day) + ', ' + year }
}

async function article(path: string, period: string, request: typeof fetch) {
  const url = base + path
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) })
    .catch(() => { throw new Error('read_failed') })
  if (response.status === 404) return null
  if (response.status !== 200) throw new Error('http_' + response.status)
  check(/^text\/html\b/i.test(response.headers.get('content-type') ?? '') &&
    !(Number(response.headers.get('content-length')) > 524_288))
  const html = await response.text().catch(() => { throw new Error('read_failed') })
  const seen = new Date().toISOString()
  check(html.length <= 524_288)
  const doc = htmlDocument(html)
  const root = one(Array.from(doc.querySelectorAll('article[about="' + path + '"]')))
  const title = clean(Array.from(root.querySelectorAll('h1')).at(-1)?.textContent ?? '')
  const stamp = one(Array.from(root.querySelectorAll('.field--name-field-release-date')))
  const time = publication(clean(stamp.textContent), period, seen, path)
  const table = root.querySelector('table')
  check(table || textOnly.get(path) === time.date)
  const rows = table ? Array.from(table.querySelectorAll('tr'), r => Array.from(r.cells, c => clean(c.textContent))) : []
  const paragraphs = Array.from(root.querySelectorAll('p'), p => clean(p.textContent))
  const links = Array.from(root.querySelectorAll('a[href]'), a => a.getAttribute('href')!)
  return { ...time, url, title, seen, period, rows, paragraphs, links, tableText: clean(table?.textContent ?? '') }
}

type Article = NonNullable<Awaited<ReturnType<typeof article>>>
type Value = { value: number, previous: number | null, before?: number | null }

function release(page: Pick<Article, 'url' | 'period' | 'seen' | 'releasedAt'>, family: string, vintage: string,
  locator: string, data: Record<string, Value>, knownAt = new Date().toISOString()): Release {
  const observations: Observation[] = Object.entries(data).map(([indicatorId, row]) => ({
    indicatorId, period: page.period, value: row.value, previous: row.previous, before: row.before ?? null,
  }))
  return { family, sourceId: 'bea', vintage, period: page.period, url: page.url, locator, zone,
    plannedAt: null, releasedAt: page.releasedAt, firstSeenAt: page.seen, knownAt, timeBasis: 'embargo', observations }
}

function monthly(period: string, trade = false) {
  validateMonth(period)
  if (period >= localDate(zone, new Date().toISOString()).slice(0, 7)) throw new Error('not_due')
  const year = period.slice(0, 4), n = Number(period.slice(5)), month = months[n - 1]
  const yearPublished = Number(year) + Number(n === 12 || (trade && (n === 11 || period === '2025-10')))
  const text = month + (trade && n === 12 ? ' and Annual ' : ' ') + year
  return { year, month, text, path: '/news/' + yearPublished + '/' + (trade ?
    'us-international-trade-goods-and-services-' : 'personal-income-and-outlays-') + text.toLowerCase().replaceAll(' ', '-') }
}

const shortMonths = 'Jan. Feb. Mar. Apr. May June July Aug. Sept. Oct. Nov. Dec.'.split(' ')
const priceKeys = ['us.pce','us.core_pce']
const monthlyPrefix = 'From the preceding month,'
const annualPrefix = 'From the same month one year ago,'
const priceLocator = 'Personal Income and Related Measures，PCE 价格两行及正文环比、同比段落'

function pricePair(page: Article, month: string, prefix: string, rounded?: number[]) {
  const line = one(page.paragraphs.filter(p => p.startsWith(prefix)))
  const parts = line.split('. Excluding food and energy, ')
  const intro = prefix + ' the PCE price index ' +
    (page.period === '2025-01' && prefix === annualPrefix ? '' : 'for ') + month + ' '
  const core = 'the PCE price index '
  check(parts.length === 2 && parts[0].startsWith(intro) && parts[1].startsWith(core))
  // Anchor the change to the index. Older paragraphs mention other price
  // movements (goods and services) before they report the core index.
  return [parts[0].slice(intro.length), parts[1].slice(core.length)].map((sentence,i) => {
    const change = /^(?:also )?(increased|decreased) (\d+\.\d) percent\b/.exec(sentence)
    if (change) return (change[1] === 'decreased' ? -1 : 1) * +change[2]
    if (/^was unchanged\b/.test(sentence)) return 0
    // The rounded figure comes from the table, never from a verbal bound.
    check(/^(?:increased|decreased) (?:by )?less than 0\.1 percent\b/.test(sentence) && rounded?.[i] === 0)
    return rounded[i]
  })
}

function priceRows(page: Article, columns: number) {
  return ['PCE price index','PCE price index excluding food and energy'].map(label => {
    const row = one(page.rows.filter(r => r[0]?.replace(',', '') === label))
    check(row.length === columns + 1)
    return row.slice(1).map(numeric)
  })
}

function monthlyTable(page: Article, month: string) {
  const {rows, period} = page
  const m = months.indexOf(month)
  const previous = (m + 11) % 12
  if (!rows.length) {
    check(textOnly.get(new URL(page.url).pathname) === page.date)
    return null
  }
  if (period >= '2024-01' && period <= '2024-11') {
    check(rows[0].join('|') === (m < 4 ? '|2023|2024' : '|2024') && rows[1]?.length === 5 &&
      rows[1].every((name,i) => name === shortMonths[(m + 8 + i) % 12]) &&
      rows[2]?.[0] === 'Percent change from preceding month')
    const groups = rows.filter(r => r[0] === 'Price indexes:')
    check(groups.length === 2 && !groups[0][1] && groups[1][1] === 'Percent change from month one year ago')
    const [mom,yoy] = groups.map(header => ['PCE','PCE, excluding food and energy'].map((name,i) => {
      const row = rows[rows.indexOf(header) + 1 + i]
      check(row?.[0] === name && row.length === 6)
      return row.slice(1).map(numeric)
    }))
    return {mom,yoy, locator:'Price indexes，五个月表的月环比和同比两组，正文交叉核验'}
  }
  if (period >= '2025-02' && period <= '2025-09') {
    const heading = /^Personal Income and Related Measures\s*\[Percent change from (\w+\.?) to (\w+\.?)\]$/i.exec(rows[0][0])
    check(heading && [months[previous],shortMonths[previous]].includes(heading[1]) &&
      [month,shortMonths[m]].includes(heading[2]))
    return {mom:priceRows(page,1), yoy:null, locator:priceLocator}
  }
  check(/Percent change from preceding month/i.test(page.tableText))
  const header = one(rows.filter(row => row.at(-1) === month))
  check(header.at(-2) === months[previous])
  return {mom:priceRows(page,header.length-1), yoy:null, locator:priceLocator}
}

// This one shutdown-related release publishes separate October and November
// figures. Require its explicit table columns and both comparison sentences.
function combinedPrices(page: Article) {
  check(page.title === 'Personal Income and Outlays, October and November 2025' &&
    /Percent change from preceding month/i.test(page.tableText) && page.rows[1]?.join('|') === '|October|November')
  const text = (prefix: string) => {
    const lead = prefix + ' the PCE price index increased '
    const line = one(page.paragraphs.filter(p => p.startsWith(lead)))
    const parts = line.slice(lead.length).split('. Excluding food and energy, the PCE price index also increased ')
    check(parts.length === 2)
    return parts
  }
  const monthly = text(monthlyPrefix)
  check(monthly[1].includes('imputed missing BLS October prices'))
  const annual = text(annualPrefix)
  const mom = [/^(\d+\.\d) percent in both October and November$/, /^(\d+\.\d) percent in both months\./]
  const yoy = [/^(\d+\.\d) percent in October, followed by an increase of (\d+\.\d) percent in November$/,
    /^(\d+\.\d) percent followed by an increase of (\d+\.\d) percent\.$/]
  const column = page.period === '2025-10' ? 0 : 1
  const table = priceRows(page,2)
  const values: Record<string, Value> = {}
  for (const [i,key] of priceKeys.entries()) {
    const m = mom[i].exec(monthly[i]), y = yoy[i].exec(annual[i])
    check(m && y && table[i].every(n => n === numeric(m[1])))
    values[key + '.mom'] = {value:table[i][column], previous:column ? table[i][0] : null}
    values[key + '.yoy'] = {value:numeric(y[column+1]), previous:column ? numeric(y[1]) : null}
  }
  return release(page,'US-PCE','release','2025 年 10、11 月合并稿，' + (column ? 'November' : 'October') +
    ' 列及同比段落。BEA 对 10 月缺失的 BLS 价格作了估算',values)
}

export async function fetchPce(period: string, request: typeof fetch = fetch): Promise<Release[]> {
  const { month, text, path } = monthly(period)
  const combined = period === '2025-10' || period === '2025-11'
  const page = await article(combined ? combinedPath : path, period, request)
  if (!page) return []
  if (combined) return [combinedPrices(page)]
  check(page.title === 'Personal Income and Outlays, ' + text)
  const table = monthlyTable(page,month)
  const mom = pricePair(page,month,monthlyPrefix,table?.mom.map(r => r.at(-1)!))
  const yoy = pricePair(page,month,annualPrefix)
  const values: Record<string, Value> = {}
  for (const [i,key] of priceKeys.entries()) {
    if (table) check(table.mom[i].at(-1) === mom[i] && (!table.yoy || table.yoy[i].at(-1) === yoy[i]))
    values[key + '.mom'] = { value: mom[i], previous: table?.mom[i].at(-2) ?? null }
    values[key + '.yoy'] = { value: yoy[i], previous: table?.yoy?.[i].at(-2) ?? null }
  }
  const locator = table?.locator ?? 'Personal Income and Outlays，PCE 价格环比、同比正文，网页无同版前月列'
  return [release(page, 'US-PCE', 'release', locator, values)]
}

const tradeLocator = (url: string) => 'Exhibit 1，BOP 当月 Total 列，百万美元，' + url
export async function fetchUsTrade(period: string, request: typeof fetch = fetch): Promise<Release[]> {
  const { year, month, text, path } = monthly(period, true)
  const page = await article(path, period, request)
  if (!page) return []
  check(page.title === 'U.S. International Trade in Goods and Services, ' + text)
  const stem = '/sites/default/files/' + page.date.slice(0, 7) + '/trad' + period.slice(5) + year.slice(2)
  const file = one([stem + '.xlsx',stem + '_0.xlsx'].filter(f=>page.links.includes(f) || page.links.includes(base+f)))
  const table = await fetchSheet(base + file, '1', request)
  if (!table) return []
  const [exports, imports, balance] = tradeValues(table, year, month)
  // The article rounds each amount independently to tenths of a billion.
  for (const [i, label] of ['Exports:', 'Imports:', balance.value < 0 ? 'Deficit:' : 'Surplus:'].entries()) {
    const row = one(page.rows.filter(r => r[0] === label))
    const amount = /^\$(\d+\.\d) Billion$/i.exec(row[1])
    check(amount && Math.abs(+amount[1] * 1000 - Math.abs([exports, imports, balance][i].value)) <= 50.01)
  }
  return [release(page, 'US-TRADE', 'release', tradeLocator(base + file), {
    'us.trade.exports': exports, 'us.trade.imports': imports, 'us.trade.balance': balance,
  })]
}

function gdpTarget(period: string, vintage: Vintage) {
  check(/^[1-9]\d{3}-Q[1-4]$/.test(period) && Object.hasOwn(estimates, vintage))
  const year = Number(period.slice(0, 4)), q = Number(period[6]), ordinal = quarters[q - 1]
  const quarter = ordinal + ' Quarter' + (q === 4 ? ' and Year ' : ' ') + year
  const start = vintage === 'initial' ? 'gdp-advance-estimate-' :
    q === 4 ? 'gdp-second-estimate-' : 'gdp-second-estimate-and-corporate-profits-'
  const slug = vintage === 'third'
    ? 'gdp-third-estimate-industries-corporate-profits-state-gdp-and-state-personal-income-' + ordinal
    : start + quarter.toLowerCase().replaceAll(' ', '-')
  return { quarter, end: year + '-' + String(q * 3).padStart(2, '0'), path: '/news/' + (year + Number(q === 4)) + '/' + slug }
}

function archive(period: string, vintage: Vintage, date: string) {
  const [year, month, day] = date.split('-')
  return 'https://apps.bea.gov/HistData/Files/Releases/GDP_and_PI/' + period.replace('-', '/') + '/'
    + estimates[vintage] + '_' + months[+month - 1] + '-' + day + '-' + year + '/Section1all_xls.xlsx'
}

const gdpLocator = (file: string) => 'Real GDP (SAAR)，NIPA 1.1.2 季表第 1、2、11、15 行，' + file
export async function fetchUsGdpVintage(period: string, vintage: GdpVintage, request: typeof fetch = fetch): Promise<Release[]> {
  check(/^[1-9]\d{3}-Q[1-4]$/.test(period) && (vintage === 'updated' || Object.hasOwn(estimates, vintage)))
  const earlier = earlierGdp(period, vintage)
  if (earlier) {
    if (earlier.date > localDate(zone, new Date().toISOString())) throw new Error('not_due')
    const page = await article(earlier.path, period, request)
    if (!page) throw new Error('http_404')
    const { locator, values } = await earlierGdpValues(page, vintage, request)
    return [release(page, 'US-GDP', vintage, locator, values)]
  }
  if (vintage === 'updated' || period === '2025-Q3') return []
  const { quarter, end, path } = gdpTarget(period, vintage)
  if (end >= localDate(zone, new Date().toISOString()).slice(0, 7)) throw new Error('not_due')
  const page = await article(path, period, request)
  if (!page) return []
  const edition = estimates[vintage] + ' Estimate'
  check(page.title.startsWith('GDP (' + edition + ')') && page.title.includes(quarter))
  const header = one(page.rows.filter(row => row.some(cell => cell.toLowerCase() === edition.toLowerCase())))
  const gdp = one(page.rows.filter(row => row[0] === 'Real GDP'))
  const col = header.findIndex(cell => cell.toLowerCase() === edition.toLowerCase())
  const year = Number(period.slice(0, 4)), q = Number(period[6])
  const prior = q === 1 ? (year - 1) + ':Q4' : year + ':Q' + (q - 1)
  const span = 'from ' + prior + ' to ' + period.replace('-', ':')
  const compact = 'from ' + year + ' Q' + (q - 1) + ' to Q' + q
  check(/\(SAAR\)/.test(page.tableText) && (page.tableText.includes(span) || (q > 1 && page.tableText.includes(compact)))
    && col > 0 && col === header.length - 1 && gdp.length === header.length)
  const value = numeric(gdp[col])
  const before = col > 1 ? numeric(gdp[col - 1]) : null
  const lead = one(page.paragraphs.filter(p => p.startsWith('Real gross domestic product (GDP)')))
  const headline = /^Real gross domestic product \(GDP\) (increased|decreased) at an annual rate of (\d+\.\d) percent/.exec(lead)
  check(headline && (headline[1] === 'decreased' ? -1 : 1) * +headline[2] === value)
  const file = archive(period, vintage, page.date)
  const table = await fetchSheet(file, 'T10102-Q', request)
  if (!table) return [release(page, 'US-GDP', vintage, 'Real GDP (SAAR)，分项归档待同步', {
    'us.gdp.annualized': { value, previous: null, before },
  })]
  const [growth, pce, equipment, net] = gdpValues(table, period, page.published)
  check(growth.value === value)
  return [release(page, 'US-GDP', vintage, gdpLocator(file), {
    'us.gdp.annualized': { ...growth, before }, 'us.gdp.pce': pce, 'us.gdp.equipment': equipment, 'us.gdp.net_exports': net,
  })]
}

export async function fetchUsGdp(period: string, request: typeof fetch = fetch): Promise<Release[]> {
  const rows: Release[] = []
  const editions: GdpVintage[] = period === '2025-Q3' ? ['initial', 'updated'] : ['initial', 'second', 'third']
  for (const vintage of editions) {
    const [row] = await fetchUsGdpVintage(period, vintage, request)
    if (!row) continue
    if (rows.length && earlierGdp(period, vintage)) {
      check(row.observations[0].before === rows.at(-1)!.observations[0].value)
    }
    rows.push(row)
  }
  return rows
}

// Compact evidence from the actual historical replay. Never substitute the embargo for the collection clock.
function quarterSample(vintage: Vintage, day: string, first: string, last: string, growth: number,
  before: number | null, spending: number, equipment: number, net: number) {
  const period = '2026-Q1'
  return release({
    url: base + gdpTarget(period, vintage).path, period, releasedAt: day + 'T12:30:00.000Z',
    seen: '2026-12-27T19:05:' + first + 'Z',
  }, 'US-GDP', vintage, gdpLocator(archive(period, vintage, day)), {
    'us.gdp.annualized': { value: growth, previous: 0.5, before },
    'us.gdp.pce': { value: spending, previous: 1.30 },
    'us.gdp.equipment': { value: equipment, previous: 0.23 },
    'us.gdp.net_exports': { value: net, previous: -0.22 },
  }, '2026-12-27T19:05:' + last + 'Z')
}

export const beaSample: Release[] = [
  quarterSample('initial', '2026-04-30', '27.198', '29.708', 2.0, null, 1.08, 0.88, -1.30),
  quarterSample('second', '2026-05-28', '30.111', '32.251', 1.6, 2.0, 0.95, 0.88, -1.25),
  quarterSample('third', '2026-06-25', '33.329', '33.942', 2.1, 1.6, 0.37, 0.81, -0.37),
  release({
    url: base + '/news/2026/personal-income-and-outlays-march-2026', period: '2026-03',
    releasedAt: '2026-04-30T12:30:00.000Z', seen: '2026-12-27T19:05:07.871Z',
  }, 'US-PCE', 'release', priceLocator, {
    'us.pce.mom': { value: 0.7, previous: 0.4 }, 'us.pce.yoy': { value: 3.5, previous: null },
    'us.core_pce.mom': { value: 0.3, previous: 0.4 }, 'us.core_pce.yoy': { value: 3.2, previous: null },
  }, '2026-12-27T19:05:07.903Z'),
  release({
    url: base + '/news/2026/us-international-trade-goods-and-services-march-2026', period: '2026-03',
    releasedAt: '2026-05-05T12:30:00.000Z', seen: '2026-12-27T19:05:09.490Z',
  }, 'US-TRADE', 'release', tradeLocator(base + '/sites/default/files/2026-05/trad0326.xlsx'), {
    'us.trade.exports': { value: 320859, previous: 314673 }, 'us.trade.imports': { value: 381165, previous: 372449 },
    'us.trade.balance': { value: -60307, previous: -57777 },
  }, '2026-12-27T19:05:11.175Z'),
]
