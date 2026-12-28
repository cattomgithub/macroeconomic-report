import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { instant, validPeriod } from '../../data/store.ts'
import type { Release } from '../../data/types.ts'
import { equitySymbols, indexLocator, indexUrl } from './indices.ts'
import { outcomes, type Check, type Outcome, type Receipt } from './types.ts'

const day = 86_400_000
const shanghai = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' })
const midnight = (date: string) => Date.parse(date + 'T00:00:00+08:00')
const script = fileURLToPath(new URL('../../../scripts/phase-1/mac-source.sh', import.meta.url))
export type IndexBatch = { receipt: Receipt, rows: Release[], days: string[] }
type Run = (args: string[]) => Promise<string>
const remote: Run = args => new Promise(resolve => {
  const proc = execFile('/bin/sh', [script, ...args], {
    encoding: 'utf8', timeout: 200_000, maxBuffer: 32_768, killSignal: 'SIGKILL',
  }, (error, stdout) => resolve(error ? '' : stdout))
  proc.stdin?.end()
})

export function validFuyao(args: string[], now = Date.now()) {
  const [host, mode, from, to] = args
  return args.length === 4 && host === 'cts4' && ['query', 'confirm'].includes(mode) &&
    [from, to].every(p => validPeriod(p) && p.length === 10 && p.startsWith('20')) &&
    from.slice(0, 7) === to.slice(0, 7) && from <= to && to < shanghai.format(now) &&
    midnight(to) - midnight(from) < 7 * day
}

export async function readFuyao(args: string[], run: Run = remote): Promise<IndexBatch> {
  if (!validFuyao(args)) throw new Error('invalid_index_range')
  const [host, mode, from, to] = args
  const output = await run([host, 'fuyao-daily', mode, from, to]).catch(() => '')
  const receivedAt = instant(new Date().toISOString())
  const receipt = (outcome: Outcome, calls: number, checks?: Check[]): Receipt => ({
    provider: 'fuyao', action: 'daily:' + from + ':' + to, receivedAt, outcome, calls, ...(checks && { checks }),
  })
  // If the connection was lost, both reads may have occurred. Reserve the upper bound.
  const failure = (outcome: Outcome, calls = 2): IndexBatch => ({ receipt: receipt(outcome, calls), rows: [], days: [] })
  if (!output) return failure('unavailable')
  try {
    const { calls, outcome, days, groups } = JSON.parse(output)
    if (![0,1,2].includes(calls) || !outcomes.includes(outcome) || outcome === 'partial') return failure('invalid')
    if (outcome === 'empty') return Array.isArray(days) && !days.length && calls === 1
      ? failure('empty', 1) : failure('invalid')
    if (outcome !== 'ok') return failure(outcome, calls)
    if (calls !== 2 || !Array.isArray(days) || !days.length || days.length > 7 || !Array.isArray(groups) ||
        groups.length > 2 || days.some((t, i) => !Number.isSafeInteger(t) || t < midnight(from) || t > midnight(to)
          || (t - midnight(from)) % day || (i && days[i - 1] >= t))) return failure('invalid')

    const dates: string[] = days.map(t => shanghai.format(t))
    const prices = new Map<string, Map<number, number>>()
    for (const group of groups) {
      if (typeof group.thscode !== 'string' || !Object.hasOwn(equitySymbols, group.thscode)
        || prices.has(group.thscode) || !Array.isArray(group.item)) return failure('invalid')
      const bars = new Map<number, number>()
      let previous = 0
      for (const { date_ms: time, close_price: close } of group.item) {
        if (!days.includes(time) || time <= previous || !Number.isFinite(close) || close <= 0) return failure('invalid')
        bars.set(time, close)
        previous = time
      }
      prices.set(group.thscode, bars)
    }
    const checks: Check[] = Object.entries(equitySymbols).map(([symbol, metric]) => {
      const times = [...(prices.get(symbol)?.keys() ?? [])]
      return { symbol, metric, kind: 'daily', count: times.length,
        ...(times.length && { first: shanghai.format(times[0]), last: shanghai.format(times.at(-1)!) }),
        note: !prices.has(symbol) ? 'missing_symbol' : times.length === days.length ? 'calendar_matched' : 'missing_sessions' }
    })
    // An incomplete calendar join is diagnostic only. Never publish the other index as a complete panel.
    if (checks.some(c => c.count !== dates.length)) {
      return { receipt: receipt('partial', calls, checks), days: dates, rows: [] }
    }
    const rows: Release[] = dates.map((period, i) => ({
      family: 'CN-INDICES', period, vintage: 'daily', sourceId: 'fuyao',
      url: indexUrl, locator: indexLocator,
      zone: 'Asia/Shanghai', plannedAt: null, releasedAt: null, firstSeenAt: receivedAt, knownAt: receivedAt,
      timeBasis: 'retrieval', observations: checks.map(c => ({
        indicatorId: c.metric, value: prices.get(c.symbol)!.get(days[i])!, period, previous: null, before: null,
      })),
    }))
    return { receipt: receipt('ok', calls, checks), days: dates, rows }
  } catch {
    return failure('invalid')
  }
}
