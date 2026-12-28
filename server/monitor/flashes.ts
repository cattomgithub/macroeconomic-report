import type { DatabaseSync } from 'node:sqlite'
import { instant } from '../data/store.ts'
import { dataset, transaction } from '../db.ts'
import { readReport } from '../reports.ts'
import { listEditions, queueEvent } from './editions.ts'
import { evaluateRelease, type FlashFact } from './signals.ts'
import { defaultRules, validateRules } from './signalsRules.ts'

export function rulesAt(db: DatabaseSync, asOf: string) {
  const row = db.prepare('SELECT effective_at AS effectiveAt,rules FROM monitor_rules WHERE effective_at<=? ORDER BY effective_at DESC LIMIT 1')
    .get(instant(asOf))
  const overrides = row ? validateRules(JSON.parse(String(row.rules))) : {}
  return { calibration: 'trial', effectiveAt: row?.effectiveAt ?? null, defaults: defaultRules, overrides }
}

export function setRules(db: DatabaseSync, input: unknown) {
  const rules = validateRules(input)
  return transaction(db, () => {
    const now = new Date().toISOString()
    db.prepare('INSERT INTO monitor_rules VALUES(?,?)').run(now, JSON.stringify(rules))
    return rulesAt(db, now)
  })
}

type Flash = {
  family: string, period: string, level: 'S' | 'A', releasedAt: string | null, firstSeenAt: string | null,
  verifiedAt: string, releaseId?: number, incidentId?: number, content: object
}

