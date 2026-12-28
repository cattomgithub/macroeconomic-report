import type { DatabaseSync } from 'node:sqlite'
import type { Release } from '../data/types.ts'
import { setTimeout as delay } from 'node:timers/promises'
import { Cron } from 'croner'
import { dataset } from '../db.ts'
import { instant, validPeriod } from '../data/store.ts'
import { fetchUsBudget } from './usBudget.ts'
import { fetchItalyBonds } from './euBondsItaly.ts'
import { fetchEuBonds } from './euBonds.ts'
import { fetchFedRates, fetchEcbRates, fetchBojRates } from './policyRates.ts'
import { fetchAfreYtd } from './afreYtd.ts'
import { fetchJpGdp } from './jpGdp.ts'
import { fetchEcb } from './ecb.ts'
import { fetchEuWages } from './euWages.ts'
import { fetchEurostat, type EuroFeed } from './eurostat.ts'
import { fetchJgb } from './jgb.ts'
import { fetchTreasury } from './treasury.ts'
import { fetchFed, shiftedFedMonths } from './fed.ts'
import { fetchRrp } from './rrp.ts'
import { fetchPce, fetchUsGdp, fetchUsTrade } from './bea.ts'
import { fetchClaims } from './claims.ts'
import { fetchPmi, fetchChinaCpi, fetchChinaPpi, fetchChinaActivity, fetchChinaInfra, fetchChinaGdp, pmiPlannedAt } from './nbs.ts'
import { fetchGdpNow } from './gdpNow.ts'
import { fetchSpending } from './jpHousehold.ts'
import { fetchRetail } from './retail.ts'
import { fetchPbc, fetchPbcLoans } from './pbc.ts'
import { fetchHousing } from './housing.ts'
import { fetchLpr, fetchRepo7d, fetchOvernight, fetchRrr } from './policyCn.ts'
import { fetchJapanCpi, fetchTokyoCpi, fetchWages } from './japan.ts'
import { fetchChinaTrade, fetchJapanTrade } from './trade.ts'
import { blsCalendar } from './blsCalendar.ts'
import { original } from './evidence.ts'
import { providerOf, quarterly, type Feed } from './feeds.ts'
import { collectBatch } from './pipeline.ts'

const euro = (feed: EuroFeed) => (target: string, request: typeof fetch) => fetchEurostat(target, request, feed)
const readers = {
  'fed-rates': fetchFedRates, 'ecb-rates': fetchEcbRates, 'boj-rates': fetchBojRates,
  'us-budget': fetchUsBudget, 'eu-bonds': fetchEuBonds, 'it-bonds': fetchItalyBonds, 'cn-afre-ytd': fetchAfreYtd, 'jp-gdp': fetchJpGdp,
  treasury: fetchTreasury, ecb: fetchEcb, jgb: fetchJgb, fed: fetchFed, rrp: fetchRrp,
  hicp: euro('hicp'), gdp: euro('gdp'), 'eu-prices': euro('eu-prices'), 'eu-confidence': euro('eu-confidence'),
  'eu-retail': euro('eu-retail'), 'eu-unemployment': euro('eu-unemployment'), 'de-output': euro('de-output'),
  'eu-trade': euro('eu-trade'), pce: fetchPce, 'us-gdp': fetchUsGdp, 'us-trade': fetchUsTrade, claims: fetchClaims,
  'us-retail': fetchRetail, gdpnow: fetchGdpNow, 'jp-spending': fetchSpending, 'ea-wages': fetchEuWages,
  pmi: fetchPmi, 'cn-cpi': fetchChinaCpi, 'cn-ppi': fetchChinaPpi, 'cn-activity': fetchChinaActivity,
  'cn-infra': fetchChinaInfra, 'cn-gdp': fetchChinaGdp, pbc: fetchPbc, 'cn-loans': fetchPbcLoans,
  'cn-housing': fetchHousing, lpr: fetchLpr, 'repo-7d': fetchRepo7d, overnight: fetchOvernight, rrr: fetchRrr,
  'cn-trade': fetchChinaTrade, 'jp-cpi': fetchJapanCpi, 'jp-tokyo': fetchTokyoCpi, 'jp-wages': fetchWages,
  'jp-trade': fetchJapanTrade,
  cpi: (target: string, request: typeof fetch) => original('cpi', target, request),
  nfp: (target: string, request: typeof fetch) => original('nfp', target, request),
} satisfies Record<Exclude<Feed, 'china'>, unknown>
export type PublicFeed = keyof typeof readers
export type Task = { feed: PublicFeed, target: string, requiredDay?: string }
const timezone = 'Asia/Shanghai'
const localDay = new Intl.DateTimeFormat('en-CA', { timeZone: timezone })
const localTime = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit' })
const monthlyEuro = ['hicp', 'eu-prices', 'eu-unemployment', 'eu-retail', 'eu-confidence', 'eu-trade', 'de-output'] as const

