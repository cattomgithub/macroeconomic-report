import type { DatabaseSync } from 'node:sqlite'
import { shift } from '../collection/schedule.ts'
import { listReports, readReport, reservedRows, reviewWarning, type Part, type Report } from '../reports.ts'
import { sections } from '../research/templates.ts'
import { validationText } from '../research/followups.ts'
import { sourceLink } from './markets.ts'
import { listEditions } from '../monitor/editions.ts'

export type ReaderFact = {
  observationId: number
  indicatorId: string
  name: string
  period: string
  scope: string | null
  basis: string
  unit: string
  value: number | null
  previous: number | null
  before: number | null
  revision: number | null
  deltaUnit: string | null
  vintage: string
  releasedAt: string | null
  knownAt: string
  timing: 'released' | 'observed' | 'background' | null
  economy?: string
  dimension?: string
  releasePeriod?: string
  source: string
  url: string | null
  locator: string
  usage: string
}
export type ReaderPart = {
  position: number
  kind: Part['kind']
  heading: string
  text: string
  evidence: ReaderFact[]
}
export type ReaderView = {
  position: number
  asset: string
  stance: string | null
  text: string
  horizon: string | null
  change: string | null
  support: string | null
  counter: string | null
  invalidation: string | null
  outcome: string | null
  performance?: string | null
  verifiedAt?: string | null
  outcomeUrl?: string | null
  performanceUrl?: string | null
}
export type ReaderItem = Report & {
  revision?: { mode: 'partial' | 'full'; headings: string[]; changed: boolean } | null
  title: string
  summary: string
  changes: string
  cutoff: string
  availableAt: string
  version: number | null
  publishedAt: string | null
  warning: string | null
  findings: string | null
  suspended: boolean
  topics: string[]
  allocations: ReaderView[]
  previous: { id: string; period: string; version: number; allocations: ReaderView[] } | null
}
export type ReaderReport = ReaderItem & {
  parts: ReaderPart[]
  author: string
  reviewer: string
  reviewedAt: string
  original: { title: string; url: string; source: string } | null
  versions: { version: number; title: string; changes: string; publishedAt: string; cutoff: string }[]
}

type Entry = Pick<ReaderItem, 'id' | 'kind' | 'period' | 'title' | 'cutoff' | 'version' | 'publishedAt'> &
  Partial<Pick<ReaderItem, 'availableAt' | 'warning'>>
type Block = Pick<ReaderPart, 'position' | 'kind'> & { content: string }
const labels = { summary: '核心速览', body: '正文', allocation: '配置观点', chart: '引用数据' }

// Phase 5 prepends the exact template heading. Older reports contain plain
// paragraphs, so never discard an arbitrary first line as a title.
function split(kind: Report['kind'], { position, kind: type, content }: Block) {
  const i = content.indexOf('\n')
  const heading = content.slice(0, i)
  const named = i > 0 && [...sections(kind), '本期引用数据', '出处、日程与资料限制'].includes(heading)
  return {
    position,
    kind: type,
    heading: named ? heading : labels[type],
    text: named ? content.slice(i + 1) : content,
  }
}

// These fields are excerpts, never inferred positions. Keep the reviewed
// paragraph intact, including a possible trading-day note before the stance.
function view(kind: Report['kind'], block: Block): ReaderView {
  const { heading: asset, text, position } = split(kind, block)
  const prose = text
    .split('\n')
    .filter((line) => !/^(?:交易日 \d{4}-\d\d-\d\d · |验证结果)/.test(line))
    .join('\n')
  const stance = /^(偏有利|中性|偏不利|暂不判断)/u.exec(prose)?.[1] ?? null
  const fields = [...prose.matchAll(/(?:^|[。；，,;\s])(期限|变化|依据|反证|失效条件)\s*[：:]?\s*/gu)]
  function excerpt(key: string) {
    const i = fields.findIndex((m) => m[1] === key)
    if (i < 0 || fields.findLastIndex((m) => m[1] === key) !== i) return null
    const value = prose.slice(fields[i].index + fields[i][0].length, fields[i + 1]?.index).trim()
    return value && !/^(与|和|、)/u.test(value) ? value : null
  }
  // A future validation condition isn't evidence of an actual outcome.
  return {
    position,
    asset,
    stance,
    text,
    horizon: excerpt('期限'),
    change: excerpt('变化'),
    support: excerpt('依据'),
    counter: excerpt('反证'),
    invalidation: excerpt('失效条件'),
    outcome: null,
  }
}

