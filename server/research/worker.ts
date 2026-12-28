import { evaluateRelease } from '../monitor/signals.ts'
import type { DatabaseSync } from 'node:sqlite'
import { dataset, transaction } from '../db.ts'
import { missingSince } from '../data/store.ts'
import { claim, enqueue, fail, type Lease } from '../jobs.ts'
import { claimNextResearch, publishDue } from '../monitor/editions.ts'
import { saveDraft, saveReview } from '../reports.ts'
import { buildEvidence } from './evidence.ts'
import { parseDraft, parseReview, reviewerPrompt, sections, writerPrompt } from './templates.ts'
import { runCli } from './cli.ts'
import type { Assignment, Evidence, Feedback, Manuscript, Model, Review } from './types.ts'

const identities = { writer: 'gemini-4-neon-high', reviewer: 'gpt-6.3-astra (high)' }
// One reservation per CLI launch, including crashes. The live ceiling
// is per input version and per model, not per process or job lease.
const liveLimit = 3
const leaseMs = (liveLimit * 2 * 10 + 5) * 60_000
type Role = keyof typeof identities
type Call = {
  id: number, role: Role, round: number, outcome: string | null, code: string | null,
  output: string | null, finished: number
}

function guard(db: DatabaseSync, lease: Lease, now: number) {
  if (!db.prepare(`SELECT 1 FROM job_attempts WHERE job_key=? AND attempt=? AND token=?
      AND outcome='running' AND started_at<=? AND lease_until>?`).get(lease.key, lease.attempt, lease.token, now, now))
    throw Error('lease_lost')
  if (db.prepare(`SELECT 1 FROM research_queue q JOIN research_queue newer ON newer.report_id=q.report_id
    AND newer.revision>q.revision WHERE q.job_key=?`).get(lease.key)) throw Error('superseded_research')
}

function freeze(db: DatabaseSync, task: Assignment, lease: Lease, now: number): Evidence {
  const existing = db.prepare('SELECT packet FROM research_packets WHERE job_key=?').get(lease.key)
  if (existing) return JSON.parse(String(existing.packet))
  const packet = buildEvidence(db, task)
  if (!packet.facts.length && !packet.announcement) throw Error('no_public_evidence')
  transaction(db, () => {
    guard(db, lease, now)
    db.prepare('INSERT INTO research_packets VALUES(?,?,?)').run(lease.key, now, JSON.stringify(packet))
  })
  return packet
}

function calls(db: DatabaseSync, key: string) {
  return db.prepare(`SELECT c.id,c.role,c.round,r.outcome,r.code,r.output,r.finished_at AS finished
    FROM research_calls c LEFT JOIN research_results r ON r.call_id=c.id
    WHERE c.job_key=? ORDER BY c.id`).all(key) as Call[]
}

function reason(error: unknown, fallback: string) {
  return error instanceof Error && /^[a-z][a-z_]{1,60}$/.test(error.message) ? error.message : fallback
}

// Models only see a projection. Re-read the immutable underlying evidence
// before revision and finalization. Reject new disputes, not later vintages.
function recheck(db: DatabaseSync, e: Evidence, at: number) {
  const conflict = db.prepare(`SELECT 1 FROM monitor_decisions m JOIN releases r ON m.release_id=r.id
    WHERE r.family=? AND r.period=? AND m.reason='source_conflict' AND m.checked_at BETWEEN ? AND ?`)
  const read = db.prepare('SELECT release_id FROM observations WHERE id=?')
  const checked = new Map<number, ReturnType<typeof evaluateRelease>>()
  for (const f of e.facts) {
    const id = Number(read.get(f.id)?.release_id)
    if (!id) throw Error('source_conflict')
    // A later batch can carry a revised headline alongside an unchanged
    // component. An untouched paragraph still cites the original release.
    const retained = e.revision && f.knownAt <= e.revision.baseCutoff
    if (retained && missingSince(db,f.indicator,f.period,f.knownAt,e.task.cutoff)) throw Error('source_conflict')
    const r = checked.get(id) ?? evaluateRelease(db, id, retained ? f.knownAt : e.task.cutoff)
    checked.set(id, r)
    if (!r.verified || r.url !== f.url || r.knownAt !== f.knownAt || r.locator !== f.locator ||
        conflict.get(r.family, r.period, e.task.cutoff, new Date(at).toISOString())) throw Error('source_conflict')
    const o = r.facts.find(o => o.observationId === f.id)
    if (!o || o.value !== f.value || o.previous !== f.previous || o.before !== f.before || o.period !== f.period ||
        o.unit !== f.unit || o.basis !== f.basis || o.indicatorId !== f.indicator) throw Error('source_conflict')
  }
}

