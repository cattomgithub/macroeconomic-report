import type { DatabaseSync } from 'node:sqlite'
import { eurostatBreak } from '../collection/eurostat.ts'
import { calendarDay } from '../collection/historyCalendar.ts'
import { releaseBasis } from '../collection/releaseBasis.ts'
import { shift } from '../collection/schedule.ts'
import { readerSeries, type ReaderPoint, type ReaderVersion } from './markets.ts'

export type Brief = {
  id: string
  names: [string, string]
  ids: [string, string]
  economy: string
  topic: string
  unit: string
  source: string
  url: string | null
  usage: string
  basis: [string, string]
  knownAt: string
  rows: { period: string; a: number | null; b: number | null }[]
}

type Pair = Pick<Brief, 'id' | 'names' | 'ids' | 'economy' | 'topic'>
const pairs: Pair[] = [
  {
    id: 'treasury',
    economy: '美国',
    topic: '美国国债收益率',
    names: ['10 年期', '2 年期'],
    ids: ['us.ust.10y', 'us.ust.2y'],
  },
  {
    id: 'tokyo',
    economy: '日本',
    topic: '东京都区部消费价格',
    names: ['综合 CPI', '核心 CPI'],
    ids: ['jp.tokyo.cpi', 'jp.tokyo.core_cpi'],
  },
  {
    id: 'prices',
    economy: '中国',
    topic: '中国居民消费价格',
    names: ['CPI', '核心 CPI'],
    ids: ['cn.cpi.yoy', 'cn.core_cpi.yoy'],
  },
  {
    id: 'pmi',
    economy: '中国',
    topic: '中国制造业采购经理指数',
    names: ['制造业 PMI', '新订单'],
    ids: ['cn.pmi.manufacturing', 'cn.pmi.orders'],
  },
  {
    id: 'euro',
    economy: '欧元区',
    topic: '欧元区消费价格',
    names: ['HICP', '核心 HICP'],
    ids: ['ea.hicp.yoy', 'ea.core_hicp.yoy'],
  },
  {
    id: 'japan',
    economy: '日本',
    topic: '日本国债收益率',
    names: ['30 年期', '10 年期'],
    ids: ['jp.jgb.30y', 'jp.jgb.10y'],
  },
  {
    id: 'money',
    economy: '中国',
    topic: '中国货币供应量',
    names: ['M2', 'M1'],
    ids: ['cn.m2.yoy', 'cn.m1.yoy'],
  },
]

function basis(v: ReaderVersion) {
  // Tokyo's CPI benchmark and table are recorded in the source locator.
  const table = v.id.startsWith('jp.tokyo.') && v.locator.match(/^\d{4} 年基准，表 1-2，/)?.[0]
  return table ? table + v.basis : v.basis
}

function available(p?: ReaderPoint) {
  return p && !p.reason && p.value !== null && p.scope === null ? p.selected : null
}

function comparable(v: ReaderVersion, latest: ReaderVersion) {
  return (
    basis(v) === basis(latest) &&
    v.unit === latest.unit &&
    v.source === latest.source &&
    v.adjustment === latest.adjustment &&
    v.annualized === latest.annualized
  )
}

// Walk backwards so a break in basis cuts off the older observations. Keep
// unavailable cells null, including entirely absent months and known open days.
function* dates(end: string) {
  if (end.length === 7) {
    for (let i = 0; i < 36; i++) yield shift(end, -i)
  } else {
    const start = shift(end.slice(0, 7), -12) + end.slice(7)
    const until = Date.parse(end)
    for (let t = until; t > until - 366 * 86_400_000; t -= 86_400_000) {
      const day = new Date(t).toISOString().slice(0, 10)
      if (day <= start) return
      yield day
    }
  }
}

function compare(db: DatabaseSync, pair: Pair, asOf: string): Brief | null {
  const [left, right] = pair.ids.map((id) => readerSeries(db, id, asOf))
  if (!left || !right || left.reason || right.reason) return null
  const last = left.points.at(-1)
  const other = right.points.at(-1)
  const a = available(last)
  const b = available(other)
  if (
    !last ||
    !a ||
    !b ||
    last.period !== other?.period ||
    a.source !== b.source ||
    a.unit !== b.unit ||
    a.usage !== b.usage
  )
    return null
  // Eurostat publishes the components separately. A historical fixed-area
  // release cannot be compared to one covering the changing membership.
  if (pair.id === 'euro') {
    const area = (v: ReaderVersion) =>
      releaseBasis({ family: 'EA-HICP', period: v.releasePeriod, vintage: v.vintage })
    if (area(a) !== area(b)) return null
  }
  const firstSeries = new Map(left.points.map((p) => [p.period, p]))
  const secondSeries = new Map(right.points.map((p) => [p.period, p]))
  const rows: Brief['rows'] = []
  let oldestPair = 0
  for (const period of dates(last.period)) {
    const x = available(firstSeries.get(period))
    const y = available(secondSeries.get(period))
    if (
      period.length === 10 &&
      !firstSeries.has(period) &&
      !secondSeries.has(period) &&
      calendarDay(pair.id === 'treasury' ? 'US-UST' : 'JP-JGB', period) !== 'expected'
    )
      continue
    if ((x && !comparable(x, a)) || (y && !comparable(y, b))) break
    const flags = [x && eurostatBreak(x.id, x.locator), y && eurostatBreak(y.id, y.locator)]
    if (flags.includes('definition')) break
    rows.push({ period, a: x?.value ?? null, b: y?.value ?? null })
    if (x && y) oldestPair = rows.length
    if (flags.includes('break')) break
  }
  if (oldestPair < 2) return null
  const note = pair.id === 'tokyo' && a.vintage.startsWith('flash') ? '，最新一期为中旬速报' : ''
  return {
    ...pair,
    unit: a.unit,
    source: a.source,
    usage: a.usage,
    url: a.url === b.url ? a.url : null,
    basis: [basis(a) + note, basis(b) + note],
    knownAt: a.knownAt > b.knownAt ? a.knownAt : b.knownAt,
    rows: rows.slice(0, oldestPair).reverse(),
  }
}

export function briefs(db: DatabaseSync, asOf: string): Brief[] {
  return pairs.map((pair) => compare(db, pair, asOf)).filter((brief) => brief !== null)
}
