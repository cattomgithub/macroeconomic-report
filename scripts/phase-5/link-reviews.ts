import { dataset, openReader, openWriter, transaction } from '../../server/db.ts'
import { isDeepStrictEqual } from 'node:util'
import { existsSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'

// Historical acceptance only. Join two independent passes without copying
// drafts, changing verdicts or replaying model calls in the second file.
export function linkReviews(first: DatabaseSync, next: DatabaseSync) {
  if (dataset(first) !== 'replay' || dataset(next) !== 'replay') throw Error('replay_database_required')
  const rows = next.prepare(`SELECT q.job_key, p.packet FROM research_packets p
    JOIN research_queue q ON q.job_key=p.job_key JOIN drafts d ON d.job_key=p.job_key
    JOIN reviews v ON v.draft_id=d.id WHERE v.verdict IN ('blocked','revise')`).all()
  return transaction(next, () => {
    for (const {job_key:key,packet} of rows) {
      const original = first.prepare(`SELECT p.packet FROM research_packets p JOIN drafts d ON d.job_key=p.job_key
        JOIN reviews v ON v.draft_id=d.id WHERE p.job_key=? AND v.verdict='revise'`).get(key)
      if (!original || !isDeepStrictEqual(JSON.parse(String(original.packet)), JSON.parse(String(packet))))
        throw Error('different_trial_packets')
      const reviews = (db: DatabaseSync) => db.prepare(`SELECT c.id,c.round,c.model,c.started_at,r.finished_at,r.output
        FROM research_calls c JOIN research_results r ON c.id=r.call_id WHERE c.job_key=? AND c.role='reviewer'
        AND r.outcome IN ('revise','blocked') ORDER BY c.id`).all(key)
      const prior = reviews(first)
      if (prior.length !== 2 || prior[0].round !== 1 || prior[1].round !== 2 || reviews(next).length !== 1)
        throw Error('three_reviews_required')
      const json = JSON.stringify(prior)
      next.prepare('INSERT INTO replay_prior_reviews VALUES(?,?) ON CONFLICT DO NOTHING').run(key,json)
      if (next.prepare('SELECT prior FROM replay_prior_reviews WHERE job_key=?').get(key)?.prior !== json)
        throw Error('different_prior_reviews')
    }
    return rows.map(r=>r.job_key)
  })
}

if (import.meta.main) {
  const [before, after, ...extra] = process.argv.slice(2)
  if (!before || !after || extra.length || !existsSync(after)) throw Error('expected_replay_pair')
  const first = openReader(before)
  try {
    const next = openWriter(after,'replay')
    try { console.log(JSON.stringify({ linked: linkReviews(first,next) })) } finally { next.close() }
  } finally { first.close() }
}
