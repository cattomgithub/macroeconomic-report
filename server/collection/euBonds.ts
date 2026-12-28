import { setTimeout as delay } from 'node:timers/promises'
import type { Indicator, Observation, Release, Source } from '../data/types.ts'
import { checkTradingDate, localDate, monthRange } from './csv.ts'

export const euBondSource: Source = {
  id: 'riksbank', name: 'Sveriges Riksbank, SWEA',
  usage: 'Source: Sveriges Riksbank。德法 10 年期国债日利率，底层提供方 Refinitiv。利差为本项目计算，不代表盘中同步报价。',
}
const zone = 'Europe/Stockholm'
const countries = { DEGVB10Y: '德国', FRGVB10Y: '法国' }
const keys = Object.keys(countries)
export const euBondIndicators: Indicator[] = Object.entries(countries).map(([series, economy]) => ({
  id: series.slice(0, 2).toLowerCase() + '.bond.10y', family: 'EU-BONDS', economy, dimension: '财政信用',
  name: economy + '国债收益率', frequency: '日', unit: '%', change: '年收益率', adjustment: '不适用',
  basis: 'SWEA ' + series + '，10 年期国债名义收益率，按来源交易日',
  level: 'B', annualized: false, validFrom: null, sourceId: euBondSource.id,
}))

function monthUrl(month: string, through = month) {
  const { start, end } = monthRange(month, through)
  return 'https://api.riksbank.se/swea/v1/Observations/ByGroup/100/' + start + '/' + end
}

// Group 100 includes other countries. Keep each source date separate, including
// one-sided quotes, so that the pipeline can retire a missing input after a revision.
function parse(month: string, rows: unknown, capturedAt: string, through = month): Release[] {
  const url = monthUrl(month,through)
  if (!Array.isArray(rows)) throw new Error('check_manually')
  const today = localDate(zone, capturedAt)
  const dates = new Map<string, Map<string, number>>()
  for (const row of rows) {
    if (typeof row?.seriesId !== 'string' || !/^[A-Z]{2}GVB10Y$/.test(row.seriesId)) throw new Error('check_manually')
    if (!Object.hasOwn(countries, row.seriesId)) continue
    const { date, value, seriesId } = row
    // Riksbank international rates are published the following day, around 09:10.
    // The API does not expose a precise fixing time. Never backdate publication.
    if (typeof date !== 'string' || date >= today || !Number.isFinite(value)) throw new Error('check_manually')
    const target = date.slice(0,7)
    if (target < month || target > through) throw Error('check_manually')
    checkTradingDate(date, target, today)
    const pair = dates.get(date) ?? new Map<string, number>()
    if (pair.has(seriesId)) throw new Error('check_manually')
    pair.set(seriesId, value)
    dates.set(date, pair)
  }
  if (rows.length && !dates.size) throw new Error('check_manually')
  return [...dates.keys()].sort().map(period => {
    const pair = dates.get(period)!
    const observations: Observation[] = []
    for (const [i, series] of keys.entries()) {
      if (pair.has(series)) observations.push({
        indicatorId: euBondIndicators[i].id, period, value: pair.get(series)!, previous: null, before: null,
      })
    }
    return {
      family: 'EU-BONDS', vintage: 'daily', period, sourceId: euBondSource.id, url,
      locator: 'SWEA 100，' + period + '，' + keys.filter(k => pair.has(k)).join('、') + '，单位 %',
      zone, timeBasis: 'retrieval', firstSeenAt: capturedAt, knownAt: capturedAt, plannedAt: null, releasedAt: null,
      observations,
    }
  })
}

// SWEA's unauthenticated quota is 5 requests/minute per IP. Share a rolling
// limit between scheduled checks and multi-month backfills in this process.
const starts: number[] = []
export async function waitForEuBondSlot() {
  while (starts.length >= 5) {
    const remaining = starts[0] + 61_000 - performance.now()
    if (remaining > 0) await delay(Math.ceil(remaining))
    else starts.shift()
  }
  starts.push(performance.now())
}

export async function fetchEuBonds(month: string, request: typeof fetch = fetch): Promise<Release[]> {
  return fetchEuBondRange(month, month, request)
}

export async function fetchEuBondRange(month: string, through: string, request: typeof fetch = fetch) {
  const url = monthUrl(month,through)
  const limit = month === through ? 65_536 : 524_288
  if (through + '-01' >= localDate(zone, new Date().toISOString())) throw new Error('not_due')
  if (request === fetch) await waitForEuBondSlot()
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) })
    .catch(() => { throw new Error('read_failed') })
  if (!response.ok) throw new Error('http_' + response.status)
  if (response.status === 204) return []
  if (response.status !== 200 || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')
    || Number(response.headers.get('content-length')) > limit) throw new Error('check_manually')
  const body = await response.text().catch(() => { throw new Error('read_failed') })
  if (body.length > limit) throw new Error('check_manually')
  let rows: unknown
  try { rows = JSON.parse(body) } catch { throw new Error('check_manually') }
  return parse(month, rows, new Date().toISOString(),through)
}

// Source: Sveriges Riksbank. Group 100, selected dates and series.
export const euBondsSample = parse('2026-04', [
  { seriesId: 'DEGVB10Y', date: '2026-04-09', value: 2.989 },
  { seriesId: 'DEGVB10Y', date: '2026-04-10', value: 3.0666 },
  { seriesId: 'DEGVB10Y', date: '2026-04-13', value: 3.0998 },
  { seriesId: 'FRGVB10Y', date: '2026-04-09', value: 3.6083 },
  { seriesId: 'FRGVB10Y', date: '2026-04-10', value: 3.7081 },
  { seriesId: 'FRGVB10Y', date: '2026-04-13', value: 3.7276 },
], '2026-12-28T06:06:56.294Z')
