import type { DatabaseSync } from 'node:sqlite'
import snapshot from '../../docs/phase-1/pmi-2026-12-observation.json' with { type: 'json' }
import { comparePmi, pmiExpectation } from '../../scripts/phase-1/pmi-expectation.mjs'
import { dataset } from '../db.ts'
import { claim, complete, enqueue, fail } from '../jobs.ts'
import { forecastsAt, instant, isOriginal, latestEdition } from '../data/store.ts'
import { blsCalendar } from './blsCalendar.ts'
import { calculate } from './derived.ts'
import { evidenceAt, syncNotices } from './evidence.ts'
import { pmiPlannedAt } from './nbs.ts'
import { previewAt } from './previews.ts'
import { runSlot, runTasks } from './schedule.ts'

const tracked = {
  'CN-PMI': { feed: 'pmi', ids: ['cn.pmi.manufacturing'] },
  'US-NFP': { feed: 'nfp', ids: ['us.payrolls.change'] },
  'US-CPI': { feed: 'cpi', ids: ['us.cpi.mom', 'us.cpi.yoy', 'us.core_cpi.mom', 'us.core_cpi.yoy'] },
} as const

function planFor(family: string, period: string) {
  if (!Object.hasOwn(tracked, family)) return
  const target = tracked[family as keyof typeof tracked]
  const bls = blsCalendar.find(p => p.family === family && p.period === period)
  return { ...target, plannedAt: family === 'CN-PMI' ? pmiPlannedAt(period) : bls?.plannedAt,
    timeSource: family === 'CN-PMI' ? 'https://www.stats.gov.cn/xw/tjxw/tzgg/202512/t20251224_1962137.html' : bls?.timeSource }
}

// Details for the release month itself. Never treat a later NFP bulletin
// revising that month as the first publication, or a vendor as a survey.
export function windowStatus(db: DatabaseSync, family: string, period: string, asOf: string) {
  const plan = planFor(family, period)
  if (!plan?.plannedAt) return
  const { plannedAt, timeSource } = plan
  const forecasts = forecastsAt(db, family, period, instant(asOf))
  const current = latestEdition(db, family, period, asOf)
  const original = current && isOriginal(current.vintage) && current.sourceId === (family === 'CN-PMI' ? 'nbs' : 'bls')
    ? current : null
  const first = original && db.prepare(`SELECT min(first_seen_at) AS seen FROM releases
    WHERE family=? AND period=? AND source_id=? AND known_at<=? AND
    (vintage='initial' OR vintage='release' OR vintage GLOB 'initial.add[0-9]*' OR vintage GLOB 'release.add[0-9]*')`)
    .get(family, period, original.sourceId, asOf)
  const firstSeenAt = first?.seen ? String(first.seen) : null
  const indicators = plan.ids.map(indicatorId => {
    const rows = forecasts.filter(f => f.indicatorId === indicatorId)
    const surveys = new Set(rows.filter(f => f.kind === 'survey' && f.surveyCutoff).map(r => r.sourceId + '/' + r.series))
    const consensus = surveys.size === 0 ? 'no_verified_consensus' : surveys.size > 1 ? 'multiple_surveys' : 'available'
    const surprise = original && consensus === 'available' ? calculate(db, 'surprise.' + indicatorId, period, asOf) : null
    return { indicatorId, consensus, surprise, vendorSources: [...new Set(rows.filter(r => r.kind === 'vendor').map(r => r.sourceId))] }
  })
  const jec = family === 'CN-PMI' ? undefined : db.prepare(`SELECT max(observed_at) AS seen FROM release_evidence
    WHERE kind='cross_check' AND family=? AND period=? AND observed_at<=?`).get(family, period, asOf)
  return {
    jec: jec ? { status: jec.seen ? 'reference_only' : 'not_observed', observedAt: jec.seen } : undefined,
    plannedAt, timeSource, state: original ? 'original' : asOf < plannedAt ? 'not_due' : 'no_original',
    releasedAt: original?.releasedAt ?? null, firstSeenAt, source: original?.url ?? null,
    discoveryLagMs: firstSeenAt && original?.releasedAt ? Date.parse(firstSeenAt) - Date.parse(original.releasedAt) : null,
    indicators,
  }
}

function result(db: DatabaseSync, family: string, period: string) {
  const asOf = new Date().toISOString()
  const verification = windowStatus(db, family, period, asOf)!
  const evidence = evidenceAt(db, family, period, asOf)
  const { comparisons } = previewAt(db, family, period, asOf)
  const edition = latestEdition(db, family, period, asOf)
  const actual = verification.state === 'original' && edition ? db.prepare(
    'SELECT indicator_id AS indicatorId, value, previous FROM observations WHERE release_id=? AND period=?'
  ).all(edition.id, period) : []
  // The private one-shot command may print the original PMI comparison.
  // Never include the panel or raw vendor readings in the reading API.
  const manufacturing = actual.find(o => o.indicatorId === 'cn.pmi.manufacturing')
  const timing = { now: Date.now(), publishedAt: verification.releasedAt }
  const frozen = manufacturing && period === snapshot.period && verification.releasedAt
    && pmiExpectation(snapshot, timing)
  return { family, period, asOf, verification, actual, evidence, comparisons,
    pmi: frozen ? comparePmi(frozen, Number(manufacturing.value)) : undefined }
}

// One attempt per planned release, even across process restarts. No model or
// vendor calls. A missed window cannot be reported as a timely observation.
export async function verifyWindow(db: DatabaseSync, family: string, period: string, request: typeof fetch = fetch,
  options: { noticesOnly?: boolean } = {}) {
  if (dataset(db) !== 'live') throw Error('live_database_required')
  const plan = planFor(family, period)
  if (!plan?.plannedAt) throw Error('time_unconfirmed')
  const delay = Date.now() - Date.parse(plan.plannedAt)
  if (delay < 0 || delay >= 30 * 60_000) {
    return { status: delay < 0 ? 'not_due' : 'missed_window', ...result(db, family, period) }
  }
  const key = 'verify:' + family + ':' + period + ':' + plan.plannedAt
  enqueue(db, { key, kind: 'verify', maxAttempts: 1 })
  const lease = claim(db, key, { worker: 'release-window', leaseMs: 120_000 })
  if (!lease) return { status: 'already_attempted', ...result(db, family, period) }
  try {
    let status: string
    const existing = windowStatus(db, family, period, new Date().toISOString())
    if (existing?.state === 'original') {
      status = 'already_collected'
    } else if (plan.feed !== 'pmi' && (options.noticesOnly || process.env.BLS_ARCHIVE_ACCESS !== 'restored')) {
      const notices = await syncNotices(db, request, [family, period, plan.plannedAt.slice(0, 10)])
      status = notices.length ? 'notice_only' : 'notice_not_found'
    } else {
      const [outcome] = await runTasks(db, [{ feed: plan.feed, target: period }], runSlot(new Date(), 'scheduled'), request)
      status = outcome.issues[0]?.code ?? outcome.status
    }
    const summary = result(db, family, period)
    complete(db, lease)
    return { status, ...summary }
  } catch (e) {
    const code = e instanceof Error && /^(http_\d{3}|check_manually|read_failed)$/.test(e.message)
      ? e.message : 'verification_failed'
    fail(db, lease, { code, retryable: false })
    return { status: code, ...result(db, family, period) }
  }
}