export function shift(period: string, steps: number) {
  const quarter = period.includes('Q')
  const scale = quarter ? 4 : 12
  const index = Number(period.slice(0, 4)) * scale + Number(period.slice(quarter ? 6 : 5)) - 1 + steps
  return Math.floor(index / scale) + '-' + (quarter ? 'Q' + (index % scale + 1) : String(index % scale + 1).padStart(2, '0'))
}

export function backfill(feed: string, from: string, to = from): Task[] {
  if (!Object.hasOwn(readers, feed) || providerOf(feed) === 'bls' || [from, to].some(p =>
    !validPeriod(p) || p.length !== 7 || p.includes('Q') !== quarterly(feed)) || to < from ||
    ((providerOf(feed) === 'eurostat' || feed === 'ea-wages') && from < '2026')) throw new Error('invalid_range')
  const tasks: Task[] = []
  for (let p = from; ; p = shift(p, 1)) {
    if (tasks.length >= 12) throw new Error('split_range_into_12_periods')
    tasks.push({ feed: feed as PublicFeed, target: p })
    if (p === to) return tasks
  }
}

export function dailyPlan(now: Date) {
  const today = localDay.format(now)
  const month = today.slice(0, 7)
  const previous = shift(month, -1)
  const day = Number(today.slice(-2))
  const quarter = month.slice(0, 4) + '-Q' + Math.ceil(Number(month.slice(5)) / 3)
  const tasks: Task[] = []
  const add = (feed: PublicFeed, target: string) => { tasks.push({ feed, target }) }
  for (const feed of ['treasury', 'ecb', 'jgb', 'rrp', 'eu-bonds'] as const) {
    if (day <= 5) add(feed, previous)
    if (day > 1) add(feed, month)
  }
  // Decision dates are local to the central bank. Early Beijing mornings
  // can still be the previous month in New York.
  for (const feed of ['fed-rates', 'ecb-rates', 'boj-rates'] as const) {
    if (day <= 2) add(feed, previous)
    if (day > 1 || feed !== 'fed-rates') add(feed, month)
  }
  if ([15, 20, 25].includes(day)) add('it-bonds', previous)
  const monthInQuarter = (+month.slice(5) - 1) % 3
  if (monthInQuarter === 0 && day >= 8 && day <= 23) add('cn-afre-ytd', shift(quarter, -1))
  if ((monthInQuarter === 1 && day >= 10) || (monthInQuarter === 2 && day <= 20)) add('jp-gdp', shift(quarter, -1))
  if (new Date(today).getUTCDay() === 5) {
    if (day <= 7) { add('fed', previous); add('claims', previous) }
    if (day >= 3) add('fed', month)
    if (day >= 7) add('claims', month)
  } else for (const period of shiftedFedMonths(now)) add('fed', period)
  for (const offset of [-1, -2]) {
    for (const feed of monthlyEuro) {
      if (shift(month, offset) >= '2026') add(feed, shift(month, offset))
    }
    if (shift(quarter, offset) >= '2026') {
      add('gdp', shift(quarter, offset))
      add('ea-wages', shift(quarter, offset))
    }
  }

  // Discovery windows only. A date or calendar entry is not proof of a release.
  const lastDay = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).getUTCDate()
  for (const p of [month, previous]) {
    const scheduled = pmiPlannedAt(p)
    const inWindow = p === month ? day >= lastDay - 3 : day <= 5
    if (inWindow && (!scheduled || scheduled <= now.toISOString())) add('pmi', p)
  }
  if (day >= 6 && day <= 17) { add('cn-cpi', previous); add('cn-ppi', previous) }
  if (day >= 8 && day <= 23) { add('pbc', previous); add('cn-loans', previous) }
  if (day >= 6 && day <= 24) add('cn-trade', previous)
  if (day >= 14 && day <= 25 && previous.slice(5) >= '03') add('cn-activity', previous)
  if (day >= 14 && day <= 25) add('cn-housing', previous)
  if (day >= 20 && day <= 26) add('lpr', month)
  if (today >= '2026-11-02') tasks.push(overnightCheck(now))
  add('rrr', month)
  if (+month.slice(5) % 3 === 1 && day >= 14 && day <= 28) add('cn-gdp', shift(quarter, -1))
  if (day >= 20) add('jp-tokyo', month)
  if (day < 10 || day >= 20) add('jp-tokyo', previous)
  if (day >= 10 && day <= 22) add('us-budget', previous)
  if (day >= 13) add('us-retail', previous)
  add('gdpnow', quarter)
  if (+month.slice(5) % 3 === 1) add('gdpnow', shift(quarter, -1))
  add('jp-spending', shift(month, -2))
  if (day >= 15) { add('jp-cpi', previous); add('jp-trade', previous) }
  if (day <= 12) add('jp-trade', shift(month, -2))
  for (const feed of ['jp-wages', 'pce', 'us-trade'] as const) {
    add(feed, shift(month, -2))
    if (day >= 20) add(feed, previous)
  }
  add('us-gdp', shift(quarter, -1))
  if (day <= 7) add('us-gdp', shift(quarter, -2))
  for (const plan of blsCalendar) {
    if (plan.plannedAt && plan.plannedAt <= now.toISOString()
      && now.getTime() - Date.parse(plan.plannedAt) < 48 * 3600_000) {
      add(plan.family === 'US-NFP' ? 'nfp' : 'cpi', plan.period)
    }
  }
  return tasks
}