function hasTable(db: DatabaseSync, name: string) {
  return !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name)
}

// Both entry points run inside the caller's read transaction. Visibility is
// decided by listReports/readReport, including the distinct third-review path.
// Keep the index light: do not fetch every report's body and full citations.
function projection(db: DatabaseSync, asOf: string, only?: string) {
  const published = db.prepare(
    'SELECT draft_id AS draftId FROM publications WHERE report_id=? AND version=? AND published_at<=?',
  )
  let reservations: Map<string, Record<string, unknown>> | undefined
  const details = db.prepare(`SELECT d.changes,r.event_family AS eventFamily FROM drafts d
    JOIN reports r ON r.id=d.report_id WHERE d.id=?`)
  const decision =
    hasTable(db, 'revision_decisions') &&
    db.prepare(`SELECT a.mode,a.changed,u.headings
    FROM revision_decisions a JOIN drafts d ON d.id=a.draft_id JOIN report_revisions u ON u.job_key=d.job_key
    WHERE a.draft_id=?`)
  const parts = db.prepare(`SELECT position,kind,content FROM parts WHERE draft_id=?
    AND kind IN ('summary','allocation') ORDER BY position`)
  const topics = db.prepare(`SELECT DISTINCT i.economy, i.dimension FROM citations c
    JOIN observations o ON o.id=c.observation_id JOIN indicators i ON i.id=o.indicator_id AND i.valid_from=o.valid_from
    WHERE c.draft_id=? ORDER BY i.economy, i.dimension`)
  const pending =
    hasTable(db, 'event_flashes') &&
    db.prepare(`SELECT 1 FROM drafts d WHERE d.id=:draft AND (
    (SELECT f.job_key FROM event_flashes f WHERE f.family=:family AND f.period=:period
      AND f.verified_at>=d.cutoff AND f.published_at<=:at ORDER BY f.version DESC LIMIT 1)<>d.job_key
    OR EXISTS (SELECT 1 FROM monitor_decisions m JOIN releases r ON r.id=m.release_id
      WHERE r.family=:family AND r.period=:period AND m.reason='source_conflict'
      AND m.checked_at BETWEEN d.cutoff AND :at))`)
  // Never replace an earlier assessment with a later version. For a frozen
  // packet, only its actual predecessor is eligible, even if the history is empty.
  const previous = db.prepare(`SELECT p.id,p.period,p.version,p.draftId FROM published_reports p
    JOIN drafts d ON d.id=:draft
    ${
      hasTable(db, 'research_packets')
        ? `LEFT JOIN research_packets f ON f.job_key=d.job_key
    WHERE (f.packet IS NULL OR EXISTS (SELECT 1 FROM json_each(f.packet,'$.history') h
      WHERE json_extract(h.value,'$.id')=p.id AND json_extract(h.value,'$.version')=p.version)) AND`
        : 'WHERE'
    }
    p.kind=:kind AND p.period=:period AND p.publishedAt<=d.cutoff AND p.cutoff<d.cutoff
    ORDER BY p.version DESC LIMIT 1`)
  function allocations(kind: Report['kind'], blocks: Block[]) {
    return blocks.filter((b) => b.kind === 'allocation').map((b) => view(kind, b))
  }

  return (row: Entry) => {
    const { id, kind, period, title, cutoff, publishedAt, version } = row
    if (version === null) reservations ??= new Map(reservedRows(db, asOf, only).map((r) => [String(r.id), r]))
    const reserved = version === null ? reservations?.get(id) : null
    const draft = Number(version === null ? reserved?.draftId : published.get(id, version, asOf)?.draftId)
    if (!Number.isSafeInteger(draft)) throw Error('missing_visible_draft')
    const { changes, eventFamily } = details.get(draft) as Pick<ReaderItem, 'changes' | 'eventFamily'>
    const suspended = !!(pending && eventFamily && pending.get({ draft, family: eventFamily, period, at: asOf }))
    const blocks = parts.all(draft) as Block[]
    const current = allocations(kind, blocks)
    const update = decision && decision.get(draft)
    const prior =
      current.length && (kind === 'monthly' || kind === 'quarterly')
        ? previous.get({ draft, kind, period: shift(period, -1) })
        : null
    const item: ReaderItem = {
      id,
      kind,
      period,
      title,
      cutoff,
      publishedAt,
      version,
      changes,
      ...(update && {
        revision: {
          mode: update.mode as 'partial' | 'full',
          changed: !!update.changed,
          headings: [
            ...(update.mode === 'full' ? sections(kind) : JSON.parse(String(update.headings))),
            '本期引用数据',
            '出处、日程与资料限制',
          ],
        },
      }),
      eventFamily,
      suspended,
      warning: row.warning ?? null,
      findings: reserved ? JSON.parse(String(reserved.findings)).findings : null,
      availableAt: publishedAt ?? String(row.availableAt),
      summary: blocks
        .filter((b) => b.kind === 'summary')
        .map((b) => split(kind, b).text)
        .join('\n'),
      topics: [...new Set(topics.all(draft).flatMap((t) => [String(t.economy), String(t.dimension)]))],
      allocations: current,
      previous: prior
        ? {
            id: String(prior.id),
            period: String(prior.period),
            version: Number(prior.version),
            allocations: allocations(kind, parts.all(prior.draftId) as Block[]),
          }
        : null,
    }
    return { item, draft }
  }
}

