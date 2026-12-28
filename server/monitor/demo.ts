import type { DatabaseSync } from 'node:sqlite'
import { initializeCatalog } from '../collection/catalog.ts'
import { treasurySample } from '../collection/treasury.ts'
import { releases } from '../data/fixtures.ts'
import { recordRelease } from '../data/store.ts'
import { dataset, transaction } from '../db.ts'
import { claim, enqueue, getJob } from '../jobs.ts'
import { saveDraft, saveReview } from '../reports.ts'
import { listEditions } from './editions.ts'
import { replayTick } from './scheduler.ts'

const reviewKey = 'phase4:demo:cpi-review'
const at = (time: string, seconds: number) => new Date(Date.parse(time) + seconds * 1000).toISOString()

// Real published observations, simulated discovery, work, review and wall
// clocks. The mock reviewer never runs against a live or existing project DB.
export function demo(db: DatabaseSync) {
  if (dataset(db) !== 'replay') throw Error('replay_database_required')
  return transaction(db, () => {
    if (getJob(db, reviewKey)?.state === 'succeeded') return
    if (db.prepare('SELECT 1 FROM events UNION ALL SELECT 1 FROM jobs LIMIT 1').get()) throw Error('empty_replay_required')
    initializeCatalog(db)
    replayTick(db, '2026-03-30T12:00:00.000Z')
    const treasury = treasurySample.find(r => r.family === 'US-UST' && r.period === '2026-04-10')!
    const inputs = [...releases, { ...treasury, knownAt: '2026-04-10T21:00:00.000Z' }]
    for (const item of inputs.sort((a, b) => a.knownAt.localeCompare(b.knownAt))) {
      const firstSeenAt = at(item.knownAt, 45)
      const id = recordRelease(db, { ...item, firstSeenAt, knownAt: firstSeenAt })
      const checked = at(firstSeenAt, 2)
      replayTick(db, checked)
      if (item.family !== 'US-CPI') continue
      const task = listEditions(db, checked).find(t => t.report.eventFamily === item.family)!
      const now = Date.parse(checked)
      const lease = claim(db, task.jobKey, { worker: 'demo', leaseMs: 300_000, now })!
      const observations = db.prepare('SELECT id FROM observations WHERE release_id=? ORDER BY id').all(id).map(o => Number(o.id))
      const draftId = saveDraft(db, lease, {
        report: task.report, cutoff: task.cutoff, createdAt: at(checked, 60), author: '模拟撰稿',
        title: '美国 CPI 与核心 CPI（回放）', changes: '仅用于测试快讯、延迟审阅与定稿切换。',
        parts: [
          { kind: 'summary', content: '回放样本。CPI 与核心 CPI 来自同一批官方发布。', observations },
          { kind: 'body', content: '此处模拟独立审阅通过后的正文。环比采用季调口径，同比采用未季调口径。', observations },
        ],
      })
      enqueue(db, { key: reviewKey, kind: 'review', now: now + 60_000 })
      const reviewer = claim(db, reviewKey, { worker: 'demo-review', now: now + 60_000, leaseMs: 2400_000 })!
      replayTick(db, at(checked, 31 * 60))
      saveReview(db, reviewer, { draftId, reviewer: '模拟复核', verdict: 'approved', findings: '', reviewedAt: at(checked, 32 * 60) })
      replayTick(db, at(checked, 32 * 60 + 5))
    }
  })
}