// Called inside the same transaction as the verification. New information
// advances the version on one event, even when the initial draft is in review.
export function postFlash(db: DatabaseSync, input: Flash) {
  const { family, period, level, releasedAt, firstSeenAt, verifiedAt, releaseId, incidentId, content } = input
  if (!db.isTransaction) throw Error('flash_transaction_required')
  const previous = db.prepare('SELECT version,published_at FROM event_flashes WHERE family=? AND period=? ORDER BY version DESC LIMIT 1')
    .get(family, period)
  if (previous && String(previous.published_at) > verifiedAt) throw Error('clock_regressed')
  const version = Number(previous?.version ?? 0) + 1
  const jobKey = queueEvent(db, { family, period, level, cutoff: verifiedAt, now: verifiedAt, version })
  const publishedAt = dataset(db) === 'live' ? new Date().toISOString() : verifiedAt
  db.prepare(`INSERT INTO event_flashes(family,period,version,release_id,incident_id,level,released_at,
    first_seen_at,verified_at,published_at,job_key,content) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(family, period, version, releaseId ?? null, incidentId ?? null, level, releasedAt,
      firstSeenAt, instant(verifiedAt), publishedAt, jobKey, JSON.stringify(content))
}

const signature = (facts: FlashFact[]) => JSON.stringify(facts.map(f =>
  [f.indicatorId, f.period, f.scope, f.basis, f.unit, f.value, f.previous]).sort())

function processInput(db: DatabaseSync, id: number, knownAt: string, now: string, live: boolean, start: string) {
  const event = db.prepare('SELECT coalesce(released_at,first_seen_at,known_at) AS at FROM releases WHERE id=?').get(id)!
  const rules = rulesAt(db, String(event.at))
  const info = evaluateRelease(db, id, knownAt, rules.overrides)
  const checkedAt = live ? new Date().toISOString() : now
  const save = (outcome: 'rejected' | 'recorded' | 'flash', reason: string) => {
    db.prepare('INSERT INTO monitor_decisions(release_id,checked_at,level,outcome,reason,signals) VALUES (?,?,?,?,?,?)')
      .run(id, checkedAt, info.verified ? info.level : null, outcome, reason, JSON.stringify(info.verified ? info.signals : []))
    return outcome
  }
  if (!info.verified) return save('rejected', info.reason)
  const { family, period, level, releasedAt, firstSeenAt, facts } = info
  if (level === 'B') return save('recorded', 'routine')
  const last = db.prepare('SELECT content FROM event_flashes WHERE family=? AND period=? ORDER BY version DESC LIMIT 1')
    .get(family, period)
  // A scheduled monthly file can include several old bulletins at startup.
  // Preserve these for reports without presenting them as breaking news.
  if (!last && releasedAt && releasedAt < start) return save('recorded', 'prior_release')
  const prior: FlashFact[] | undefined = last && JSON.parse(String(last.content)).facts
  if (prior && signature(prior) === signature(facts)) return save('recorded', 'unchanged')
  // A correction to the same announcement requires review of the existing
  // commentary. A new regular estimate still needs its own A-level trigger.
  const correction = prior && /^(correction|revision)$|\.(v|add)\d+$/.test(info.vintage)
  if (!info.research && !correction) return save('recorded', 'below_threshold')
  save('flash', correction ? 'update' : 'triggered')
  postFlash(db, { family, period, level, releasedAt, firstSeenAt, verifiedAt: checkedAt, releaseId: id,
    content: { ...info, type: 'release', calibration: rules.calibration, rulesEffectiveAt: rules.effectiveAt } })
  return 'flash'
}

// The live inbox contains only inserts committed alongside a scheduled run.
// Replay reads only its own isolated fixture database. Neither path uses a
// timestamp watermark that could lose a late insert with the same known_at.
export function processInputs(db: DatabaseSync, now: string, start: string) {
  const live = dataset(db) === 'live'
  const rows = db.prepare(`SELECT r.id,r.known_at FROM ${live ?
    'monitor_inputs i JOIN releases r ON r.id=i.release_id' : 'releases r'}
    LEFT JOIN monitor_decisions d ON d.release_id=r.id
    WHERE d.release_id IS NULL AND r.known_at<=? ORDER BY r.known_at,r.id LIMIT 50`).all(instant(now))
  const totals = { rejected: 0, recorded: 0, flash: 0 }
  for (const row of rows) {
    totals[processInput(db, Number(row.id), String(row.known_at), now, live, start)]++
  }
  return totals
}

export function eventLink(family: string, period: string) {
  return '/api/events/' + encodeURIComponent(family) + '/' + encodeURIComponent(period)
}

const projection = `SELECT family,period,version,level,released_at AS releasedAt,first_seen_at AS firstSeenAt,
  verified_at AS verifiedAt,published_at AS publishedAt,job_key AS jobKey,content FROM event_flashes`
type Row = {
  family: string, period: string, version: number, level: 'S' | 'A', releasedAt: string | null, firstSeenAt: string | null,
  verifiedAt: string, publishedAt: string, jobKey: string, content: string
}
function describe({ content, ...row }: Row) {
  const discoveryLagMs = row.releasedAt && row.firstSeenAt ? Date.parse(row.firstSeenAt) - Date.parse(row.releasedAt) : null
  return { ...row, discoveryLagMs, href: eventLink(row.family, row.period), content: JSON.parse(content) }
}

export function listFlashes(db: DatabaseSync, asOf: string) {
  const rows = db.prepare(projection + ` f WHERE published_at<=:at AND NOT EXISTS (SELECT 1 FROM event_flashes later
    WHERE later.family=f.family AND later.period=f.period AND later.version>f.version AND later.published_at<=:at)
    ORDER BY published_at DESC,family,period LIMIT 100`).all({ at: instant(asOf) }) as Row[]
  return rows.map(describe)
}

export function eventProgress(db: DatabaseSync, family: string, period: string, asOf: string) {
  const timeline = (db.prepare(projection + ' WHERE family=? AND period=? AND published_at<=? ORDER BY version')
    .all(family, period, instant(asOf)) as Row[]).map(describe)
  const flash = timeline.at(-1) ?? null
  const checks = db.prepare(`SELECT r.id AS releaseId,r.vintage,m.level,m.checked_at AS checkedAt,m.outcome,m.reason
    FROM releases r JOIN monitor_decisions m ON m.release_id=r.id WHERE r.family=? AND r.period=? AND m.checked_at<=?
    ORDER BY m.checked_at,r.id`).all(family, period, asOf)
  const sources = db.prepare(`SELECT kind,url,observed_at AS observedAt FROM incident_evidence
    WHERE family=? AND period=? AND observed_at<=? ORDER BY observed_at,id`).all(family, period, asOf)
  const report = flash && db.prepare('SELECT report_id FROM research_queue WHERE job_key=?').get(flash.jobKey)
  const research = report && listEditions(db, asOf, String(report.report_id)).find(r => r.jobKey === flash!.jobKey)
  const newerConflict = checks.some(c => c.reason === 'source_conflict' && (!flash || String(c.checkedAt) >= flash.verifiedAt))
  const analysis = !newerConflict && research && (research.publishedVersion || research.state === 'with_reservations')
    ? readReport(db, research.report.id, research.publishedVersion ?? undefined, asOf) : null
  return { flash, timeline, checks, sources, research: research ?? null, analysis,
    status: newerConflict ? 'source_conflict' : research?.state ?? (checks.some(r => r.level) ? 'recorded' : 'awaiting_original') }
}