// Past the normal 48-hour window, recover only a dated, independently
// observed BLS notice. Never request a URL obtained from the notice itself.
// Limit automatic catch-up to one missing release per day after restoration.
export function missedBls(db: DatabaseSync, now: Date): Task[] {
  const cutoff = instant(now.toISOString())
  const notices = db.prepare(`SELECT family, period, json_extract(details, '$.noticeDateET') AS date
    FROM release_evidence e WHERE kind='notice' AND observed_at<=? AND NOT EXISTS (
      SELECT 1 FROM releases r WHERE r.family=e.family AND r.period=e.period AND r.source_id='bls'
      AND r.known_at<=? AND (r.vintage='initial' OR r.vintage='release'))
    ORDER BY period DESC, observed_at DESC`).all(cutoff, cutoff)
  const missing = new Map<string, Task>()
  for (const { family, period, date } of notices) {
    const plan = blsCalendar.find(p => p.family === family && p.period === period && p.date === date)
    if (!plan?.plannedAt || now.getTime() - Date.parse(plan.plannedAt) < 48 * 3600_000) continue
    const feed = plan.family === 'US-CPI' ? 'cpi' : 'nfp'
    missing.set(feed + plan.period, { feed, target: plan.period })
  }
  return [...missing.values()]
}

export function overnightCheck(now = new Date()): Task {
  const day = localDay.format(now)
  return { feed: 'overnight', target: day.slice(0, 7), requiredDay: day }
}

// Keep manual probes separate from timed checks. An early empty table must not
// consume the actual release window. A provider pause still covers the entire day.
export function runSlot(now: Date, trigger: 'manual' | 'scheduled') {
  const [hour, minute] = localTime.format(now).split(':')
  return [localDay.format(now), trigger, hour + String(Math.floor(+minute / 15) * 15).padStart(2, '0')].join(':')
}

export function blockedProviders(db: DatabaseSync, slot: string) {
  const day = slot.split(':')[0]
  const blocked = db.prepare(`SELECT DISTINCT r.feed FROM collection_runs r JOIN quality_issues q USING(job_key, attempt)
    WHERE q.code IN ('http_403', 'http_429') AND (
      r.job_key = 'collect:' || r.feed || ':' || r.target || ':' || :day
      OR instr(r.job_key, 'collect:' || r.feed || ':' || r.target || ':' || :day || ':') = 1
      OR date(q.detected_at, '+8 hours') = :day)`).all({ day })
  const providers = new Set(blocked.map(row => providerOf(String(row.feed))))
  const now = new Date().toISOString()
  // The two Fed subscriptions share a host. A rejection on either applies
  // to both. Older read-only snapshots predate the subscription journal.
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='bulletin_runs'").get()
    && db.prepare(`SELECT 1 FROM bulletin_runs WHERE provider='fed-bulletins'
      AND error_code IN ('http_403','http_429') AND next_at>? AND started_at<=? LIMIT 1`)
      .get(now, now)) providers.add('fed')
  return providers
}

type RangeReader = (task: Task, request: typeof fetch, fallback: () => Promise<Release[]>) => Promise<Release[]>

