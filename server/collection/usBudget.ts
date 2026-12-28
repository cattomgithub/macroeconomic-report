import type { Indicator, Release, Source } from '../data/types.ts'
import { localDate, validateMonth } from './csv.ts'

const zone = 'America/New_York'
const endpoint = 'https://api.fiscaldata.treasury.gov/services/api/fiscal_service/v1/accounting/mts/mts_table_1'
const months = ['October', 'November', 'December', 'January', 'February', 'March',
  'April', 'May', 'June', 'July', 'August', 'September']
const id = 'us.budget.deficit'
const family = 'US-BUDGET'

export const usBudgetSource: Source = {
  id: 'us-mts', name: '美国财政部 Fiscal Data', usage: 'Monthly Treasury Statement 表 1，保留统计月份和财年。项目将美元转换为百万美元。',
}
export const usBudgetIndicators: Indicator[] = [{
  id, family, sourceId: usBudgetSource.id, economy: '美国', dimension: '财政信用', level: 'A', frequency: '月',
  name: '联邦财政赤字', basis: '当月，财年累计另列，赤字为正', unit: '百万美元',
  change: '当月收支差额', adjustment: '未季调', annualized: false, validFrom: null,
}]

function check(ok: unknown): asserts ok {
  if (!ok) throw Error('check_manually')
}

function statement(period: string) {
  validateMonth(period)
  const month = Number(period.slice(5))
  const year = Number(period.slice(0, 4))
  const date = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
  const url = endpoint + '?filter=record_date:eq:' + date + '&page%5Bsize%5D=100'
  return { date, url, fiscal: year + (month >= 10 ? 1 : 0), position: (month + 2) % 12 }
}

function release(period: string, seen: string, value: number, previous: number | null, total: number): Release {
  const { fiscal, url, position } = statement(period)
  return {
    family, period, sourceId: usBudgetSource.id, zone, url, vintage: 'current', timeBasis: 'retrieval',
    plannedAt: null, releasedAt: null, firstSeenAt: seen, knownAt: seen,
    locator: 'MTS 表 1，FY ' + fiscal + '，' + months[position] + ' 当月赤字，另列财年累计 ' + total + ' 百万美元',
    observations: [{ indicatorId: id, period, value, previous, before: null }],
  }
}

// U.S. Treasury, MTS table 1. The November statement includes its own October comparison.
export const usBudgetSample = [
  release('2026-11', '2026-12-28T06:15:23.303Z', 182577.69847692, 404063.54787759, 586641.24635451),
]

// Keep every comparison in integer cents. A negative deficit is a surplus.
function cents(value: string) {
  check(typeof value === 'string' && /^-?\d+\.\d{2}$/.test(value))
  const n = Number(value.replace('.', ''))
  check(Number.isSafeInteger(n))
  return n === 0 ? 0 : n
}

type Row = Record<string, string>
const keys = ['current_month_gross_rcpt_amt', 'current_month_gross_outly_amt', 'current_month_dfct_sur_amt']
function amounts(row: Row) {
  const [receipts, outlays, deficit] = keys.map(key => cents(row[key]))
  // API values include cents even though the printed statement is in millions.
  // A future switch to millions in the API must not silently rescale the series.
  check(outlays >= 1e11 && receipts >= 1e11 && outlays - receipts === deficit)
  return { receipts, outlays, deficit }
}

export function parseUsBudget(period: string, payload: unknown, seen: string): Release[] {
  const { date, fiscal, position } = statement(period)
  check(date < localDate(zone, seen) && Date.parse(seen) <= Date.now())
  check(payload && typeof payload === 'object')
  const { data, meta } = payload as { data: Row[], meta: Record<string, unknown> }
  check(Array.isArray(data) && meta?.count === data.length && meta['total-count'] === data.length)
  if (!data.length) return []
  const formats = meta.dataTypes as Record<string, string>
  check(meta['total-pages'] === 1 && keys.every(key => formats?.[key] === 'CURRENCY'))
  check(data.every(row => row && row.table_nbr === '1' && row.record_date === date &&
    row.record_fiscal_year === String(fiscal) && row.record_calendar_year === date.slice(0, 4)
    && row.record_calendar_month === date.slice(5, 7) && row.record_calendar_day === date.slice(8)))

  // Both fiscal years have an October row and a YTD row. Identify their parents,
  // then require the corresponding line number, record type and fiscal sequence.
  function find(seq: string, desc: string, kind: string, parent?: string) {
    const rows = data.filter(r => r.sequence_number_cd === seq)
    const row = rows[0]
    check(rows.length === 1 && row.classification_desc === desc && row.data_type_cd === kind &&
      row.record_type_cd === (kind === 'D' ? 'MTH' : 'SL') &&
      (parent ? row.parent_id === parent : /^\d+$/.test(row.classification_id)))
    return row
  }
  const parent = find('2', 'FY ' + fiscal, 'S').classification_id
  const records = data.filter(r => r.parent_id === parent)
  check(records.length === position + 2)
  const entries = months.slice(0, position + 1).map((month, i) => {
    const row = find('2.' + (i + 1), month, 'D', parent)
    check(row.line_code_nbr === String(160 + i * 10))
    return amounts(row)
  })
  const total = find('2.' + (position + 2), 'Year-to-Date', 'T', parent)
  check(total.line_code_nbr === '280')
  const ytd = amounts(total)
  for (const key of ['receipts', 'outlays', 'deficit'] as const) {
    check(entries.reduce((n, item) => n + item[key], 0) === ytd[key])
  }
  let previous = entries.at(-2)?.deficit ?? null
  if (!position) {
    const prior = find('1', 'FY ' + (fiscal - 1), 'S').classification_id
    const september = find('1.12', 'September', 'D', prior)
    check(prior !== parent && september.line_code_nbr === '130')
    previous = amounts(september).deficit
  }
  // 100 cents per dollar and 1,000,000 dollars per reporting unit.
  return [release(period, seen, entries[position].deficit / 1e8, previous === null ? null : previous / 1e8, ytd.deficit / 1e8)]
}

export async function fetchUsBudget(period: string, request: typeof fetch = fetch): Promise<Release[]> {
  const { url } = statement(period)
  if (period >= localDate(zone, new Date().toISOString()).slice(0, 7)) throw Error('not_due')
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) })
    .catch(() => { throw Error('read_failed') })
  if (response.status !== 200) throw Error('http_' + response.status)
  const limit = 131_072
  check(!response.redirected && (!response.url || response.url === url) &&
    /^application\/json\b/i.test(response.headers.get('content-type') ?? '')
    && Number(response.headers.get('content-length')) <= limit)
  const bytes = await response.arrayBuffer().catch(() => { throw Error('read_failed') })
  check(bytes.byteLength <= limit)
  let payload: unknown
  try { payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
  catch { throw Error('check_manually') }
  return parseUsBudget(period, payload, new Date().toISOString())
}
