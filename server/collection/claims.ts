import { htmlDocument } from './documents.ts'
import type { Indicator, Observation, Release, Source } from '../data/types.ts'
import { localDate, validateMonth } from './csv.ts'
import { fetchPdfText } from './pdfText.ts'

const family = 'US-CLAIMS'
const zone = 'America/New_York'
const initial = 'us.claims.initial'
const continuing = 'us.claims.continuing'
const common = {
  family, sourceId: 'dol', economy: '美国', dimension: '就业与消费', frequency: '周', unit: '人',
  adjustment: '季调', annualized: false, validFrom: null, level: 'A', change: '当周人数',
} as const
export const claimsIndicators: Indicator[] = [
  { ...common, id: initial, name: '初请失业金人数', basis: '全国季调初请人数，按申请周周六' },
  { ...common, id: continuing, name: '续请失业金人数', basis: '全国季调受保失业人数，较初请滞后一周，按实际统计周周六' },
]
export const claimsSources: Source[] = [{
  id: 'dol', name: 'U.S. Department of Labor, Employment and Training Administration',
  usage: '美国劳工部 ETA 官方周报第一版与其披露的上周修订。全国现行表单独核对。',
}]

const shift = (day: string, count: number) => new Date(Date.parse(day) + count * 86400000).toISOString().slice(0, 10)
const label = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric' })
const printDay = (day: string) => label.format(new Date(day))
const offset = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
function embargo(day: string) {
  const tz = offset.formatToParts(Date.parse(day + 'T12:00:00Z')).find(p => p.type === 'timeZoneName')!.value
  return new Date(day + 'T08:30:00' + tz.slice(3)).toISOString()
}
function archive(day: string) {
  return 'https://oui.doleta.gov/press/' + day.slice(0, 4) + '/' + day.slice(5, 7) + day.slice(8) + day.slice(2, 4) + '.pdf'
}

// ETA's archive lists these earlier releases. The PDF must independently
// confirm the weekday, Eastern embargo and both weeks. No holiday guessing.
const wednesdays = new Set([
  '2024-07-03', '2024-11-27', '2025-01-08', '2025-06-18', '2025-11-26',
  '2025-12-24', '2025-12-31', '2026-11-25', '2026-12-23',
])
function reportDate(period: string) {
  const early = shift(period, 4)
  return wednesdays.has(early) ? early : shift(period, 5)
}

// The 2025-11-20 bulletin confirms seven cancellations, not seven zeroes.
// Keep those weeks in the coverage denominator but never request a missing PDF.
const suspended = new Set(Array.from({ length: 7 }, (_, i) => shift('2025-09-27', i * 7)))
export const isClaimsSuspended = (period: string) => suspended.has(period)

export function claimsDates(month: string, now = new Date().toISOString()) {
  validateMonth(month)
  const dates: string[] = []
  for (let day = month + '-01'; day.startsWith(month); day = shift(day, 1)) {
    if (new Date(day).getUTCDay() === 6 && embargo(reportDate(day)) <= now) dates.push(day)
  }
  return dates
}

function count(text: string) {
  if (!/^(0|[1-9]\d{0,2}(,\d{3}){0,2})$/.test(text)) throw new Error('check_manually')
  return Number(text.replaceAll(',', ''))
}