function finalize(db: DatabaseSync, lease: Lease, e: Evidence, draft: Manuscript, written: number,
                  review: Review, at: number) {
  return transaction(db, () => {
    guard(db, lease, at)
    recheck(db, e, at)
    const { report, cutoff } = e.task
    const stamp = new Date(at).toISOString()
    const draftId = saveDraft(db, lease, { ...draft, report, cutoff,
      createdAt: new Date(Math.max(written, Number(db.prepare('SELECT started_at FROM job_attempts WHERE token=?').get(lease.token)!.started_at))).toISOString(),
      author: identities.writer })
    if (draft.revision) db.prepare('INSERT INTO revision_decisions VALUES(?,?,?)')
      .run(draftId, draft.revision.mode, Number(draft.revision.changed))
    const key = 'review:' + lease.key
    enqueue(db, { key, kind: 'review', now: at })
    const approval = claim(db, key, { worker: identities.reviewer, leaseMs: 60_000, now: at })!
    saveReview(db, approval, { ...review, draftId, reviewer: identities.reviewer, reviewedAt: stamp })
    if (review.verdict === 'approved') publishDue(db, stamp, lease.key)
    return review.verdict
  })
}

type Replay = { now: () => number, model?: Model, key?: string, feedback?: Feedback, maxCallsPerRole?: 1 | 2 | 3 }

export async function workOnce(db: DatabaseSync, replay?: Replay, signal?: AbortSignal) {
  if ((dataset(db) === 'replay') !== !!replay) throw Error('wrong_research_mode')
  if (signal?.aborted) return null
  const now = replay?.now ?? Date.now
  const model = replay?.model ?? runCli
  const limit = replay ? replay.maxCallsPerRole ?? 2 : liveLimit
  const assignment = claimNextResearch(db, { worker: 'research', leaseMs, now: now(), only: replay?.key })
  if (!assignment) return null
  const { lease, ...task } = assignment
  const key = lease.key
  try {
    const e = freeze(db, task, lease, now())
    // Resume from completed private outputs. A lost process still consumed
    // its reserved call. Never replay a successful author or approval.
    for (;;) {
      guard(db, lease, now())
      const log = calls(db, key)
      if (e.revision && log.some(c => c.code === 'full_research_required'
        || (c.role === 'reviewer' && c.outcome === 'revise' && c.output &&
          JSON.parse(JSON.parse(c.output).findings).findings.startsWith('需要全文复核')))) {
        e.revision.mode = 'full'
        e.revision.headings = sections(task.report.kind)
      }
      const writers = log.filter(c => c.role === 'writer')
      const writer = writers.at(-1)
      const draft: Manuscript | null = writer?.output ? JSON.parse(writer.output) : null
      const audited = log.findLast(c => c.role === 'reviewer' && c.output && c.round === writer?.round)
      const review: Review | null = audited?.output ? JSON.parse(audited.output) : null
      if (writer && draft && review && (review.verdict === 'approved' || writers.length >= limit || log.length - writers.length >= limit)) {
        return { key, result: finalize(db, lease, e, draft, writer.finished, review, now()) }
      }
      if (signal?.aborted) throw Error('worker_stopped')
      const role: Role = draft && !review ? 'reviewer' : 'writer'
      const round = writers.length + Number(role === 'writer')
      if (round > limit || log.filter(c => c.role === role).length >= limit) throw Error('research_limit')
      // A malformed revision must not erase the last substantive review.
      const previous = writers[round - 2]
      const prior = log.findLast(c => c.role === 'reviewer' && c.output && c.round < round)
      const earlier = previous?.output ?? (prior && writers[prior.round - 1]?.output)
      const feedback: Feedback | undefined = previous ? {
        draft: earlier ? JSON.parse(earlier) : null,
        findings: [prior?.output && JSON.parse(prior.output).findings, previous.code].filter(Boolean).join('\n') || '未获得完整初稿，请重新撰写。',
      } : replay?.feedback
      recheck(db, e, now())
      const prompt = role === 'writer' ? writerPrompt(e, feedback) : reviewerPrompt(e, draft!, feedback)
      const id = transaction(db, () => {
        guard(db, lease, now())
        return db.prepare(`INSERT INTO research_calls(job_key,attempt,round,role,model,started_at)
          VALUES(?,?,?,?,?,?)`).run(key, lease.attempt, round, role, identities[role], now()).lastInsertRowid
      })
      let outcome: string, code: string | null = null, output: string | null = null
      let returned = false
      try {
        const raw = await model(role, prompt)
        returned = true
        if (role === 'writer') {
          output = JSON.stringify(parseDraft(raw, e))
          outcome = 'written'
        } else {
          const verdict = parseReview(raw)
          output = JSON.stringify(verdict)
          outcome = verdict.verdict
        }
      } catch (err) {
        outcome = returned ? 'invalid' : 'error'
        code = returned ? reason(err, 'invalid_format') :
          err instanceof Error && /^cli_[a-z_]{1,40}$/.test(err.message) ? err.message : 'cli_error'
      }
      transaction(db, () => {
        guard(db, lease, now())
        db.prepare('INSERT INTO research_results VALUES(?,?,?,?,?)').run(id, now(), outcome, code, output)
      })
      if (code && !(returned && role === 'writer' && round < limit)) throw Error(code)
    }
  } catch (error) {
    const code = reason(error, 'research_error')
    const log = calls(db, key)
    const last = log.at(-1)
    const retryable = code === 'worker_stopped' || !!last && ['cli_timeout','cli_unavailable','cli_error','cli_quota','cli_auth','cli_format','review_format'].includes(code)
      && log.filter(c => c.role === last.role).length < limit
    if (code !== 'lease_lost' && now() < lease.leaseUntil)
      fail(db, lease, { code, retryable, now: now() })
    return { key, result: code }
  }
}
