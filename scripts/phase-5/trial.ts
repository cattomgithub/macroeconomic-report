import { existsSync } from 'node:fs'
import { dataset, openReader, openWriter, transaction } from '../../server/db.ts'
import { listEditions, publishDue } from '../../server/monitor/editions.ts'
import { prepareTrial, slots } from '../../server/research/trial.ts'
import { buildEvidence } from '../../server/research/evidence.ts'
import type { Feedback } from '../../server/research/types.ts'
import { workOnce } from '../../server/research/worker.ts'

process.umask(0o077)
const [file, kind, flag, previous, ...extra] = process.argv.slice(2)
if (!file || !kind || extra.length || (kind === 'init' ? flag || previous || existsSync(file)
    : !existsSync(file) || !Object.hasOwn(slots, kind) || flag !== '--quota-confirmed')) throw Error('invalid_trial_arguments')
const db = openWriter(file, 'replay')
try {
  if (kind === 'init') prepareTrial(db)
  else {
    const row = db.prepare(`SELECT q.job_key,q.target_at FROM research_queue q JOIN reports r ON r.id=q.report_id
      WHERE r.kind=? AND q.cutoff=? AND (SELECT count(*) FROM research_queue)=5`).get(kind, slots[kind as keyof typeof slots])
    if (!row) throw Error('invalid_trial_database')
    const key = String(row.job_key)
    const start = Date.now()
    const last = db.prepare(`SELECT updatedAt FROM job_status WHERE key=?`).get(key)!
    const now = () => Number(last.updatedAt) + Date.now() - start
    // A separate acceptance pass may carry forward a rejected manuscript
    // and its review. Only accept matching, public, historical trial facts.
    let feedback: Feedback | undefined
    if (previous) {
      const prior = openReader(previous)
      try {
        if (dataset(prior) !== 'replay') throw Error('replay_database_required')
        const task = listEditions(db, new Date(now()).toISOString()).find(t => t.jobKey === key)!
        const current = buildEvidence(db, task)
        const row = prior.prepare(`SELECT packet,output,v.findings FROM research_packets p
          JOIN drafts d ON d.job_key=p.job_key JOIN reviews v ON v.draft_id=d.id
          JOIN research_calls c ON c.job_key=p.job_key JOIN research_results r ON r.call_id=c.id
          WHERE p.job_key=? AND v.verdict='revise' AND r.outcome='written' ORDER BY c.id DESC LIMIT 1`).get(key)
        if (!row) throw Error('revision_required')
        const old = JSON.parse(String(row.packet))
        if (JSON.stringify(old.facts) !== JSON.stringify(current.facts) || old.task.cutoff !== current.task.cutoff)
          throw Error('changed_trial_evidence')
        // Recover the same approved event references even when that
        // commentary was published in the original trial database only.
        const rebuilt = buildEvidence(prior, task)
        // A parallel commentary may have finished after the earlier
        // packet was sealed. Do not retroactively add it to the revision.
        if (!Array.isArray(old.history) || !old.history.every((entry: unknown) =>
          rebuilt.history.some(h => JSON.stringify(h) === JSON.stringify(entry))) ||
            JSON.stringify(old.announcement) !== JSON.stringify(current.announcement) ||
            JSON.stringify(old.calendar) !== JSON.stringify(current.calendar)) throw Error('changed_trial_context')
        transaction(db, () => {
          const packet = JSON.stringify({ ...current, history: old.history, gaps: old.gaps })
          db.prepare('INSERT INTO research_packets VALUES(?,?,?) ON CONFLICT DO NOTHING').run(key, now(), packet)
          if (db.prepare('SELECT packet FROM research_packets WHERE job_key=?').get(key)?.packet !== packet)
            throw Error('changed_trial_packet')
        })
        feedback = { draft: JSON.parse(String(row.output)), findings: String(row.findings) }
      } finally { prior.close() }
    }
    const maxCallsPerRole = process.env.RESEARCH_SINGLE_PASS === '1' ? 1 : 2
    const result = await workOnce(db, { now, key, feedback, maxCallsPerRole })
    if (result?.result === 'approved') publishDue(db, new Date(Math.max(Date.parse(String(row.target_at)), now())).toISOString(), key)
    console.log(JSON.stringify(result))
  }
} finally { db.close() }