function series(text: string, indicatorId: string, period: string): Observation[] {
  const report = /^([\d,]+?), (?:an? (increase|decrease) of ([\d,]+) |unchanged )from the previous week's (unrevised|revised) level(?: of ([\d,]+))?\./.exec(text)
  if (!report) throw new Error('check_manually')
  const value = count(report[1])
  let before: number | null = null, previous: number
  if (report[4] === 'revised') {
    const matches = [...text.matchAll(/The previous week's level was revised (up|down) (?:by )?([\d,]+) from ([\d,]+) to ([\d,]+)\./g)]
    if (matches.length !== 1 || report[5]) throw new Error('check_manually')
    const [, direction, amount, old, updated] = matches[0]
    before = count(old)
    previous = count(updated)
    if (previous - before !== count(amount) * (direction === 'up' ? 1 : -1)) throw new Error('check_manually')
  } else {
    previous = count(report[5])
  }
  const change = report[2] ? count(report[3]) * (report[2] === 'increase' ? 1 : -1) : 0
  if (value - previous !== change) throw new Error('check_manually')
  return pair(indicatorId, period, value, previous, before)
}

function pair(indicatorId: string, period: string, value: number, previous: number, before: number | null) {
  return [
    { indicatorId, period, value, previous, before: null },
    { indicatorId, period: shift(period, -7), value: previous, previous: null, before },
  ]
}

function release(period: string, observations: Observation[], seen: string): Release {
  const day = reportDate(period)
  return {
    family, period, sourceId: 'dol', vintage: 'initial', url: archive(day), zone, timeBasis: 'embargo',
    plannedAt: null, releasedAt: embargo(day), firstSeenAt: seen, knownAt: seen, observations,
    locator: 'ETA 周报第 1 页 Seasonally Adjusted Data，初请、受保失业人数及前周修订',
  }
}

const restartPeriod = '2025-11-15'
const restartUrl = archive('2025-11-20')
const shutdownNote = '2025-10-02 至 11-13 周报停发'
type Bulletin = { weekly: Release, historical: Release[] }

// The resumed report quotes no revision status. Read the previous values
// directly from page 4, then check them against page 1 and page 6.
function resumedSeries(text: string, block: string, id: string, period: string) {
  const label = id === initial ? 'Initial Claims' : 'Insured Unemployment'
  const heading = 'WEEK ENDING ' + printDay(period) + ' ' + printDay(shift(period, -7)) +
    ' Change ' + printDay(shift(period, -14)) + ' Prior Year1 ' + label + ' (SA) '
  const parts = text.split(heading)
  const line = /^([\d,]+) ([\d,]+) ([+-])([\d,]+) /.exec(parts[1] ?? '')
  const lead = /^([\d,]+), an? (increase|decrease) of ([\d,]+) from the previous week's level\./.exec(block)
  if (parts.length !== 2 || !line || !lead || line[1] !== lead[1] || line[4] !== lead[3] ||
    (line[3] === '+') !== (lead[2] === 'increase')) throw new Error('check_manually')
  const value = count(line[1]), prior = count(line[2])
  if (value - prior !== (line[3] === '+' ? 1 : -1) * count(line[4])) throw new Error('check_manually')
  return pair(id, period, value, prior, null)
}

function supplementary(period: string, first: number, continued: number) {
  return [
    { indicatorId: initial, period, value: first, previous: null, before: null },
    { indicatorId: continuing, period: shift(period, -7), value: continued, previous: null, before: null },
  ]
}

function resumedHistory(text: string, weekly: Release): Release[] {
  const parts = text.split('Seasonally Adjusted US Weekly UI Claims (in thousands) Change Change from from ' +
    'Initial Prior 4-Week Insured Prior 4-Week Week Ending Claims Week Average Unemployment Week Average IUR ')
  if (parts.length !== 2) throw new Error('check_manually')
  const points = new Map<string, { first: number, continued: number }>()
  // One preceding row checks the earliest continued-claims change.
  for (const period of ['2025-09-13', '2025-09-20', ...suspended]) {
    const match = parts[1].split(printDay(period) + ', 2025 ')
    const row = /^(\d{3}) (-?\d+) [\d,]+\.\d{2} ([\d,]+) (-?\d+) [\d,]+\.\d{2} \d+\.\d /.exec(match[1] ?? '')
    if (match.length !== 2 || !row) throw new Error('check_manually')
    const first = count(row[1]) * 1000, continued = count(row[3]) * 1000
    const previous = points.get(shift(period, -7))
    if (previous && (first - previous.first !== +row[2] * 1000 ||
      continued - previous.continued !== +row[4] * 1000)) throw new Error('check_manually')
    points.set(period, { first, continued })
  }
  const last = points.get('2025-11-08')!
  if (last.first !== weekly.observations[1].value || last.continued !== weekly.observations[2].value ||
    points.get('2025-11-01')!.continued !== weekly.observations[3].value) throw new Error('check_manually')
  return [...suspended].map(period => ({
    ...weekly, period, vintage: 'historical.2025-11-20',
    locator: 'ETA 复发周报第 6 页季调历史，千人换算为人。' + shutdownNote,
    observations: supplementary(period, points.get(period)!.first, points.get(shift(period, -7))!.continued),
  }))
}

function parseBulletin(period: string, raw: string, seen: string): Bulletin {
  if (isClaimsSuspended(period) || !claimsDates(period.slice(0, 7), seen).includes(period)) throw new Error('check_manually')
  const day = reportDate(period)
  const text = raw.replaceAll('’', "'").replace(/\s+/g, ' ').replace(/(\(Eastern\) \w+, \w+ )0([1-9]),/, '$1$2,')
  const weekday = wednesdays.has(day) ? 'Wednesday' : 'Thursday'
  const stamp = 'EMBARGOED UNTIL 8:30 A.M. (Eastern) ' + weekday + ', ' + printDay(day) + ', ' + day.slice(0, 4) + ' '
  const prefix = 'UNEMPLOYMENT INSURANCE WEEKLY CLAIMS SEASONALLY ADJUSTED DATA In the week ending '
    + printDay(period) + ', the advance figure for seasonally adjusted initial claims was '
  const parts = text.split(prefix)
  const intro = parts[0].split(stamp)
  if (parts.length !== 2 || intro.length !== 2) throw new Error('check_manually')
  const prior = shift(period, -7)
  const blocks = parts[1].split('The advance number for seasonally adjusted insured unemployment during the week ending '
    + printDay(prior) + ' was ')
  if (blocks.length !== 2) throw new Error('check_manually')
  if (period === restartPeriod) {
    if (!intro[1].includes('there will be no publication of the Unemployment Insurance Claims news releases ' +
      'that would have been published from October 2, 2025, through November 13, 2025.')) throw new Error('check_manually')
    const weekly = release(period, [
      ...resumedSeries(text, blocks[0], initial, period), ...resumedSeries(text, blocks[1], continuing, prior),
    ], seen)
    weekly.locator = 'ETA 复发周报第 1、4 页，初请、受保失业人数及前周比较值。' + shutdownNote
    return { weekly, historical: resumedHistory(text, weekly) }
  }
  if (intro[1] && !/^(?:REVISION TO SEASONAL ADJUSTMENT FACTORS )?Note: .{1,900}seasonal (?:adjustment|factors).{0,900}\. $/i.test(intro[1])) {
    throw new Error('check_manually')
  }
  return { weekly: release(period, [...series(blocks[0], initial, period), ...series(blocks[1], continuing, prior)], seen),
    historical: [] }
}

export function parseClaims(period: string, raw: string, seen = new Date().toISOString()): Release {
  return parseBulletin(period, raw, seen).weekly
}

async function fetchBulletin(period: string, request: typeof fetch) {
  const text = await fetchPdfText(archive(reportDate(period)), period === restartPeriod ? 6 : 1, request)
  return text === null ? null : parseBulletin(period, text, new Date().toISOString())
}

async function fetchWeeks(dates: string[], request: typeof fetch, restart: () => ReturnType<typeof fetchBulletin>) {
  if (!dates.length) throw new Error('not_due')
  const rows: Release[] = []
  for (const period of dates) {
    if (isClaimsSuspended(period)) continue
    const report = await (period === restartPeriod ? restart() : fetchBulletin(period, request))
    if (report) rows.push(report.weekly)
  }
  return rows
}

export async function fetchClaims(month: string, request: typeof fetch = fetch): Promise<Release[]> {
  return fetchWeeks(claimsDates(month), request, () => fetchBulletin(restartPeriod, request))
}

async function nationalReport(year: string, request: typeof fetch) {
  const url = 'https://oui.doleta.gov/unemploy/wkclaims/report.asp'
  const body = new URLSearchParams({ level: 'us', strtdate: year, enddate: year, filetype: 'html', submit: 'Submit' })
  const response = await request(url, { method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(15_000) })
    .catch(() => { throw new Error('read_failed') })
  if (response.status !== 200) throw new Error('http_' + response.status)
  const html = await response.text().catch(() => { throw new Error('read_failed') })
  const seen = new Date().toISOString()
  if (html.length > 512_000 || !/^text\/html\b/i.test(response.headers.get('content-type') ?? '')) throw new Error('check_manually')
  const doc = htmlDocument(html)
  const initialHeaders = doc.querySelectorAll('th[id="sa_initial_claims"]')
  const table = initialHeaders[0]?.closest('table')
  if (initialHeaders.length !== 1 || !table || table.querySelectorAll('th[id="sa_continued_claims"]').length !== 1 ||
    !Array.from(doc.querySelectorAll('h1')).some(h => h.textContent.includes('Report r539cy'))) throw new Error('check_manually')
  const periods = new Set<string>()
  const rows = []
  for (const row of table.querySelectorAll('tr')) {
    const day = row.querySelector('th')?.textContent.trim() ?? ''
    if (!day.endsWith('/' + year)) continue
    const period = year + '-' + day.slice(0, 2) + '-' + day.slice(3, 5)
    if (!/^\d{2}\/\d{2}\/\d{4}$/.test(day) || new Date(period).getUTCDay() !== 6 ||
      new Date(period).toISOString().slice(0, 10) !== period || periods.has(period)) throw new Error('check_manually')
    periods.add(period)
    const column = (key: string) => {
      const cell = row.querySelectorAll('td[headers="' + day + ' sa_' + key + '_claims"]')
      if (cell.length !== 1) throw new Error('check_manually')
      const value = cell[0].textContent.trim()
      return value ? count(value) : null
    }
    const first = column('initial'), continued = column('continued')
    if (first !== null || continued !== null) rows.push({ period, initial: first, continuing: continued })
  }
  return { url, seen, vintage: 'current', rows }
}

// The public comparison helper still exposes only the requested month.
export async function fetchCurrentClaims(month: string, request: typeof fetch = fetch) {
  validateMonth(month)
  if (month > localDate(zone, new Date().toISOString()).slice(0, 7)) throw new Error('not_due')
  const report = await nationalReport(month.slice(0, 4), request)
  return { ...report, rows: report.rows.filter(row => row.period.startsWith(month)) }
}

// One mutable national report per history run, only for confirmed cancelled
// releases. Missing ordinary PDFs and missing cells must stay missing.
export function createClaimsHistoryReader() {
  let report: ReturnType<typeof nationalReport> | undefined
  let resumed: ReturnType<typeof fetchBulletin> | undefined
  return async (month: string, request: typeof fetch = fetch): Promise<Release[]> => {
    const dates = claimsDates(month)
    const restart = () => resumed ??= fetchBulletin(restartPeriod, request)
    const rows = await fetchWeeks(dates, request, restart)
    const missing = dates.filter(isClaimsSuspended)
    if (!missing.length || new Date().toISOString() < embargo(reportDate(restartPeriod))) return rows
    const historical = (await restart())?.historical ?? []
    rows.push(...historical.filter(r => missing.includes(r.period)))
    report ??= nationalReport('2025', request)
    const { url, seen, rows: values } = await report
    const byWeek = new Map(values.map(row => [row.period, row]))
    for (const period of missing) {
      const prior = shift(period, -7)
      const first = byWeek.get(period)?.initial, continued = byWeek.get(prior)?.continuing
      if (first == null || continued == null) continue
      rows.push({
        family, period, sourceId: 'dol', vintage: 'current', url, zone, timeBasis: 'retrieval',
        plannedAt: null, releasedAt: null, firstSeenAt: seen, knownAt: new Date().toISOString(),
        locator: 'ETA National r539cy 2025，季调初请及前一周续请现行历史。' + shutdownNote + '，见 ' + restartUrl,
        observations: supplementary(period, first, continued),
      })
    }
    return rows.sort((a, b) => a.period.localeCompare(b.period))
  }
}

export const claimsSample = [
  release('2026-04-04', [
    ...pair(initial, '2026-04-04', 219000, 203000, 202000),
    ...pair(continuing, '2026-03-28', 1794000, 1832000, 1841000),
  ], '2026-12-27T19:07:30.593Z'),
  release('2026-04-11', [
    ...pair(initial, '2026-04-11', 207000, 218000, 219000),
    ...pair(continuing, '2026-04-04', 1818000, 1787000, 1794000),
  ], '2026-12-27T19:08:17.723Z'),
]
