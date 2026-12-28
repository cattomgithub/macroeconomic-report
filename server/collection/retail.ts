import type { SheetData } from 'read-excel-file/node'
import { localDate, validateMonth } from './csv.ts'
import { fetchPdfText } from './pdfText.ts'
import { fetchSheet } from './workbook.ts'
import type { Indicator, Release, Source } from '../data/types.ts'

const family = 'US-RETAIL', indicatorId = 'us.retail.control'
const zone = 'America/New_York'
const archives = 'https://www2.census.gov/retail/releases/historical/marts/'
const current = 'https://www.census.gov/retail/marts/www/marts_current'
const months = 'January February March April May June July August September October November December'.split(' ')

export const retailSources: Source[] = [{
  id: 'census', name: 'U.S. Census Bureau',
  usage: 'MARTS 提前估计表 1 的季调销售额，控制组及其环比由本项目计算。',
}]
export const retailIndicators: Indicator[] = [{
  id: indicatorId, family, sourceId: 'census', economy: '美国', dimension: '就业与消费', name: '零售销售控制组',
  basis: 'MARTS 季调当月金额剔除汽车、建材园艺、加油站和餐饮后算环比，项目计算',
  frequency: '月', unit: '%', change: '环比', adjustment: '季调', annualized: false, validFrom: null, level: 'A',
}]

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('check_manually')
}

