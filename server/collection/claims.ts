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

// Normal Thursday candidates only. Require the release itself to prove each date.
export function claimsDates(month: string, now = new Date().toISOString()) {
  validateMonth(month)
  const dates: string[] = []
  for (let day = month + '-01'; day.startsWith(month); day = shift(day, 1)) {
    if (new Date(day).getUTCDay() === 6 && embargo(shift(day, 5)) <= now) dates.push(day)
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
    const matches = [...text.matchAll(/The previous week's level was revised (up|down) by ([\d,]+) from ([\d,]+) to ([\d,]+)\./g)]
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
  const day = shift(period, 5)
  return {
    family, period, sourceId: 'dol', vintage: 'initial', url: archive(day), zone, timeBasis: 'embargo',
    plannedAt: null, releasedAt: embargo(day), firstSeenAt: seen, knownAt: seen, observations,
    locator: 'ETA 周报第 1 页 Seasonally Adjusted Data，初请、受保失业人数及前周修订',
  }
}

export function parseClaims(period: string, raw: string, seen = new Date().toISOString()): Release {
  if (!claimsDates(period.slice(0, 7), seen).includes(period)) throw new Error('check_manually')
  const day = shift(period, 5)
  const text = raw.replaceAll('’', "'").replace(/\s+/g, ' ')
  const prefix = 'EMBARGOED UNTIL 8:30 A.M. (Eastern) Thursday, ' + printDay(day) + ', ' + day.slice(0, 4)
    + ' UNEMPLOYMENT INSURANCE WEEKLY CLAIMS SEASONALLY ADJUSTED DATA In the week ending '
    + printDay(period) + ', the advance figure for seasonally adjusted initial claims was '
  const parts = text.split(prefix)
  if (parts.length !== 2) throw new Error('check_manually')
  const prior = shift(period, -7)
  const blocks = parts[1].split('The advance number for seasonally adjusted insured unemployment during the week ending '
    + printDay(prior) + ' was ')
  if (blocks.length !== 2) throw new Error('check_manually')
  return release(period, [...series(blocks[0], initial, period), ...series(blocks[1], continuing, prior)], seen)
}

export async function fetchClaims(month: string, request: typeof fetch = fetch): Promise<Release[]> {
  const dates = claimsDates(month)
  if (!dates.length) throw new Error('not_due')
  const rows: Release[] = []
  for (const period of dates) {
    const text = await fetchPdfText(archive(shift(period, 5)), 1, request)
    if (text !== null) rows.push(parseClaims(period, text))
  }
  return rows
}

// This is the mutable National report. Return comparison rows, deliberately not Release records.
export async function fetchCurrentClaims(month: string, request: typeof fetch = fetch) {
  validateMonth(month)
  const year = month.slice(0, 4)
  if (month > localDate(zone, new Date().toISOString()).slice(0, 7)) throw new Error('not_due')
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
    if (!day.startsWith(month.slice(5) + '/') || !day.endsWith('/' + year)) continue
    const period = month + '-' + day.slice(3, 5)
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
