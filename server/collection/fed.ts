import { unzipSync } from 'fflate'
import { instant, validPeriod } from '../data/store.ts'
import type { Release } from '../data/types.ts'
import { localDate, validateMonth } from './csv.ts'
import { xmlDocument } from './documents.ts'

const zone = 'America/New_York'
const dateLabel = (month: 'short' | 'long', day: 'numeric' | '2-digit') =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', year: 'numeric', month, day })
const statementDate = dateLabel('short', 'numeric')
const titleDate = dateLabel('long', '2-digit')
const nextDay = (day: string) => new Date(Date.parse(day) + 86_400_000)
const base = 'https://www.federalreserve.gov/releases/h41/'
const historyUrl = base + 'data/FRB_h41_xml.zip'

// Confirmed non-Thursday archives from the Board's releaseDates.json. The
// last date is a scheduled exception from the December 2026 Board calendar.
const shifts = new Map([
  ['2024-07-03','2024-07-05'], ['2024-11-27','2024-11-29'],
  ['2025-01-08','2025-01-10'], ['2025-06-18','2025-06-20'],
  ['2025-11-26','2025-11-28'], ['2025-12-24','2025-12-29'],
  ['2025-12-31','2026-01-02'], ['2026-11-25','2026-11-27'],
  ['2026-12-23','2026-12-28'],
])
export function fedArchiveDate(period: string) {
  if (!validPeriod(period) || period.length !== 10 || new Date(period).getUTCDay() !== 3) throw Error('invalid_period')
  return shifts.get(period) ?? nextDay(period).toISOString().slice(0,10)
}
export const fedEarliest = (period: string) => period === '2026-12-23' ? '2026-12-28T21:30:00.000Z' : null
const url = (period: string) => base + fedArchiveDate(period).replaceAll('-', '') + '/'

// Add the 05:55 Beijing check after a confirmed exception. The requested
// month belongs to the Wednesday balance sheet, even across a year boundary.
export function shiftedFedMonths(now: Date): string[] {
  const day = localDate('Asia/Shanghai', now.toISOString())
  if (new Date(day).getUTCDay() === 5) return []
  const slot = Date.parse(day + 'T05:55:00+08:00')
  const targets = new Set<string>()
  for (const [period, archive] of shifts) {
    if (nextDay(archive).toISOString().slice(0, 10) !== day) continue
    const earliest = fedEarliest(period)
    if (earliest && Date.parse(earliest) > Math.min(slot, now.getTime())) continue
    targets.add(period.slice(0, 7))
  }
  return [...targets]
}

// An archive date is a candidate only. Never infer a holiday shift or a release time.
export function fedDates(month: string, today?: string, asOf = new Date().toISOString()): string[] {
  validateMonth(month)
  const local = today ?? localDate(zone, asOf)
  const dates: string[] = []
  for (let day = month + '-01'; day.startsWith(month) && day < local; day = nextDay(day).toISOString().slice(0, 10)) {
    if (new Date(day).getUTCDay() !== 3 || fedArchiveDate(day) > local) continue
    const earliest = fedEarliest(day)
    if (!earliest || local > fedArchiveDate(day) || asOf >= earliest) dates.push(day)
  }
  return dates
}

const heading = '5. Consolidated Statement of Condition of All Federal Reserve Banks'
const assets = 'Total assets'
const account = 'U.S. Treasury, General Account'
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#xa0;|&#160;|&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim()

// Like the dated NBS adapter, accept only the verified archive template.
// Section 5 spans two HTML tables. Other sections repeat both labels, including weekly averages.
function balance(html: string, period: string, label: string): number {
  const caption = heading + (label === assets ? '' : ' (continued)') + ' Millions of dollars'
  const tables = [...html.matchAll(/<table\b[^>]*>([^]*?)<\/table>/gi)]
    .filter(t => text(html.slice(Math.max(0, t.index - 2048), t.index)).endsWith(caption))
  if (tables.length !== 1) throw new Error('check_manually')
  const rows = Array.from(tables[0][1].matchAll(/<tr\b[^>]*>([^]*?)<\/tr>/gi), row =>
    Array.from(row[1].matchAll(/<td\b([^>]*)>([^]*?)<\/td>/gi), cell => ({ attrs: cell[1], value: text(cell[2]) })))
  const columns = rows[0]
  const date = 'Wednesday ' + statementDate.format(Date.parse(period))
  if (columns?.length !== 4 || columns[0].value !== 'Assets, liabilities, and capital'
    || columns[1].value !== 'Eliminations from consolidation' || columns[2].value !== date
    || columns[3].value !== 'Change since') throw new Error('check_manually')
  const header = columns[2].attrs.match(/\bid="(t\d+h1c3)"/)?.[1]
  const matches = rows.filter(row => row[0]?.value === label)
  if (!header || matches.length !== 1 || matches[0].length !== 5) throw new Error('check_manually')
  const cell = matches[0][2]
  const refs = cell.attrs.match(/\bheader="([^"]+)"/)?.[1].split(/\s+/)
  if (!refs?.includes(header) || !/^(0|[1-9]\d{0,2}(,\d{3}){0,3})$/.test(cell.value)) throw new Error('check_manually')
  return Number(cell.value.replaceAll(',', ''))
}

