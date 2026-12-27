import type { Release } from '../data/types.ts'
import { checkTradingDate, localDate, validateMonth } from './csv.ts'

const zone = 'America/New_York'
function url(month: string) {
  validateMonth(month)
  const end = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).toISOString().slice(0, 10)
  return 'https://markets.newyorkfed.org/api/rp/results/search.json?startDate=' + month + '-01&endDate=' + end
}

function release(period: string, operationId: string, dollars: number, at: string): Release {
  return {
    family: 'US-RRP', period, sourceId: 'nyfed', vintage: 'daily', url: url(period.slice(0, 7)),
    locator: operationId + '，Reverse Repo / Overnight，totalAmtAccepted，项目换算为亿美元',
    timeBasis: 'retrieval', firstSeenAt: at, knownAt: at, plannedAt: null, releasedAt: null, zone,
    observations: [{ indicatorId: 'us.onrrp', period, value: dollars / 1e8, previous: null, before: null }],
  }
}

// © 2026 Federal Reserve Bank of New York. Content from the New York Fed subject to the Terms of Use at newyorkfed.org.
// Selected auction result. The unit conversion and liquidity proxy are project calculations.
export const rrpSample = [release('2026-04-08', 'RP 040826 26', 177000000, '2026-12-27T18:39:24.363Z')]

export async function fetchRrp(month: string, request: typeof fetch = fetch): Promise<Release[]> {
  const source = url(month)
  if (month > localDate(zone, new Date().toISOString()).slice(0, 7)) throw new Error('not_due')
  const res = await request(source, { redirect: 'error', signal: AbortSignal.timeout(15_000) })
    .catch(() => { throw new Error('read_failed') })
  if (!res.ok) throw new Error('http_' + res.status)
  const at = new Date().toISOString()
  const today = localDate(zone, at)
  try {
    if (res.status !== 200 || !/^application\/json\b/i.test(res.headers.get('content-type') ?? '')) throw Error()
    const raw = await res.text()
    if (raw.length > 524288) throw Error()
    const rows = JSON.parse(raw).repo.operations
    if (!Array.isArray(rows)) throw Error()
    const days = new Map<string, Release>()
    for (const row of rows) {
      if (row.operationType === 'Repo' || row.term === 'Term') continue
      if (row.operationType !== 'Reverse Repo' || row.term !== 'Overnight') throw Error()
      if (/small value/i.test(row.note)) continue
      const { operationDate: day, totalAmtAccepted: dollars, operationId } = row
      checkTradingDate(day, month, today)
      if (row.auctionStatus !== 'Results' || row.operationMethod !== 'Fixed Rate' || row.settlementDate !== day
        || row.note !== '' || !/^RP [0-9 ]+$/.test(operationId) || days.has(day)
        || !Number.isSafeInteger(dollars) || dollars < 0 || row.details.length !== 1
        || row.details[0].securityType !== 'Treasury' || row.details[0].amtAccepted !== dollars) throw Error()
      days.set(day, release(day, operationId, dollars, at))
    }
    return [...days.values()].sort((a, b) => a.period.localeCompare(b.period))
  } catch { throw new Error('check_manually') }
}
