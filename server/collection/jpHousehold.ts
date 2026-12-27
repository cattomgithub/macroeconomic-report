import type { Indicator, Release, Source } from '../data/types.ts'
import { csvRows, localDate, validateMonth } from './csv.ts'

const zone = 'Asia/Tokyo'
const url = 'https://www.e-stat.go.jp/stat-search/file-download?fileKind=1&statInfId=000040270648'
const sourceId = 'stat-jp-household'
const family = 'JP-SPENDING'
const indicatorId = 'jp.spending'
const limit = 512 * 1024
const planned = (period: string) => period === '2026-10' ? '2026-12-07T23:30:00.000Z' : null

export const jpHouseholdSources: Source[] = [{
  id: sourceId, name: '日本总务省统计局家计调查（e-Stat）',
  usage: '本项目摘编自日本总务省统计局家计调查长期表 1-1，经 e-Stat 提供。保留统计期、家庭范围、表号和原始链接。',
}]
export const jpHouseholdIndicators: Indicator[] = [{
  id: indicatorId, family, sourceId, name: '家庭消费支出', economy: '日本', dimension: '就业与消费',
  frequency: '月', basis: '两人及以上家庭实际支出同比', unit: '%', change: '同比',
  adjustment: '未季调', annualized: false, validFrom: null, level: 'A',
}]

function release(period: string, value: number, previous: number | null, at: string): Release {
  return {
    family, sourceId, url, period, zone, vintage: 'current', timeBasis: 'retrieval',
    locator: '家计调查长期表 1-1，二人以上の世帯，消費支出，实际同比，' + period,
    plannedAt: planned(period),
    releasedAt: null, firstSeenAt: at, knownAt: at,
    observations: [{ indicatorId, period, value, previous, before: null }],
  }
}

// Statistics Bureau of Japan, Family Income and Expenditure Survey via e-Stat.
export const jpHouseholdSample: Release[] = [release('2026-10', -1.4, -6.8, '2026-12-27T19:22:17.978Z')]

function rate(cell: string) {
  const text = cell.normalize('NFKC').replace(/^[▲△−]/, '-')
  if (text === '' || text === '-' || text === '*') return null
  if (!/^-?\d{1,3}(?:\.\d)?$/.test(text) || +text < -100) throw new Error('check_manually')
  return +text === 0 ? 0 : +text
}

function parseSpending(period: string, text: string, at: string): Release[] {
  const [numbers, years, , months, ...body] = csvRows(text, limit)
  if (numbers?.[0].normalize('NFKC') !== '二人以上の世帯_実質増減率[%]' ||
    months?.slice(0, 6).join(',') !== '表側連番,階層,大分類,中分類,小分類,品目分類') throw new Error('check_manually')
  const rows = body.filter(row => row[5] === '消費支出')
  if (rows.length !== 1 || rows[0].slice(1, 5).join(',') !== '1,-,-,-') throw new Error('check_manually')
  // January carries the year for its block. Verify every header before using adjacent columns.
  let position = -1
  for (let i = 6; i < months.length; i++) {
    const year = 2000 + Math.floor((i - 6) / 12)
    const month = (i - 6) % 12 + 1
    if (numbers[i] !== String(i - 5) || years[i] !== (month === 1 ? year + '年' : '')
      || months[i] !== month + '月') throw new Error('check_manually')
    if (period === year + '-' + String(month).padStart(2, '0')) position = i
  }
  if (position === -1) return []
  const value = rate(rows[0][position])
  return value === null ? [] : [release(period, value, position > 6 ? rate(rows[0][position - 1]) : null, at)]
}

export async function fetchSpending(period: string, request: typeof fetch = fetch): Promise<Release[]> {
  validateMonth(period)
  if (period < '2000-01') throw new Error('check_manually')
  const now = new Date().toISOString()
  if (period >= localDate(zone, now).slice(0, 7) || (planned(period) ?? '') > now) throw new Error('not_due')
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) })
    .catch(() => { throw new Error('read_failed') })
  if (response.status !== 200) throw new Error('http_' + response.status)
  if (!/^text\/csv(?:;|$)/i.test(response.headers.get('content-type') ?? '')
    || Number(response.headers.get('content-length')) > limit) throw new Error('check_manually')
  const bytes = await response.arrayBuffer().catch(() => { throw new Error('read_failed') })
  if (bytes.byteLength > limit) throw new Error('check_manually')
  // The actual file has been Shift_JIS even when the HTTP header claimed UTF-8.
  for (const encoding of ['utf-8', 'shift_jis']) {
    let text: string
    try { text = new TextDecoder(encoding, { fatal: true }).decode(bytes) }
    catch { continue }
    return parseSpending(period, text, new Date().toISOString())
  }
  throw new Error('check_manually')
}
