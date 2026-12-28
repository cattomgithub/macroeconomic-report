import type { DatabaseSync } from 'node:sqlite'
import { appliesInMonth, catalog } from '../collection/catalog.ts'
import { instant } from '../data/store.ts'
import { transaction } from '../db.ts'
import type { Report } from '../reports.ts'
import { sections } from '../research/templates.ts'
import type { Evidence, RevisionInput } from '../research/types.ts'
import { queueSupplement } from './editions.ts'
import { evaluateRelease, type Signal } from './signals.ts'

const long = (kind: Report['kind']) => kind === 'monthly' || kind === 'quarterly'
const keyOf = (indicator: string, period: string, scope?: string | null) =>
  JSON.stringify([indicator, period, scope || ''])

// Match observation periods, not the issuing bulletin. For example, CN quarterly
// financing and the month-end stock in the same table do not settle monthly flow.
export function importantGaps(e: Evidence) {
  const { kind, period } = e.task.report
  if (!long(kind)) return []
  const frequency = kind === 'monthly' ? '月' : '季'
  const seen = new Set(e.facts.filter((f) => f.period === period && !f.scope).map((f) => f.indicator))
  return catalog
    .filter(
      (i) =>
        i.frequency === frequency &&
        (i.level === 'S' || ['jp.gdp.qoq', 'jp.gdp.annualized', 'ea.gdp.qoq'].includes(i.id)) &&
        appliesInMonth(i.id, period) &&
        !seen.has(i.id),
    )
    .map((i) => ({ indicator: i.id, period }))
}

type Parent = {
  id: string
  kind: Exclude<Report['kind'], 'event'>
  period: string
  cutoff: string
  draftId: number
  packet: string
  startsAt: string
  revision: number
}
type Input = {
  id: number
  indicator: string
  period: string
  scope: string
  signals: string
}

function plan(db: DatabaseSync, p: Parent, now: string) {
  // Even if a release was checked while the first draft was being written,
  // consider it after publication. Rebuild from the approved parent so that
  // superseding a pending job cannot drop an earlier, still-unpublished fix.
  const rows = db
    .prepare(
      `SELECT o.id,o.indicator_id AS indicator,o.period,o.scope,m.signals,
      m.release_id AS releaseId FROM monitor_decisions m JOIN releases r ON r.id=m.release_id
      JOIN observations o ON o.release_id=r.id JOIN indicators i ON i.id=o.indicator_id AND i.valid_from=o.valid_from
      WHERE m.level IS NOT NULL AND m.checked_at>:base AND m.checked_at<=:now AND r.known_at>:base AND r.known_at<=:now
        AND i.frequency NOT IN ('日','操作日') AND i.dimension<>'跨资产'
      ORDER BY r.known_at DESC,r.id DESC,o.id`,
    )
    .all({ now, base: p.cutoff }) as (Input & { releaseId: number })[]
  if (!rows.length) return
  const e: Evidence = JSON.parse(p.packet)
  const missing = new Set((e.missing ?? importantGaps(e)).map((m) => keyOf(m.indicator, m.period)))
  const all = sections(p.kind)
  const affected = new Set(['核心速览'])
  if (long(p.kind)) affected.add('跨资产验证')
  const positions = new Map<number, number[]>()
  for (const row of db
    .prepare('SELECT observation_id AS id,position FROM citations WHERE draft_id=? AND position<?')
    .all(p.draftId, all.length)) {
    const id = Number(row.id)
    if (!positions.has(id)) positions.set(id, [])
    positions.get(id)!.push(Number(row.position))
  }
  const cited = new Map(
    e.facts.filter((f) => positions.has(f.id)).map((f) => [keyOf(f.indicator, f.period, f.scope), f]),
  )
  const inputs = new Map<string, RevisionInput>()
  const releases = new Map<number, ReturnType<typeof evaluateRelease>>()
  let full = false
  for (const row of rows) {
    const key = keyOf(row.indicator, row.period, row.scope)
    if (inputs.has(key)) continue
    const old = cited.get(key)
    if (!old && !missing.has(key)) continue
    const batch = releases.get(row.releaseId) ?? evaluateRelease(db, row.releaseId, now)
    releases.set(row.releaseId, batch)
    if (!batch.verified) continue
    const f = batch.facts.find((f) => f.observationId === row.id)
    if (!f || (old && old.value === f.value && old.previous === f.previous && old.basis === f.basis)) continue
    inputs.set(key, { id: row.id, replaces: old?.id ?? null })
    const economy = catalog.find((i) => i.id === row.indicator)!.economy
    if (long(p.kind)) affected.add(['德国', '法国'].includes(economy) ? '欧元区' : economy)
    else affected.add(all[1])
    const citedBy = old ? positions.get(old.id)! : []
    for (const index of citedBy) affected.add(all[index])
    const signals: Signal[] = JSON.parse(row.signals)
    // Escalate a broken explicit hypothesis, a change of basis, or a
    // reversal of direction on a fact the approved summary actually used.
    if (
      signals.some((s) => s.code === 'invalidation' && s.indicatorId === row.indicator) ||
      (old &&
        (old.basis !== f.basis ||
          old.unit !== f.unit ||
          (citedBy.includes(0) &&
            (old.value * f.value < 0 ||
              (old.previous !== null &&
                f.previous !== null &&
                (old.value - old.previous) * (f.value - f.previous) < 0)))))
    )
      full = true
  }
  if (!inputs.size) return
  const encoded = JSON.stringify([...inputs.values()].sort((a, b) => a.id - b.id))
  if (db.prepare('SELECT 1 FROM report_revisions WHERE base_draft=? AND inputs=?').get(p.draftId, encoded)) return
  const job = queueSupplement(
    db,
    { id: p.id, period: p.period, kind: p.kind, eventFamily: null },
    p.startsAt,
    now,
    p.revision + 1,
  )
  const headings = full ? all : all.filter((h) => affected.has(h))
  db.prepare('INSERT INTO report_revisions VALUES(?,?,?,?,?)').run(
    job,
    p.draftId,
    full ? 'full' : 'partial',
    JSON.stringify(headings),
    encoded,
  )
  return job
}

// Only the current approved issue of each cadence is maintained. Historical
// versions, reservations and replay imports never become automatic inputs.
export function scheduleRevisions(db: DatabaseSync, now: string) {
  return transaction(db, () => {
    const parents = db
      .prepare(
        `WITH active AS (
      SELECT p.*,row_number() OVER(PARTITION BY p.kind ORDER BY p.period DESC,p.version DESC) AS n
      FROM published_reports p WHERE p.publishedAt<=:at AND p.kind<>'event'
    ) SELECT p.id,p.kind,p.period,p.draftId,p.cutoff,f.packet,q.starts_at AS startsAt,q.revision
      FROM active p JOIN drafts d ON d.id=p.draftId JOIN research_packets f ON f.job_key=d.job_key
      JOIN research_queue q ON q.report_id=p.id
      WHERE p.n=1 AND p.cutoff<:at AND q.revision=(SELECT max(revision) FROM research_queue WHERE report_id=p.id)
        AND EXISTS(SELECT 1 FROM monitor_decisions m JOIN releases r ON r.id=m.release_id
          WHERE m.level IS NOT NULL AND m.checked_at>=q.cutoff AND m.checked_at<=:at AND r.known_at>p.cutoff)`,
      )
      .all({ at: instant(now) }) as Parent[]
    return parents.flatMap((p) => {
      const job = plan(db, p, now)
      return job ? [job] : []
    })
  })
}
