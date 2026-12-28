import type { DatabaseSync } from 'node:sqlite'
import { dataset } from '../db.ts'
import type { Release } from '../data/types.ts'
import { backfill, blockedProviders, runSlot, runTasks, shift, type Task } from './schedule.ts'
import { feedFamilies, providerOf, quarterly } from './feeds.ts'
import { fetchEcbRange } from './ecb.ts'
import { fetchEuBondRange } from './euBonds.ts'
import { fetchTreasuryRange } from './treasury.ts'
import { fedDates, fetchFedHistory } from './fed.ts'
import { claimsDates, createClaimsHistoryReader } from './claims.ts'
import { latestEdition } from '../data/store.ts'
import { missingEditions } from './historyEditions.ts'
import { sessions } from './historySessions.ts'
import { fetchEurostatRange, type EuroFeed } from './eurostat.ts'
import { reviewedHicp } from './euroHistory.ts'
import { fetchTransition, reviewedRrr } from './policyCn.ts'
import { fetchGdpNowHistory } from './gdpNow.ts'

const archives: Partial<Record<Task['feed'], (from:string,to:string,request:typeof fetch)=>Promise<Release[]>>> = {
  treasury: fetchTreasuryRange, ecb: fetchEcbRange, 'eu-bonds': fetchEuBondRange, fed: fetchFedHistory,
  gdpnow: fetchGdpNowHistory,
}

// Last local sessions and weekly bulletins can become due after the
// nominal end of a month. An early successful run is not a final checkpoint.
function due(db:DatabaseSync, feed:Task['feed'], target:string, at:string) {
  if (quarterly(feed)) return 0
  if (feed==='fed') return fedDates(target,undefined,at).length
  if (feed==='claims') return claimsDates(target,at).length
  return sessions(db,feedFamilies[feed][0],target,at)?.expected.length ?? 0
}

// Check both the stored editions and the independently verified calendars.
function checkedPartition(db: DatabaseSync, feed: Task['feed'], target: string, at: string) {
  const family = feedFamilies[feed][0]
  if (feed === 'hicp' || feed === 'eu-prices') {
    return /^current\.ea(?:\.v\d+)?$/.test(latestEdition(db,family,target,at)?.vintage ?? '')
  }
  if (missingEditions(db,feed,target,at).length) return false
  if (feed !== 'eu-bonds' && feed !== 'it-bonds') return true
  const calendar = sessions(db,family,target,at)!
  const days = new Set(db.prepare(`SELECT DISTINCT period FROM releases WHERE family=?
    AND period BETWEEN ? AND ? AND known_at<=?`).all(family,target+'-01',target+'-31',at).map(row=>row.period))
  return calendar.expected.every(d=>days.has(d)) && !calendar.closed.some(d=>days.has(d))
}

// Select only feeds accepted by the ordinary public reader. The 12-period
// guard on "backfill" remains intact. A history run groups by calendar year.
export function historyPlan(db: DatabaseSync, feed: string, from: string, to: string, refresh = false,
  now = new Date()) {
  if (dataset(db) !== 'live') throw Error('live_database_required')
  if (!from || !to) throw Error('invalid_range')
  const [first] = backfill(feed,from)
  backfill(feed,to)
  const day = runSlot(now,'manual').slice(0,10)
  const current = quarterly(feed) ? day.slice(0,4) + '-Q' + Math.ceil(+day.slice(5,7)/3) : day.slice(0,7)
  if (from > to || to > current) throw Error('invalid_range')
  const paused = blockedProviders(db,day).has(providerOf(feed))
  // A single successful ad hoc sample (e.g. a few days out of a month)
  // is not evidence that the whole history partition was inspected.
  const latest = db.prepare(`SELECT status,completed_at FROM collection_runs
    WHERE feed=? AND target=? AND job_key LIKE '%:history'
    ORDER BY completed_at DESC,attempt DESC LIMIT 1`)
  const tasks: Task[] = []
  const completed: string[] = []
  for (let target = from; target <= to; target = shift(target,1)) {
    if (completed.length + tasks.length >= (quarterly(feed) ? 20 : 60)) throw Error('split_history_into_5_years')
    const prior = latest.get(feed,target)
    const seen = String(prior?.completed_at ?? '')
    const received = quarterly(feed) ? seen.slice(0,4) + '-Q' + Math.ceil(+seen.slice(5,7)/3) : seen.slice(0,7)
    if (!refresh && prior?.status === 'ok' && target < received && seen <= now.toISOString() &&
      due(db,first.feed,target,seen)===due(db,first.feed,target,now.toISOString()) &&
      checkedPartition(db,first.feed,target,now.toISOString())) completed.push(target)
    else tasks.push({feed:first.feed,target})
  }
  return { feed, from, to, refresh, paused, completed, tasks }
}

type Plan = ReturnType<typeof historyPlan>
const modelArchive = (period:string) => period >= '2024-Q1' && period <= '2026-Q3'

// Lazily fetch only after the first target's lease has been claimed.
// Reuse each checked response through this invocation, never across runs.
// A failed download is reported once, and cannot trigger a request per month.
function historyReader({tasks}: Plan) {
  const files = new Map<string, Promise<Map<string,Release[]>>>()
  const readClaims = createClaimsHistoryReader()
  return async (task: Task, request: typeof fetch, fallback: () => Promise<Release[]>) => {
    const {feed,target} = task
    if (feed==='claims') return readClaims(target,request)
    if (feed==='rrr') {
      const checked = reviewedRrr(target,new Date().toISOString())
      if (checked.length) return checked
    }
    if ((feed==='repo-7d' && target==='2026-10') || (feed==='overnight' && target==='2026-11')) {
      return fetchTransition(feed,target,request)
    }
    if (feed==='gdpnow' && !modelArchive(target)) return fallback()
    const archive = providerOf(feed) === 'eurostat'
      ? (start:string,end:string,read:typeof fetch) => fetchEurostatRange(feed as EuroFeed,start,end,read)
      : archives[feed]
    if (!archive) return fallback()
    const year = feed === 'fed' || feed === 'gdpnow' ? '' : target.slice(0,4)
    let file = files.get(year)
    if (!file) {
      const group = tasks.filter(t=>t.target.startsWith(year) && (feed!=='gdpnow' || modelArchive(t.target)))
      file = archive(group[0].target,group.at(-1)!.target,request)
        .then(rows=>Map.groupBy(rows,r=>r.period.slice(0,7)))
      files.set(year,file)
    }
    const rows = (await file).get(target) ?? []
    if (feed === 'hicp' || feed === 'eu-prices') {
      return [...reviewedHicp(feed,target,new Date().toISOString()), ...rows]
    }
    return rows
  }
}

export async function fillHistory(db: DatabaseSync, feed: string, from: string, to: string,
  refresh = false, request: typeof fetch = fetch) {
  const now = new Date()
  const plan = historyPlan(db,feed,from,to,refresh,now)
  const slot = runSlot(now,'manual') + ':history'
  const runs = await runTasks(db,plan.tasks,slot,request,historyReader(plan))
  return { ...plan, runs }
}
