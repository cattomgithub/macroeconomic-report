import type { Observation, Release } from '../data/types.ts'
import { checkTradingDate, csvRows, localDate, validateMonth } from './csv.ts'
import { calendarDay, jgbEarliest } from './historyCalendar.ts'

const zone = 'Asia/Tokyo'
const base = 'https://www.mof.go.jp/english/policy/jgbs/reference/interest_rate/'
const history = base + 'historical/jgbcme_all.csv'
const current = base + 'jgbcme.csv'
const maxBytes = 2 * 1024 * 1024
const tenors = { '10Y': 'jp.jgb.10y', '30Y': 'jp.jgb.30y' }

function decode(bytes: ArrayBuffer) {
  if (bytes.byteLength > maxBytes) throw new Error('check_manually')
  // The English numeric records are ASCII. Only the current file's footnote uses a Japanese mark.
  for (const encoding of ['utf-8', 'shift_jis']) {
    try {
      const csv = new TextDecoder(encoding, { fatal: true }).decode(bytes)
      if (/^[\x20-\x7e\r\n※]+$/.test(csv)) return csv
    } catch { /* Try the other encoding without substituting corrupt bytes. */ }
  }
  throw new Error('check_manually')
}

function parseJgb(month: string, url: string, csv: string, capturedAt: string): Release[] {
  const today = localDate(zone, capturedAt)
  const [title, columns, ...rows] = csvRows(csv, maxBytes)
  const label = new Intl.DateTimeFormat('en-US', { timeZone: zone, month: 'long', year: 'numeric' })
    .format(new Date(month + '-01T00:00:00Z'))
  if (title?.[0] !== (url === current ? 'Interest Rate (' + label + ')' : 'Interest Rate')
    || title.at(-1) !== '(Unit : %)' || title.slice(1, -1).some(Boolean)
    || columns?.[0] !== 'Date' || new Set(columns).size !== columns.length
    || !columns.slice(1).every(c => /^[1-9]\d?Y$/.test(c))
    || !Object.keys(tenors).every(c => columns.includes(c))) throw new Error('check_manually')

  const releases: Release[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    if (url === current && (!row[0] || row[0].trimStart().startsWith('※If you cannot download the latest csv data,'))
      && !row.slice(1).some(Boolean)) continue
    const match = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(row[0])
    if (!match) throw new Error('check_manually')
    const period = match[1] + '-' + match[2].padStart(2, '0') + '-' + match[3].padStart(2, '0')
    if (url === history && period.slice(0, 7) !== month) continue
    checkTradingDate(period, month, today)
    if (calendarDay('JP-JGB',period) === 'closed' || seen.has(period)) throw new Error('check_manually')
    let earliest = jgbEarliest(period)
    if (!earliest) {
      // Beyond the reviewed years, retain the older weekday lower bound.
      const next = new Date(period + 'T09:30:00+09:00')
      do next.setUTCDate(next.getUTCDate() + 1)
      while ([0, 6].includes(next.getUTCDay()))
      earliest = next.toISOString()
    }
    if (capturedAt < earliest) throw new Error('check_manually')
    seen.add(period)
    const observations: Observation[] = []
    for (const [tenor, indicatorId] of Object.entries(tenors)) {
      const cell = row[columns.indexOf(tenor)]
      if (cell === '' || cell === '-') continue
      if (!/^-?\d+(?:\.\d+)?$/.test(cell) || !Number.isFinite(+cell)) throw new Error('check_manually')
      observations.push({ indicatorId, period, value: +cell, previous: null, before: null })
    }
    if (!observations.length) continue
    releases.push({
      family: 'JP-JGB', period, observations, sourceId: 'mof-jp', vintage: 'daily', url, zone,
      locator: 'Date ' + row[0] + '，10Y、30Y，单位 %', timeBasis: 'retrieval',
      plannedAt: null, releasedAt: null, firstSeenAt: capturedAt, knownAt: capturedAt,
    })
  }
  return releases.sort((a, b) => a.period.localeCompare(b.period))
}

export async function fetchJgb(month: string, request: typeof fetch = fetch): Promise<Release[]> {
  validateMonth(month)
  const localMonth = localDate(zone, new Date().toISOString()).slice(0, 7)
  if (month > localMonth) throw new Error('not_due')
  const url = month === localMonth ? current : history
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) })
    .catch(() => { throw new Error('read_failed') })
  if (!response.ok) throw new Error('http_' + response.status)
  if (response.status !== 200 || !/^(text|application)\/csv(;|$)/i.test(response.headers.get('content-type') ?? '')
    || Number(response.headers.get('content-length')) > maxBytes) throw new Error('check_manually')
  const bytes = await response.arrayBuffer().catch(() => { throw new Error('read_failed') })
  return parseJgb(month, url, decode(bytes), new Date().toISOString())
}

// Ministry of Finance, Japan. Selected columns and dates from the official historical CSV.
export const jgbSample = parseJgb('2026-04', history, `Interest Rate,,(Unit : %)
Date,10Y,30Y
2026/4/9,2.397,3.619
2026/4/10,2.439,3.638
2026/4/13,2.467,3.698`, '2026-12-27T18:36:19.417Z')
