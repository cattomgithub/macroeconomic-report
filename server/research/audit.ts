import type { DatabaseSync } from 'node:sqlite'
import { dataset } from '../db.ts'
import { listEditions } from '../monitor/editions.ts'

type Entry = {
  jobKey: string, round: number, role: 'writer' | 'reviewer', model: string, started: number,
  finished: number | null, outcome: string | null, code: string | null, findings: string | null
}
const iso = (n: number) => new Date(n).toISOString()

// Operator-only history. Never return a manuscript or an unparsed CLI reply.
// The public API exposes just the queue state and published reports.
export function audit(db: DatabaseSync, asOf: string, reportId?: string) {
  const clock = Date.parse(asOf)
  const entries = db.prepare(`SELECT c.job_key AS jobKey,c.round,c.role,c.model,c.started_at AS started,
    coalesce(r.finished_at,CASE WHEN a.finished_at<=:clock THEN a.finished_at END) AS finished,
    coalesce(r.outcome,CASE WHEN a.finished_at<=:clock THEN 'interrupted' END) AS outcome,
    coalesce(r.code,CASE WHEN r.call_id IS NULL AND a.finished_at<=:clock THEN a.error_code END) AS code,CASE WHEN c.role='reviewer' THEN json_extract(r.output,'$.findings') END AS findings
    FROM research_calls c JOIN job_attempts a ON a.job_key=c.job_key AND a.attempt=c.attempt
    LEFT JOIN research_results r ON r.call_id=c.id AND r.finished_at<=:clock
    WHERE c.started_at<=:clock ORDER BY c.id`).all({clock}) as Entry[]
  const info = db.prepare(`SELECT f.released_at,f.first_seen_at,f.published_at,f.verified_at,
    json_array_length(p.packet,'$.facts') AS facts, p.frozen_at,
    json_extract(p.packet,'$.gaps') AS gaps
    FROM research_queue q LEFT JOIN event_flashes f ON f.job_key=q.job_key AND f.published_at<=?
    LEFT JOIN research_packets p ON p.job_key=q.job_key AND p.frozen_at<=? WHERE q.job_key=?`)
  const reports = listEditions(db, asOf, reportId).map(item => {
    const meta = info.get(asOf,clock,item.jobKey)!
    const calls = entries.filter(c => c.jobKey === item.jobKey).map(c => ({
      round: c.round, role: c.role, model: c.model, startedAt: iso(c.started),
      finishedAt: c.finished === null ? null : iso(c.finished),
      elapsedMs: c.finished === null ? null : c.finished-c.started, outcome: c.outcome,
      code: c.code, review: c.findings && JSON.parse(c.findings),
    }))
    const verified = meta.verified_at ? Date.parse(String(meta.verified_at)) : null
    const available = item.publishedAt ?? item.availableAt
    const elapsedMs = verified !== null && available ? Date.parse(available) - verified : null
    const delay = verified !== null && (elapsedMs ?? clock-verified) > 1_800_000
    const queueMs = (calls[0] ? Date.parse(calls[0].startedAt) : clock) - Date.parse(item.queuedAt)
    const reasons = new Set<string>()
    if (delay) {
      if (queueMs > 60_000) reasons.add('queue')
      for (const call of calls) {
        if (call.code) reasons.add(call.code)
        if (call.round > 1) reasons.add('revision')
        if (call.elapsedMs === null || call.elapsedMs >= 300_000) reasons.add(call.role)
      }
      if (!reasons.size) reasons.add(item.state)
    }
    return { ...item, releasedAt: meta.released_at, firstSeenAt: meta.first_seen_at,
      verifiedAt: meta.verified_at, flashAt: meta.published_at, elapsedMs, queueMs,
      discoveryMs: meta.released_at && meta.first_seen_at
        ? Date.parse(String(meta.first_seen_at)) - Date.parse(String(meta.released_at)) : null,
      frozenAt: meta.frozen_at === null ? null : iso(Number(meta.frozen_at)), facts: meta.facts,
      gaps: meta.gaps && JSON.parse(String(meta.gaps)), calls, delayReasons: [...reasons] }
  })
  return { dataset: dataset(db), asOf, reports, over30Minutes: reports.filter(r => r.delayReasons.length)
    .map(({ jobKey, state, elapsedMs, delayReasons }) => ({ jobKey, state, elapsedMs, delayReasons })) }
}