export async function runTasks(db: DatabaseSync, tasks: Task[], slot: string, request: typeof fetch = fetch,
  rangeReader?: RangeReader, worker?: { pauseSlot: string, verify: () => void }) {
  if (dataset(db) !== 'live') throw new Error('live_database_required')
  const pauseSlot = worker?.pauseSlot ?? slot
  const outcomes = []
  const stopped = blockedProviders(db, pauseSlot)
  // Reuse shared files within one batch, never across runs.
  const shared = new Map<string, Response>()
  const cached: typeof fetch = async (url, options) => {
    const key = String(url)
    if (options?.method && options.method !== 'GET') return request(url, options)
    const prior = shared.get(key)
    if (prior) return prior.clone()
    const res = await request(url, options)
    if (res.ok) shared.set(key, res.clone())
    return res
  }
  for (const { feed, target, requiredDay } of tasks) {
    const provider = providerOf(feed)
    if (stopped.has(provider) || blockedProviders(db, pauseSlot).has(provider)) {
      outcomes.push({ feed, target, status: 'pending', inserted: 0, unchanged: 0,
        issues: [{ period: target, code: 'source_paused' }] })
      continue
    }
    const result = await collectBatch(db, feed, target, requiredDay ? slot + ':day' : slot, async () => {
      if (outcomes.length && request === fetch) await delay(1000)
      const sharedFile = ['jgb', 'stat-jp', 'gdpnow', 'pbc', 'banca-italia', 'nbs', 'jp-trade', 'jp-gdp',
        'jp-spending', 'fed', 'ecb', 'boj'].includes(provider)
      const read = () => readers[feed](target, sharedFile ? cached : request)
      const rows = await (rangeReader ? rangeReader({feed,target},request,read) : read())
      // A historical backfill may use the last observation in the month.
      // A current-day check must never report a previous operation as today's result.
      if (requiredDay && !rows.some(row => row.period === requiredDay)) throw new Error('no_current_operation')
      return rows
    }, worker?.verify)
    outcomes.push({ feed, target, ...result })
    if (result.status === 'failed' && result.issues.some(i => /^(http_|read_failed)/.test(i.code))) stopped.add(provider)
  }
  return outcomes
}

export const schedules = [
  { time: '10 3 * * *', feeds: ['fed-rates'] },
  { time: '30 13 * * *', feeds: ['boj-rates'] },
  { time: '30 22 * * *', feeds: ['ecb-rates'] },
  { time: '30 17 * * *', feeds: ['eu-bonds', 'it-bonds'] },
  { time: '35 5 * * *', feeds: ['treasury', 'ecb', 'rrp', 'gdpnow', 'us-budget'] },
  { time: '55 5 * * 5', feeds: ['fed', 'claims'] },
  { time: '55 5 * * 0-4,6', feeds: ['fed'] },
  { time: '0 9 * * *', feeds: ['jgb'] },
  { time: '35 9,11,16 * * *', feeds: ['pmi'] },
  { time: '40 9 * * *', feeds: ['lpr', 'overnight'] },
  { time: '20 10 * * *', feeds: ['cn-cpi', 'cn-ppi', 'cn-activity', 'cn-housing', 'cn-gdp', 'cn-trade'] },
  { time: '15 18 * * *', feeds: ['pbc', 'cn-loans', 'cn-afre-ytd', 'rrr'] },
  { time: '45 9 * * *', feeds: ['jp-gdp', 'jp-cpi', 'jp-tokyo', 'jp-trade', 'jp-wages', 'jp-spending'] },
  { time: '30 19 * * *', feeds: [...monthlyEuro, 'gdp', 'ea-wages'] },
  { time: '45 21 * * *', feeds: ['us-gdp', 'pce', 'us-trade', 'us-retail'] },
  { time: '40 20,21,23 * * *', feeds: ['nfp', 'cpi'] },
]

export function schedule(db: DatabaseSync, emit: (message: unknown) => void) {
  if (dataset(db) !== 'live') throw new Error('live_database_required')
  const active = new Set<Promise<void>>()
  const timers = schedules.map(({ time, feeds }) => new Cron(time, { timezone, protect: true }, async () => {
    const now = new Date()
    const tasks = dailyPlan(now).filter(t => feeds.includes(t.feed))
    if (feeds.includes('nfp') && localTime.format(now).startsWith('23:') &&
        process.env.BLS_ARCHIVE_ACCESS === 'restored' && !tasks.length) {
      tasks.push(...missedBls(db, now).slice(0, 1))
    }
    const pending = runTasks(db, tasks, runSlot(now, 'scheduled'))
      .then(emit).catch(() => emit({ error: 'scheduled_collection_failed' }))
    active.add(pending)
    try { await pending } finally { active.delete(pending) }
  }))
  return {
    next: timers.map(t => t.nextRun()?.toISOString()),
    async stop() {
      for (const timer of timers) timer.stop()
      await Promise.allSettled(active)
    },
  }
}

export const slotToday = () => localDay.format(new Date())
