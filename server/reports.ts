import type { DatabaseSync } from 'node:sqlite'
import { instant } from './data/store.ts'
import { dataset, needsMigration, transaction } from './db.ts'
import { complete, getJob, type Lease } from './jobs.ts'
import { saveFollowups } from './research/followups.ts'

export type Report = {
  id: string
  kind: 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'event'
  period: string
  eventFamily: string | null
}

export type Part = {
  kind: 'summary' | 'body' | 'chart' | 'allocation'
  content: string
  observations: number[]
}

export type Draft = {
  report: Report
  cutoff: string
  createdAt: string
  title: string
  author: string
  changes: string
  parts: Part[]
}

function finishWork(db: DatabaseSync, lease: Lease, kind: 'draft' | 'review', at: string) {
  const job = getJob(db, lease.key)
  if (job?.kind !== kind) throw new Error('wrong_job_kind')
  const timestamp = Date.parse(instant(at))
  const now = dataset(db) === 'replay' ? timestamp : Date.now()
  if (timestamp > now) throw new Error('future_output')
  if (job.state === 'running' && timestamp < job.updatedAt) throw new Error('backdated_output')
  complete(db, lease, now)
}

// These methods consume the worker lease with its output. Never hold a transaction during generation.
export function saveDraft(db: DatabaseSync, lease: Lease, draft: Draft) {
  const { id, kind, period, eventFamily } = draft.report
  const { parts } = draft
  if (!parts.some(p => p.kind === 'summary') || !parts.some(p => p.kind === 'body')) throw new Error('incomplete_draft')
  return transaction(db, () => {
    // A verified non-statistical announcement is itself a source. Tie it
    // to this exact job and cutoff instead of inventing a numeric observation.
    if (parts.some(p => !p.observations.length) && (kind !== 'event' || !db.prepare(
      `SELECT 1 FROM event_flashes WHERE job_key=? AND incident_id IS NOT NULL
       AND family=? AND period=? AND verified_at=?`).get(lease.key, eventFamily, period, draft.cutoff))) {
      throw Error('incomplete_draft')
    }
    finishWork(db, lease, 'draft', draft.createdAt)
    db.prepare(`INSERT INTO reports (id, kind, period, event_family) VALUES (?, ?, ?, ?)
                ON CONFLICT (id) DO NOTHING`).run(id, kind, period, eventFamily)
    if (!db.prepare(`SELECT 1 FROM reports WHERE id = ? AND kind = ? AND period = ? AND event_family IS ?`)
      .get(id, kind, period, eventFamily)) throw new Error('report_conflict')
    const result = db.prepare(`INSERT INTO drafts
      (report_id, job_key, cutoff, created_at, author, title, changes) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(id, lease.key, instant(draft.cutoff), draft.createdAt, draft.author, draft.title, draft.changes)
    const draftId = Number(result.lastInsertRowid)
    const addPart = db.prepare('INSERT INTO parts (draft_id, position, kind, content) VALUES (?, ?, ?, ?)')
    const cite = db.prepare('INSERT INTO citations (draft_id, position, observation_id) VALUES (?, ?, ?)')
    for (const [position, part] of parts.entries()) {
      addPart.run(draftId, position, part.kind, part.content)
      for (const observation of part.observations) cite.run(draftId, position, observation)
    }
    return draftId
  })
}

export function saveReview(db: DatabaseSync, lease: Lease, review: {
  draftId: number, reviewer: string, reviewedAt: string, verdict: 'approved' | 'revise' | 'blocked', findings: string
}) {
  transaction(db, () => {
    finishWork(db, lease, 'review', review.reviewedAt)
    db.prepare(`INSERT INTO reviews (draft_id, job_key, reviewer, reviewed_at, verdict, findings)
                VALUES (?, ?, ?, ?, ?, ?)`)
      .run(review.draftId, lease.key, review.reviewer, review.reviewedAt, review.verdict, review.findings)
  })
}

export function publish(db: DatabaseSync, draftId: number, replayAt?: string): number {
  return transaction(db, () => {
    const published = db.prepare('SELECT version FROM publications WHERE draft_id = ?').get(draftId)
    if (published) return Number(published.version)
    const live = dataset(db) === 'live'
    if (live && replayAt !== undefined) throw new Error('live_publication_uses_server_clock')
    const publishedAt = live ? new Date().toISOString() : instant(replayAt ?? '')
    const draft = db.prepare('SELECT report_id, cutoff, created_at FROM drafts WHERE id = ?').get(draftId)
    if (!draft) throw new Error('draft_not_found')
    const last = db.prepare(`SELECT p.*, d.created_at FROM published_reports p JOIN drafts d ON d.id = p.draftId
      WHERE p.id = ? ORDER BY p.version DESC LIMIT 1`)
      .get(draft.report_id)
    if (last && (draftId <= Number(last.draftId) || String(draft.cutoff) < String(last.cutoff)
      || String(draft.created_at) < String(last.created_at)
      || publishedAt < String(last.publishedAt))) throw new Error('stale_publication')
    const version = Number(last?.version ?? 0) + 1
    db.prepare('INSERT INTO publications (report_id, version, draft_id, published_at) VALUES (?, ?, ?, ?)')
      .run(draft.report_id, version, draftId, publishedAt)
    saveFollowups(db, draftId)
    return version
  })
}

export function reservedRows(db: DatabaseSync, asOf: string, id?: string) {
  if (needsMigration(db) && !db.prepare("SELECT 1 FROM sqlite_schema WHERE name='reserved_reports'").get()) return []
  return db.prepare(`SELECT rr.* FROM reserved_reports rr
    JOIN research_queue q ON q.job_key=rr.jobKey
    WHERE (:id IS NULL OR rr.id=:id) AND rr.availableAt<=:at
    AND NOT EXISTS (SELECT 1 FROM research_queue next JOIN jobs j ON j.key=next.job_key
      WHERE next.report_id=q.report_id AND next.revision>q.revision AND j.created_at<=:clock)
    AND NOT EXISTS (SELECT 1 FROM publications p WHERE p.report_id=rr.id AND p.published_at<=:at)
    AND NOT EXISTS (SELECT 1 FROM citations c JOIN observations o ON o.id=c.observation_id
      JOIN releases r ON r.id=o.release_id JOIN releases other ON other.family=r.family AND other.period=r.period
      JOIN monitor_decisions m ON m.release_id=other.id WHERE c.draft_id=rr.draftId
      AND m.reason='source_conflict' AND m.checked_at BETWEEN q.cutoff AND :at)`)
    .all({id: id ?? null, at: instant(asOf), clock: Date.parse(asOf)})
}

export function reviewWarning(verdict: unknown) {
  return verdict === 'blocked' ? '附保留意见 · 关键事实未核实' : '附保留意见 · 未通过独立审阅'
}

function reservation(row: Record<string, unknown>) {
  const { checks, findings } = JSON.parse(String(row.findings))
  const warning = reviewWarning(row.verdict)
  return { warning, verdict: row.verdict, checks, findings, rounds: 3 }
}

export function listReports(db: DatabaseSync, asOf?: string) {
  const approved = db.prepare(`SELECT id, kind, period, title, cutoff, publishedAt, version
    FROM published_reports AS p WHERE version =
      (SELECT max(version) FROM publications WHERE report_id = p.id AND (:asOf IS NULL OR published_at <= :asOf))
    ORDER BY publishedAt DESC, id`).all({ asOf: asOf === undefined ? null : instant(asOf) })
  const reserved = reservedRows(db, asOf ?? new Date().toISOString())
  if (!reserved.length) return approved
  const pending = new Set(reserved.map(r => r.id))
  const rows: Record<string, unknown>[] = reserved.map(r => ({
    id: r.id, kind: r.kind, period: r.period, title: r.title, cutoff: r.cutoff, publishedAt: null,
    availableAt: r.availableAt, version: null, status: 'with_reservations', warning: reservation(r).warning,
  }))
  return [...rows, ...approved.filter(r => !pending.has(r.id))].sort((a,b) =>
    String(b.availableAt ?? b.publishedAt).localeCompare(String(a.availableAt ?? a.publishedAt)))
}

export function readReport(db: DatabaseSync, id: string, version?: number, asOf?: string) {
  const reserved = version === undefined ? reservedRows(db, asOf ?? new Date().toISOString(),id)[0] : undefined
  const report = reserved ?? db.prepare(`SELECT * FROM published_reports WHERE id = :id
    AND (:version IS NULL OR version = :version)
    AND (:asOf IS NULL OR publishedAt <= :asOf) ORDER BY version DESC LIMIT 1`)
    .get({ id, version: version ?? null, asOf: asOf === undefined ? null : instant(asOf) })
  if (!report) return null
  // Pin this draft ID for every lookup, even if a new version is published between reads.
  const { draftId, findings, verdict, jobKey, ...metadata } = report
  const reservations = reserved && reservation(reserved)
  const current = !needsMigration(db)
  const original = report.kind === 'event' && (current || db.prepare(
    "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='event_flashes'").get()) && db.prepare(
    `SELECT f.family,f.period,f.version,f.verified_at AS verifiedAt,f.released_at AS releasedAt,
       json_extract(f.content,'$.source') AS source,json_extract(f.content,'$.title') AS title,
       json_extract(f.content,'$.url') AS url
     FROM drafts d JOIN event_flashes f ON f.job_key=d.job_key
     WHERE d.id=? AND f.incident_id IS NOT NULL`).get(draftId)
  const parts = db.prepare('SELECT position, kind, content FROM parts WHERE draft_id = ? ORDER BY position')
    .all(draftId) as {position: number, kind: Part['kind'], content: string}[]
  const evidence = db.prepare(`SELECT c.position, o.id AS observationId, o.indicator_id AS indicatorId,
    o.period, nullif(o.scope, '') AS scope,
    CASE WHEN s.id <> 'fuyao' THEN o.value END AS value,
    CASE WHEN s.id <> 'fuyao' THEN o.previous END AS previous,
    CASE WHEN s.id <> 'fuyao' THEN o.before END AS before, i.name, i.basis, i.unit, nullif(i.valid_from, '') AS validFrom,
    r.vintage, r.known_at AS knownAt, r.time_basis AS timeBasis, r.url, r.locator, s.name AS source, s.usage
    FROM citations c JOIN observations o ON o.id = c.observation_id
    JOIN indicators i ON i.id = o.indicator_id AND i.valid_from = o.valid_from
    JOIN releases r ON r.id = o.release_id JOIN sources s ON s.id = r.source_id
    WHERE c.draft_id = ? ORDER BY c.position, r.known_at, o.id`).all(draftId)
  // A revision may have been reconstructed from an older edition. Use
  // exactly the basis and revision shown in the reviewed appendix. Do not
  // expose uncited observations, private feedback or the full prompt.
  const packet = (current || db.prepare("SELECT 1 FROM sqlite_schema WHERE name='research_packets'").get()) && db.prepare(`SELECT p.packet FROM drafts d
    JOIN research_packets p ON p.job_key=d.job_key WHERE d.id=?`).get(draftId)
  if (packet) {
    const frozen: import('./research/types.ts').Evidence = JSON.parse(String(packet.packet))
    const cited = new Map(frozen.facts.map(f => [f.id, f]))
    for (const row of evidence) {
      const fact = cited.get(Number(row.observationId))
      if (fact && row.value !== null) Object.assign(row, {
        basis: fact.basis, before: fact.before, revision: fact.revision, deltaUnit: fact.deltaUnit,
        releasedAt: fact.releasedAt, firstSeenAt: fact.firstSeenAt, zone: fact.zone, timing: fact.timing,
      })
    }
  }
  return { ...metadata, ...(reservations && {status: 'with_reservations', version: null, publishedAt: null,
    warning: reservations.warning, reservations}), ...(original && { original }), parts: parts.map(part => ({
    ...part, evidence: evidence.filter(row => row.position === part.position),
  })) }
}