function release(period: string, label: string, millions: number, capturedAt: string): Release {
  const indicatorId = label === assets ? 'us.fed.assets' : 'us.tga'
  return {
    family: label === assets ? 'US-FED' : 'US-TGA', sourceId: 'fed', period, vintage: 'weekly', url: url(period),
    locator: 'H.4.1 表 5' + (label === account ? ' 续表' : '') + '，' + label + '，周三 ' + period + '，百万美元',
    zone, timeBasis: 'retrieval', plannedAt: null, releasedAt: null, firstSeenAt: capturedAt, knownAt: capturedAt,
    observations: [{ indicatorId, period, value: millions / 100, previous: null, before: null }],
  }
}

export function parseFed(period: string, body: string, capturedAt: string): Release[] {
  const today = localDate(zone, capturedAt)
  if (!fedDates(period.slice(0, 7), today, capturedAt).includes(period) || body.length > 1_048_576) throw new Error('check_manually')
  const html = body.replace(/<!--[^]*?-->|<(script|style|template)\b[^>]*>[^]*?<\/\1>/gi, '')
  const titles = [...html.matchAll(/<title>([^<]+)<\/title>/gi)]
  if (titles.length !== 1 || !titles[0][1].trim().endsWith(' - H.4.1 - ' + titleDate.format(Date.parse(fedArchiveDate(period))))) {
    throw new Error('check_manually')
  }
  return [assets, account].map(label => release(period, label, balance(html, period, label), capturedAt))
}

export async function fetchFed(month: string, request: typeof fetch = fetch): Promise<Release[]> {
  const dates = fedDates(month)
  if (!dates.length) throw new Error('not_due')
  const results: Release[] = []
  for (const period of dates) {
    const response = await request(url(period), { redirect: 'error', signal: AbortSignal.timeout(15_000) })
      .catch(() => { throw new Error('read_failed') })
    if (response.status === 404) continue
    if (response.status !== 200) throw new Error('http_' + response.status)
    if (!/^text\/html\b/i.test(response.headers.get('content-type') ?? '')
      || Number(response.headers.get('content-length')) > 1_048_576) throw new Error('check_manually')
    const html = await response.text().catch(() => { throw new Error('read_failed') })
    results.push(...parseFed(period, html, new Date().toISOString()))
  }
  return results
}

// The full SDMX file also contains bank-level amounts, period averages,
// changes and pre-elimination totals. Select only the two Wednesday levels.
const series = [
  { code: 'RESPPMA_N.WW', label: assets, category: 'ASSET', subcategory: 'TA', component: 'TA', distribution: 'TOTC',
    description: 'Assets: Total Assets: Total assets (Less eliminations from consolidation): Wednesday level' },
  { code: 'RESPPLLDT_N.WW', label: account, category: 'LIABCAP', subcategory: 'LIAB', component: 'DEPUSTG', distribution: 'TOT',
    description: 'Liabilities and Capital: Liabilities: Deposits with F.R. Banks, other than reserve balances: U.S. Treasury, General Account: Wednesday level' },
]
const maxArchive = 24 * 1024 * 1024

function range(from: string, to: string) {
  validateMonth(from)
  validateMonth(to)
  const ordinal = (p: string) => Number(p.slice(0,4)) * 12 + Number(p.slice(5))
  if (to < from || ordinal(to) - ordinal(from) >= 60) throw Error('invalid_range')
}

function check(ok: unknown): asserts ok {
  if (!ok) throw Error('check_manually')
}

