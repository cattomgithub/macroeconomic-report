import type { DatabaseSync } from 'node:sqlite'
import type { Evidence } from './types.ts'
import { localDate } from '../collection/csv.ts'

export function validationText(content: string) {
  const lines = content.split('\n').filter((line) => /^验证结果[：:\s]?/.test(line))
  const text = lines.length === 1 && lines[0].replace(/^验证结果[：:\s]*/, '').trim()
  return text || null
}

// Only a subsequent approved publication can supply an assessment. Match
// the exact version given to the writer, never whatever is latest today.
export function saveFollowups(db: DatabaseSync, draftId: number) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='allocation_checks'").get()) return
  const row = db
    .prepare(
      `SELECT f.packet FROM drafts d JOIN research_packets f ON f.job_key=d.job_key
    JOIN reports r ON r.id=d.report_id WHERE d.id=? AND r.kind IN ('monthly','quarterly')`,
    )
    .get(draftId)
  if (!row) return
  const e: Evidence = JSON.parse(String(row.packet))
  const { report } = e.task
  const prior = e.revision
    ? { id: report.id, version: e.revision.baseVersion }
    : e.history.find((h) => h.kind === report.kind)
  if (!prior) return
  const source = db
    .prepare(
      `SELECT draft_id AS id,published_at AS at FROM publications
    WHERE report_id=? AND version=? AND published_at<=?`,
    )
    .get(prior.id, prior.version, e.task.cutoff)
  if (!source) return
  const allocations = db.prepare("SELECT position,content FROM parts WHERE draft_id=? AND kind='allocation'")
  const base = allocations.all(source.id)
  const citations = db.prepare('SELECT observation_id AS id FROM citations WHERE draft_id=? AND position=?')
  const add = db.prepare('INSERT INTO allocation_checks VALUES(?,?,?,?,?,?,?)')
  for (const part of allocations.all(draftId)) {
    const content = String(part.content)
    const asset = content.split('\n')[0]
    const before = base.find((b) => String(b.content).startsWith(asset + '\n'))
    if (!before || before.content === content) continue
    const ids = new Set(citations.all(draftId, part.position).map((r) => r.id))
    const later = e.facts.filter(
      (f) => ids.has(f.id) && f.knownAt > String(source.at) && f.knownAt <= e.task.cutoff,
    )
    const macro = validationText(content)
      ? later.find(
          (f) =>
            f.dimension !== '跨资产' &&
            f.timing !== 'background' &&
            (!f.releasedAt || f.releasedAt > String(source.at)),
        )
      : undefined
    // Compare ECB reference fixings only, not a bond yield masquerading as
    // a total return. Both dates must fall after the previous publication.
    const fx =
      asset === '外汇'
        ? later
            .filter(
              (f) =>
                f.indicator === 'fx.eurusd' &&
                f.value > 0 &&
                f.period > localDate('Europe/Berlin', String(source.at)) &&
                f.period <= localDate('Europe/Berlin', e.task.cutoff),
            )
            .sort((a, b) => a.period.localeCompare(b.period))
        : []
    const first = fx[0],
      last = fx.at(-1)
    const market =
      first &&
      last &&
      first.period < last.period &&
      first.basis === last.basis &&
      first.unit === last.unit &&
      first.url === last.url
    if (macro || market)
      add.run(
        source.id,
        before.position,
        draftId,
        part.position,
        macro?.id ?? null,
        market ? first.id : null,
        market ? last.id : null,
      )
  }
}
