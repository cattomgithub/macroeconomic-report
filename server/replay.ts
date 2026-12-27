import type { DatabaseSync } from 'node:sqlite'
import { inspect } from './cli.ts'
import { indicators, sources } from './data/dictionary.ts'
import { forecasts, releases } from './data/fixtures.ts'
import { observationAt, recordForecast, recordRelease, registerDictionary } from './data/store.ts'
import { dataset, openWriter, transaction } from './db.ts'
import { claim, enqueue } from './jobs.ts'
import { publish, saveDraft, saveReview, type Part, type Report } from './reports.ts'

// Only the underlying numbers are historical. Timelines, text and verdicts below are fixtures.
function simulate(db: DatabaseSync, sample: {
  family: string, round: number, cutoff: string, title: string, changes: string,
  summary: string, body: string, ids: number[], revisionRequest?: string
}) {
  const { family, round, cutoff, title, changes, summary, body, ids } = sample
  const period = '2026-03'
  const report: Report = { id: family + '-' + period, kind: 'event', period, eventFamily: family }
  const key = report.id + ':' + round
  const at = (s: number) => Date.parse(cutoff) + s * 1000
  const iso = (s: number) => new Date(at(s)).toISOString()
  function start(kind: 'draft' | 'review', s: number) {
    const job = enqueue(db, { kind, key: kind + ':' + key, now: at(s) })
    if (job.state === 'succeeded') return null
    const lease = claim(db, job.key, { worker: 'fixture-' + kind, now: at(s), leaseMs: 60_000 })
    if (!lease) throw new Error('fixture_job_busy')
    return lease
  }

  const draft = start('draft', 1)
  if (!draft) return // The entire fixture round commits together.
  const parts: Part[] = [
    { kind: 'summary', content: summary, observations: [ids[0]] },
    { kind: 'body', content: body, observations: ids },
    { kind: 'chart', content: title + '（按所引原稿绘制）', observations: ids },
    { kind: 'allocation', content: '暂不判断。样本缺少同期市场证据。', observations: [ids[0]] },
  ]
  const draftId = saveDraft(db, draft, { report, cutoff, title: '【回放】' + title, changes,
    createdAt: iso(10), author: 'fixture-writer', parts })
  const review = start('review', 11)
  if (!review) throw new Error('fixture_review_conflict')
  saveReview(db, review, { draftId, reviewer: 'fixture-reviewer', reviewedAt: iso(20),
    verdict: sample.revisionRequest ? 'revise' : 'approved', findings: sample.revisionRequest ?? '模拟通过' })
  if (!sample.revisionRequest) publish(db, draftId, iso(21))
}

export function replay(db: DatabaseSync) {
  if (dataset(db) !== 'replay') throw new Error('replay_database_required')
  transaction(db, () => {
    registerDictionary(db, sources, indicators)
    for (const item of releases) recordRelease(db, item)
    for (const item of forecasts) recordForecast(db, item)

    const cpi = '2026-04-10T12:30:00.000Z'
    const flash = '2026-03-31T09:00:00.000Z'
    const full = '2026-04-16T09:00:00.000Z'
    function id(indicator: string, at: string) {
      const row = observationAt(db, indicator, '2026-03', at)
      if (!row) throw new Error('missing_fixture')
      return row.observation.id
    }
    simulate(db, {
      family: 'US-CPI', round: 1, cutoff: cpi, title: '美国 3 月 CPI 总体与核心环比',
      changes: '首版', summary: '总体季调环比为 0.9%。',
      body: '核心季调环比为 0.2%。两项数字来自同一份 BLS 原稿。',
      ids: [id('us.cpi.mom', cpi), id('us.core_cpi.mom', cpi)],
    })
    const early = id('ea.hicp.yoy', flash)
    const final = id('ea.hicp.yoy', full)
    simulate(db, {
      family: 'EA-HICP', round: 1, cutoff: flash, title: '欧元区 3 月 HICP 初值', changes: '首版',
      summary: '全项目同比初值为 2.5%。', body: 'Eurostat 初值稿列出的上月同比为 1.9%。', ids: [early],
    })
    simulate(db, {
      family: 'EA-HICP', round: 2, cutoff: full, title: '欧元区 3 月 HICP 退修样本', changes: '加入终值',
      summary: '全项目同比为 2.6%。', body: 'Eurostat 已发布正式值。', ids: [final],
      revisionRequest: '请补充初值原文，明确同月修订幅度。',
    })
    simulate(db, {
      family: 'EA-HICP', round: 3, cutoff: '2026-04-16T09:01:00.000Z', title: '欧元区 3 月 HICP 终值',
      changes: '补入初值出处与同月修订幅度。', summary: '全项目同比终值为 2.6%。',
      body: 'Eurostat 将 3 月同比从 2.5% 修订至 2.6%，上修 0.1 个百分点。', ids: [final, early],
    })
    enqueue(db, { kind: 'verify', key: 'verify:CN-PMI:2026-12', now: Date.parse(forecasts[0].capturedAt) })
  })
}

if (import.meta.main) {
  if (process.argv.length > 3) throw new Error('npm run replay -- [FILE]')
  const db = openWriter(process.argv[2] ?? '.local/replay.sqlite', 'replay')
  try {
    replay(db)
    console.log(JSON.stringify(inspect(db), null, 2))
  } finally {
    db.close()
  }
}