// Parse the original header and just two series with the existing XML
// parser. Building a DOM for all 120+ MB of observations is unnecessary.
function selectedData(archive: Uint8Array) {
  check(archive.byteLength <= maxArchive)
  const filename = 'H41_data.xml'
  let found = false
  const files = unzipSync(archive, { filter({ name, originalSize }) {
    if (name !== filename) return false
    check(!found && originalSize > 0 && originalSize <= 160 * 1024 * 1024)
    found = true
    return true
  } })
  check(found)
  const raw = files[filename]
  const bytes = Buffer.from(raw.buffer,raw.byteOffset,raw.byteLength)
  const head = bytes.indexOf('<kf:Series ')
  const tail = bytes.lastIndexOf('</frb:DataSet>')
  check(head > 0 && head < 65536 && tail > head && bytes.length - tail < 1024 && bytes.indexOf('<!') === -1)
  const selected = series.map(({code}) => {
    const key = 'SERIES_NAME="' + code + '"'
    const index = bytes.indexOf(key)
    check(index >= head && bytes.indexOf(key,index+1) < 0)
    const begin = bytes.lastIndexOf('<kf:Series ',index)
    const end = bytes.indexOf('</kf:Series>',index)
    check(begin >= head && end > index && end < tail && end - begin <= 512 * 1024)
    return bytes.toString('utf8',begin,end + '</kf:Series>'.length)
  })
  const doc = xmlDocument(bytes.toString('utf8',0,head) + selected.join('') + bytes.toString('utf8',tail))
  const header = doc.getElementsByTagName('message:Header')
  const sets = doc.getElementsByTagName('frb:DataSet')
  check(header.length === 1 && sets.length === 1 && sets[0].getAttribute('id') === 'H41' &&
    header[0].getElementsByTagName('message:ID')[0]?.textContent === 'H41' &&
    header[0].getElementsByTagName('message:Test')[0]?.textContent === 'false' &&
    header[0].getElementsByTagName('message:Sender')[0]?.getAttribute('id') === 'FRB')
  const prepared = header[0].getElementsByTagName('message:Prepared')[0]?.textContent
  check(prepared)
  const tables = sets[0].getElementsByTagName('kf:Series')
  check(tables.length === series.length)
  return { prepared: instant(prepared.replace(/(T\d\d:\d\d:\d\d)Z$/, '$1.000Z')), tables }
}

export function parseFedHistory(archive: Uint8Array, from: string, to: string, capturedAt: string): Release[] {
  range(from,to)
  const today = localDate(zone,capturedAt)
  try {
    const { prepared, tables } = selectedData(archive)
    check(prepared <= capturedAt)
    const rows: Release[] = []
    for (const [i,s] of series.entries()) {
      const element = tables[i]
      const fields = { SERIES_NAME: s.code, FREQ: '19', CATEGORY: s.category, SUBCATEGORY: s.subcategory,
        COMPONENT: s.component, DISTRIBUTION: s.distribution, SERIESTYPE: 'L', UNIT: 'Currency',
        UNIT_MULT: '1000000', CURRENCY: 'USD' }
      check(Object.entries(fields).every(([key,value]) => element.getAttribute(key) === value))
      const descriptions = Array.from(element.getElementsByTagName('common:AnnotationText'))
      check(descriptions.some(d => d.textContent === s.description))
      let previous = ''
      const cells = Array.from(element.getElementsByTagName('frb:Obs'))
      check(cells.length)
      for (const cell of cells) {
        const day = cell.getAttribute('TIME_PERIOD')
        check(day && day > previous && day.length === 10 && validPeriod(day))
        previous = day
        const month = day.slice(0,7)
        if (month < from || month > to) continue
        const value = cell.getAttribute('OBS_VALUE')
        check(cell.getAttribute('OBS_STATUS') === 'A' && value && /^(0|[1-9]\d{0,11})$/.test(value) &&
          fedArchiveDate(day) <= today && day <= prepared.slice(0,10) && (fedEarliest(day) ?? '') <= capturedAt)
        const row = release(day,s.label,Number(value),capturedAt)
        rows.push({ ...row, vintage: 'current', url: historyUrl,
          locator: 'H.4.1 SDMX 现行序列，' + s.code + '，' + s.label + '，周三 ' + day + '，百万美元' })
      }
    }
    return rows.sort((a,b) => a.period.localeCompare(b.period))
  } catch { throw Error('check_manually') }
}

// Explicit history reads only. Regular weekly probes still read the dated
// original. One batch uses a single official archive, even across years.
export async function fetchFedHistory(from: string, to: string, request: typeof fetch = fetch): Promise<Release[]> {
  range(from,to)
  if (to > localDate(zone,new Date().toISOString()).slice(0,7)) throw Error('not_due')
  const res = await request(historyUrl,{ redirect:'error', signal:AbortSignal.timeout(90_000) })
    .catch(() => { throw Error('read_failed') })
  if (res.status !== 200) throw Error('http_' + res.status)
  check(res.body && /^application\/(?:zip|x-zip-compressed|octet-stream)(?:;|$)/i.test(res.headers.get('content-type') ?? '')
    && Number(res.headers.get('content-length')) <= maxArchive)
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of res.body) {
    size += chunk.byteLength
    check(size <= maxArchive)
    chunks.push(chunk)
  }
  return parseFedHistory(Buffer.concat(chunks),from,to,new Date().toISOString())
}

// Board of Governors of the Federal Reserve System, H.4.1, April 9, 2026, Table 5.
export const fedSample = [
  release('2026-04-08', assets, 6_693_871, '2026-12-27T18:39:27.282Z'),
  release('2026-04-08', account, 697_079, '2026-12-27T18:39:27.282Z'),
]