export function readerIndex(db: DatabaseSync, asOf: string): ReaderItem[] {
  const project = projection(db, asOf)
  return (listReports(db, asOf) as Entry[]).map((entry) => project(entry).item).filter((item) => !item.suspended)
}

export function readerViews(db: DatabaseSync, asOf: string): ReaderItem[] {
  const project = projection(db, asOf)
  const rows = db
    .prepare(
      `SELECT p.* FROM published_reports p WHERE publishedAt<=?
    AND EXISTS (SELECT 1 FROM parts WHERE draft_id=p.draftId AND kind='allocation')
    ORDER BY publishedAt DESC, id, version DESC`,
    )
    .all(asOf)
  // Enrich the archive only. The original report, its frozen history and
  // every read before the follow-up was published stay exactly as written.
  const checks = db.prepare(`SELECT a.position,p.publishedAt,p.period,p.version,s.content,
    data.url AS macroUrl,fx.url AS marketUrl,x.period AS start,x.value AS first,y.period AS end,y.value AS last
    FROM allocation_checks a JOIN published_reports p ON p.draftId=a.checked_draft
    JOIN parts s ON s.draft_id=p.draftId AND s.position=a.checked_position
    LEFT JOIN observations m ON m.id=a.macro_id LEFT JOIN releases data ON data.id=m.release_id
    LEFT JOIN observations x ON x.id=a.market_from LEFT JOIN observations y ON y.id=a.market_to
    LEFT JOIN releases fx ON fx.id=x.release_id
    WHERE a.base_draft=? AND p.publishedAt<=? ORDER BY p.publishedAt,p.version`)
  const approved = rows.map((row) => {
    const { item, draft } = project(row as Entry)
    for (const c of checks.all(draft, asOf)) {
      const view = item.allocations.find((a) => a.position === c.position)
      if (!view) continue
      view.verifiedAt = String(c.publishedAt)
      if (c.macroUrl) {
        view.outcome = c.period + ' 第 ' + c.version + ' 版 · ' + validationText(String(c.content))
        view.outcomeUrl = sourceLink(String(c.macroUrl))
      }
      if (c.marketUrl) {
        const pct = ((Number(c.last) / Number(c.first) - 1) * 100).toFixed(2)
        view.performance =
          '欧洲央行 EUR/USD 参考汇率从 ' +
          c.start +
          ' 的 ' +
          c.first +
          ' 到 ' +
          c.end +
          ' 的 ' +
          c.last +
          '，区间变化 ' +
          pct +
          '%。'
        view.performanceUrl = sourceLink(String(c.marketUrl))
      }
    }
    return item
  })
  const notes = reservedRows(db, asOf)
    .map(
      (row) =>
        project({ ...row, version: null, publishedAt: null, warning: reviewWarning(row.verdict) } as Entry).item,
    )
    .filter((item) => item.allocations.length)
  return [...approved, ...notes]
    .filter((r) => !r.suspended)
    .sort((a, b) => b.availableAt.localeCompare(a.availableAt))
}