function amount(value: unknown): number {
  check(typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
  return value
}

// The four excluded businesses and the nine retained businesses are disjoint NAICS groups.
function control(rows: SheetData, column: number) {
  function sector(code: number) {
    const matches = rows.filter(r => String(r[0]) === String(code))
    check(matches.length === 1)
    const row = matches[0]
    if (row[column] !== null) return amount(row[column])
    // The category label wraps onto a second row for 444, 448 and 451.
    const continuation = rows[rows.indexOf(row) + 1]
    check([444, 448, 451].includes(code) && continuation?.[0] === null && continuation[1])
    return amount(continuation[column])
  }
  const total = amount(rows[11][column])
  const excluded = [441, 444, 447, 722].map(sector).reduce((a, b) => a + b)
  const retained = [442, 443, 445, 446, 448, 451, 452, 453, 454].map(sector).reduce((a, b) => a + b)
  check(total - excluded === retained && total - sector(722) === amount(rows[16][column]))
  return { total, retained }
}

function release(period: string, url: string, id: string, releasedAt: string, seen: string, knownAt: string,
  sales: number, prior: number): Release {
  check(prior > 0)
  const value = Number(((sales - prior) * 100 / prior).toFixed(1))
  return {
    family, sourceId: 'census', vintage: 'initial', period, url, zone,
    locator: id + '，MARTS 表 1，季调总额减 NAICS 441、444、447、722，控制组当月 ' + sales +
      '、上月 ' + prior + ' 百万美元，本项目计算环比',
    timeBasis: 'embargo', plannedAt: null, releasedAt, firstSeenAt: seen, knownAt,
    observations: [{ indicatorId, period, value, previous: null, before: null }],
  }
}

function bulletin(period: string, text: string) {
  // The March 2024 release number uses a Unicode hyphen. In CB25-54
  // PDFKit interleaves "February 2025" and "(revised)" in the chart.
  let raw = text.replace(/\s+/g, ' ').trim().replace(/(Release Number: CB\d\d)‐/, '$1-')
  if (period === '2025-03' && raw.includes('Release Number: CB25-54 ')) {
    raw = raw.replace('Febru ( a r r e y v i 2 s 0 e 2 d 5 ) $', 'February 2025 $')
  }
  const header = /^FOR RELEASE AT 8:30 AM (EDT|EST), (\w+), (\w+) (\d{1,2}), (\d{4}) ADVANCE MONTHLY SALES FOR RETAIL AND FOOD SERVICES, (\w+) (\d{4}) Release Number: (CB\d\d-\d+)/.exec(raw)
  check(header)
  const [, tz, weekday, releaseMonth, day, year, reportMonth, reportYear, id] = header
  const month = months[Number(period.slice(5)) - 1]
  if (reportMonth !== month.toUpperCase() || reportYear !== period.slice(0, 4)) return null
  const name = months.find(m => m.toUpperCase() === releaseMonth)
  check(name && id.startsWith('CB' + year.slice(2) + '-'))
  const date = year + '-' + String(months.indexOf(name) + 1).padStart(2, '0') + '-' + day.padStart(2, '0')
  const stamp = new Date(date + 'T08:30:00' + (tz === 'EDT' ? '-04:00' : '-05:00'))
  check(Number.isFinite(+stamp) && date.slice(0, 7) > period && localDate(zone, stamp.toISOString()) === date)
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long', hour: 'numeric', hourCycle: 'h23' })
    .formatToParts(stamp)
  check(parts.some(p => p.type === 'weekday' && p.value.toUpperCase() === weekday)
    && parts.some(p => p.type === 'hour' && Number(p.value) === 8))
  if (+stamp > Date.now()) throw new Error('not_due')
  return { id, raw, month, releasedAt: stamp.toISOString(), published: name + ' ' + Number(day) + ', ' + year }
}

export function retailValues(period: string, rows: SheetData, published: string) {
  validateMonth(period)
  const n = Number(period.slice(5)) - 1
  const year = Number(period.slice(0, 4))
  const previous = months[(n + 11) % 12]
  check(String(rows[0]?.[0]).includes('Estimated Monthly Sales for Retail and Food Services, by Kind of Business')
    && String(rows[3]?.[0]).includes('millions of dollars') && rows[5]?.[9] === 'Adjusted2'
    && rows[6]?.[9] === year && rows[6][0] === 'NAICS1' && rows[6][1] === 'Kind of Business'
    && String(rows[7]?.[9]).replace(/[.3]/g, '').slice(0, 3) === months[n].slice(0, 3)
    && String(rows[7][10]).slice(0, 3) === previous.slice(0, 3) && (n !== 0 || rows[6][10] === year - 1)
    && rows[8]?.[9] === '(a)' && rows[8][10] === '(p)'
    && String(rows[10]?.[1]).startsWith('Retail & food services') && String(rows[11]?.[1]).startsWith('total')
    && String(rows[16]?.[1]).startsWith('Retail')
    && rows.some(row => String(row[0]).replace(/\s+/g,' ').includes('U.S. Census Bureau, Advance Monthly Retail Trade Survey, ' + published + '.')))
  return [control(rows, 9), control(rows, 10)]
}

export async function fetchRetail(period: string, request: typeof fetch = fetch): Promise<Release[]> {
  validateMonth(period)
  const today = localDate(zone, new Date().toISOString())
  if (period >= today.slice(0, 7)) throw new Error('not_due')
  const previousMonth = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, 0)).toISOString().slice(0, 7)
  const latest = period === previousMonth
  const suffix = period.slice(2, 4) + period.slice(5)
  const pdf = (latest ? current : archives + 'adv' + suffix) + '.pdf'
  const url = (latest ? current : archives + 'rs' + suffix) + '.xlsx'
  const text = await fetchPdfText(pdf, 1, request)
  if (text === null) return []
  const seen = new Date().toISOString()
  const page = bulletin(period, text)
  if (!page && latest) return []
  check(page)
  const rows = await fetchSheet(url, 'Table 1.', request)
  if (!rows) return []
  const [sales, prior] = retailValues(period, rows, page.published)
  const year = Number(period.slice(0, 4)), n = months.indexOf(page.month)
  for (const [label, value] of [[page.month + ' ' + year, sales.total],
    [months[(n + 11) % 12] + ' ' + (n === 0 ? year - 1 : year), prior.total]] as const) {
    // PDF text order may include a chart tick between the month label and its dollar amount.
    const amounts = page.raw.split(label + ' ').slice(1).map(s => s.match(/^(?:-?\d(?:\.\d)? )?\$(\d+\.\d) billion/))
      .filter(m => m !== null)
    check(amounts.length === 1 && Math.abs(Number(amounts[0][1]) * 1000 - value) <= 50.01)
  }
  return [release(period, url, page.id, page.releasedAt, seen, new Date().toISOString(), sales.retained, prior.retained)]
}

export const retailSample = [release('2026-03', archives + 'rs2603.xlsx', 'CB26-63', '2026-04-21T12:30:00.000Z',
  '2026-12-27T19:14:23.478Z', '2026-12-27T19:14:23.712Z', 410030, 406929)]
