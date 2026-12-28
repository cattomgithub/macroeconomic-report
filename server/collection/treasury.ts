import type { Observation, Release } from '../data/types.ts'
import { checkTradingDate, csvRows, downloadCsv, localDate, monthRange, validateMonth } from './csv.ts'

const zone = 'America/New_York'
const feeds = {
  'US-UST': { type: 'daily_treasury_yield_curve', columns: { '2 Yr': 'us.ust.2y', '10 Yr': 'us.ust.10y' } },
  'US-TIPS': { type: 'daily_treasury_real_yield_curve', columns: { '10 YR': 'us.tips.10y' } },
}
type Family = keyof typeof feeds

function csvUrl(month: string, family: Family) {
  validateMonth(month)
  const token = month.replace('-', '')
  return 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/all/'
    + token + '?type=' + feeds[family].type + '&page=&_format=csv&field_tdr_date_value_month=' + token
}

export function parseTreasury(month: string, family: Family, csv: string, capturedAt: string): Release[] {
  return curve(month, family, csv, capturedAt, csvUrl(month, family))
}

function curve(target: string, family: Family, csv: string, capturedAt: string, url: string): Release[] {
  const today = localDate(zone, capturedAt)
  const [headers, ...rows] = csvRows(csv)
  if (!headers || headers[0] !== 'Date' || new Set(headers.map(h => h.toLowerCase())).size !== headers.length) {
    throw new Error('check_manually')
  }
  // The two official files use distinct tenor labels. Never relabel a nominal curve as TIPS.
  const columns = Object.entries(feeds[family].columns).filter(([label]) => headers.includes(label))
  if (!columns.length || (family === 'US-TIPS' && headers.includes('2 Yr'))) throw new Error('check_manually')

  const releases: Release[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(row[0])
    if (!match) throw new Error('check_manually')
    const period = match[3] + '-' + match[1] + '-' + match[2]
    if (!period.startsWith(target + '-')) throw new Error('check_manually')
    checkTradingDate(period, period.slice(0, 7), today)
    if (seen.has(period)) throw new Error('check_manually')
    seen.add(period)
    const observations: Observation[] = []
    for (const [label, indicatorId] of columns) {
      const cell = row[headers.indexOf(label)]
      if (!cell || cell === 'N/A') continue
      if (!/^-?\d+(\.\d+)?$/.test(cell) || !Number.isFinite(+cell)) throw new Error('check_manually')
      observations.push({ indicatorId, period, value: +cell, previous: null, before: null })
    }
    if (!observations.length) continue
    releases.push({
      family, period, observations, sourceId: 'ust', vintage: 'daily', url, zone,
      locator: 'Date ' + row[0] + '，' + columns.map(([label]) => label).join('、'),
      plannedAt: null, releasedAt: null, timeBasis: 'retrieval', firstSeenAt: capturedAt, knownAt: capturedAt,
    })
  }
  return releases.sort((a, b) => a.period.localeCompare(b.period))
}

export async function fetchTreasuryRange(from: string, to: string, request: typeof fetch = fetch): Promise<Release[]> {
  const { start, end } = monthRange(from, to)
  if (to > localDate(zone,new Date().toISOString()).slice(0,7)) throw new Error('not_due')
  const year = from.slice(0,4)
  const result: Release[] = []
  for (const family of ['US-UST','US-TIPS'] as const) {
    const url = 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/'
      + year + '/all?type=' + feeds[family].type + '&field_tdr_date_value=' + year + '&page&_format=csv'
    const csv = await downloadCsv(url, request)
    result.push(...curve(year, family, csv, new Date().toISOString(), url).filter(r => r.period >= start && r.period <= end))
  }
  return result.sort((a,b) => a.period.localeCompare(b.period))
}

export async function fetchTreasury(month: string, request: typeof fetch = fetch): Promise<Release[]> {
  const result: Release[] = []
  for (const family of ['US-UST', 'US-TIPS'] as const) {
    const url = csvUrl(month, family)
    if (month > localDate(zone, new Date().toISOString()).slice(0, 7)) throw new Error('not_due')
    const csv = await downloadCsv(url, request)
    result.push(...parseTreasury(month, family, csv, new Date().toISOString()))
  }
  return result.sort((a, b) => a.period.localeCompare(b.period))
}

// Selected columns from the April CSVs. Timestamps are when these files were read, in UTC.
export const treasurySample = [
  ...parseTreasury('2026-04', 'US-UST', `Date,"2 Yr","10 Yr"
04/13/2026,3.78,4.30
04/10/2026,3.81,4.31
04/09/2026,3.78,4.29`, '2026-12-27T18:30:40.369Z'),
  ...parseTreasury('2026-04', 'US-TIPS', `Date,"10 YR"
04/13/2026,1.92
04/10/2026,1.95
04/09/2026,1.95`, '2026-12-27T18:30:42.548Z'),
].sort((a, b) => a.period.localeCompare(b.period))