// Poll only the identity and change note, never a second copy of the article.
// A third-review note isn't a numbered edition and can supersede the displayed entry.
export function readerUpdate(db: DatabaseSync, id: string, asOf: string) {
  const reservation = reservedRows(db, asOf, id)[0]
  const latest = reservation
    ? { ...reservation, version: null, publishedAt: null, warning: reviewWarning(reservation.verdict) }
    : db
        .prepare('SELECT * FROM published_reports WHERE id=? AND publishedAt<=? ORDER BY version DESC LIMIT 1')
        .get(id, asOf)
  if (!latest) return null
  const { item } = projection(db, asOf, id)(latest as Entry)
  const task = listEditions(db, asOf, id).find((e) => !e.superseded)
  const progress: { state: string; overdue: boolean; headings?: string[] } | null =
    task && task.cutoff >= item.cutoff && !['published', 'with_reservations'].includes(task.state)
      ? { state: task.state, overdue: task.overdue }
      : null
  if (progress && task && hasTable(db, 'report_revisions')) {
    const plan = db.prepare('SELECT headings FROM report_revisions WHERE job_key=?').get(task.jobKey)
    if (plan) progress.headings = JSON.parse(String(plan.headings))
  }
  return {
    suspended: item.suspended,
    progress,
    latest: item.suspended
      ? null
      : {
          id,
          version: item.version,
          availableAt: item.availableAt,
          changes: item.warning ? null : item.changes,
          warning: item.warning,
        },
  }
}

export function readerReport(
  db: DatabaseSync,
  id: string,
  version: number | undefined,
  asOf: string,
): ReaderReport | null {
  const report = readReport(db, id, version, asOf)
  if (!report) return null
  const row = report as unknown as Entry & Pick<ReaderReport, 'author' | 'reviewer' | 'reviewedAt' | 'original'>
  const { item, draft } = projection(db, asOf, id)(row)
  // A correction pauses the commentary. Its published historical edition
  // remains addressable only via an explicit version, marked as suspended.
  if (item.suspended && version === undefined) return null
  const versions = db
    .prepare(
      `SELECT version,title,changes,publishedAt,cutoff FROM published_reports
    WHERE id=? AND publishedAt<=? ORDER BY version`,
    )
    .all(id, asOf) as ReaderReport['versions']
  const info = db
    .prepare(
      `SELECT DISTINCT o.id,i.economy,i.dimension,r.period AS releasePeriod,r.released_at AS releasedAt
    FROM citations c JOIN observations o ON o.id=c.observation_id JOIN releases r ON r.id=o.release_id
    JOIN indicators i ON i.id=o.indicator_id AND i.valid_from=o.valid_from WHERE c.draft_id=?`,
    )
    .all(draft)
  const extra = new Map(info.map((r) => [r.id, r]))
  const parts = report.parts.map((block) => ({
    ...split(item.kind, block),
    evidence: block.evidence.map((raw) => {
      const {
        observationId,
        indicatorId,
        name,
        period,
        scope,
        basis,
        unit,
        value,
        previous,
        before,
        revision,
        deltaUnit,
        vintage,
        releasedAt,
        knownAt,
        timing,
        source,
        url,
        locator,
        usage,
      } = raw as ReaderFact
      const release = extra.get(observationId)!
      return {
        observationId,
        indicatorId,
        name,
        period,
        scope,
        basis,
        unit,
        value,
        previous,
        before,
        vintage,
        knownAt,
        source,
        url: url ? sourceLink(url) : null,
        locator,
        usage,
        timing: timing ?? null,
        revision: revision ?? null,
        deltaUnit: deltaUnit ?? null,
        economy: String(release.economy),
        dimension: String(release.dimension),
        releasePeriod: String(release.releasePeriod),
        releasedAt: releasedAt ?? (release.releasedAt as string | null),
      }
    }),
  }))
  const { author, reviewer, reviewedAt, original } = row
  const url = original && sourceLink(original.url)
  return {
    ...item,
    parts,
    author,
    reviewer,
    reviewedAt,
    versions,
    original: original && url ? { source: original.source, title: original.title, url } : null,
  }
}
