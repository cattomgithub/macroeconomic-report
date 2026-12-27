import { htmlDocument } from './documents.ts'
import type { Observation, Release } from '../data/types.ts'
import { check, gdpValues, one, tradeValues } from './beaTables.ts'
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

function publication(raw: string, period: string, seen: string) {
  const stamp = /^EMBARGOED UNTIL RELEASE AT 8:30 (?:a\.m\.|A\.M\.) (EDT|EST), (\w+),? ([A-Z][a-z]+) (\d{1,2}), (\d{4})$/.exec(raw)
  check(stamp)
  const [, tz, weekday, month, day, year] = stamp
  const date = year + '-' + String(months.indexOf(month) + 1).padStart(2, '0') + '-' + day.padStart(2, '0')
  const instant = new Date(date + 'T08:30:00' + (tz === 'EDT' ? '-04:00' : '-05:00'))
  check(Number.isFinite(+instant) && localDate(zone, instant.toISOString()) === date)
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long', hour: 'numeric', hourCycle: 'h23' })
    .formatToParts(instant)
  const end = period.includes('Q') ? period.slice(0, 5) + String(Number(period[6]) * 3).padStart(2, '0') : period
  check(parts.some(p => p.type === 'weekday' && p.value === weekday)
    && parts.some(p => p.type === 'hour' && Number(p.value) === 8) && date.slice(0, 7) > end)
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
  const time = publication(clean(stamp.textContent), period, seen)
  const table = root.querySelector('table')
  check(table)
  const rows = Array.from(table.querySelectorAll('tr'), r => Array.from(r.cells, c => clean(c.textContent)))
  const paragraphs = Array.from(root.querySelectorAll('p'), p => clean(p.textContent))
  const links = Array.from(root.querySelectorAll('a[href]'), a => a.getAttribute('href')!)
  return { ...time, url, title, seen, period, rows, paragraphs, links, tableText: clean(table.textContent) }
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
  const yearPublished = Number(year) + Number(n === 12 || (trade && n === 11))
  const text = month + (trade && n === 12 ? ' and Annual ' : ' ') + year
  return { year, month, text, path: '/news/' + yearPublished + '/' + (trade ?
    'us-international-trade-goods-and-services-' : 'personal-income-and-outlays-') + text.toLowerCase().replaceAll(' ', '-') }
}

function pricePair(page: Article, month: string, prefix: string) {
  const line = one(page.paragraphs.filter(p => p.startsWith(prefix)))
  const [headline, core] = line.split('. Excluding food and energy, ')
  check(headline.startsWith(prefix + ' the PCE price index for ' + month + ' ') && core?.startsWith('the PCE price index '))
  return [headline, core].map(sentence => {
    const change = /\b(increased|decreased) (\d+\.\d) percent\b/.exec(sentence)
    if (change) return (change[1] === 'decreased' ? -1 : 1) * +change[2]
    check(/\bwas unchanged\b/.test(sentence))
    return 0
  })
}

const priceLocator = 'Personal Income and Related Measures，PCE 价格两行及正文环比、同比段落'
export async function fetchPce(period: string, request: typeof fetch = fetch): Promise<Release[]> {
  const { month, text, path } = monthly(period)
  const page = await article(path, period, request)
  if (!page) return []
  check(page.title === 'Personal Income and Outlays, ' + text && /Percent change from preceding month/i.test(page.tableText))
  const header = one(page.rows.filter(row => row.at(-1) === month))
  check(header.at(-2) === months[(months.indexOf(month) + 11) % 12])
  const mom = pricePair(page, month, 'From the preceding month,')
  const yoy = pricePair(page, month, 'From the same month one year ago,')
  const values: Record<string, Value> = {}
  for (const [i, key] of ['us.pce', 'us.core_pce'].entries()) {
    const label = i === 0 ? 'PCE price index' : 'PCE price index excluding food and energy'
    const row = one(page.rows.filter(r => r[0]?.replace(',', '') === label))
    check(row.length === header.length && numeric(row.at(-1)!) === mom[i])
    values[key + '.mom'] = { value: mom[i], previous: numeric(row.at(-2)!) }
    values[key + '.yoy'] = { value: yoy[i], previous: null }
  }
  return [release(page, 'US-PCE', 'release', priceLocator, values)]
}

const tradeLocator = (url: string) => 'Exhibit 1，BOP 当月 Total 列，百万美元，' + url
export async function fetchUsTrade(period: string, request: typeof fetch = fetch): Promise<Release[]> {
  const { year, month, text, path } = monthly(period, true)
  const page = await article(path, period, request)
  if (!page) return []
  check(page.title === 'U.S. International Trade in Goods and Services, ' + text)
  const file = '/sites/default/files/' + page.date.slice(0, 7) + '/trad' + period.slice(5) + year.slice(2) + '.xlsx'
  check(page.links.includes(file) || page.links.includes(base + file))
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
export async function fetchUsGdpVintage(period: string, vintage: Vintage, request: typeof fetch = fetch): Promise<Release[]> {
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
  for (const vintage of ['initial', 'second', 'third'] as const) {
    rows.push(...await fetchUsGdpVintage(period, vintage, request))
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
