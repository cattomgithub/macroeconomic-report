import type { Release } from '../data/types.ts'
import { localDate, validateMonth } from './csv.ts'

const zone = 'America/New_York'
const dateLabel = (month: 'short' | 'long', day: 'numeric' | '2-digit') =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', year: 'numeric', month, day })
const statementDate = dateLabel('short', 'numeric')
const titleDate = dateLabel('long', '2-digit')
const nextDay = (day: string) => new Date(Date.parse(day) + 86_400_000)
const url = (period: string) => 'https://www.federalreserve.gov/releases/h41/'
  + nextDay(period).toISOString().slice(0, 10).replaceAll('-', '') + '/'

// The archive date is a Thursday candidate. Never infer a holiday shift or a release time.
export function fedDates(month: string, today = localDate(zone, new Date().toISOString())): string[] {
  validateMonth(month)
  const dates: string[] = []
  for (let day = month + '-01'; day.startsWith(month) && day < today; day = nextDay(day).toISOString().slice(0, 10)) {
    if (new Date(day).getUTCDay() === 3) dates.push(day)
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
  if (!fedDates(period.slice(0, 7), today).includes(period) || body.length > 1_048_576) throw new Error('check_manually')
  const html = body.replace(/<!--[^]*?-->|<(script|style|template)\b[^>]*>[^]*?<\/\1>/gi, '')
  const titles = [...html.matchAll(/<title>([^<]+)<\/title>/gi)]
  if (titles.length !== 1 || !titles[0][1].trim().endsWith(' - H.4.1 - ' + titleDate.format(nextDay(period)))) {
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

// Board of Governors of the Federal Reserve System, H.4.1, April 9, 2026, Table 5.
export const fedSample = [
  release('2026-04-08', assets, 6_693_871, '2026-12-27T18:39:27.282Z'),
  release('2026-04-08', account, 697_079, '2026-12-27T18:39:27.282Z'),
]
