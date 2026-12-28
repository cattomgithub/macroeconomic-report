import type { DatabaseSync } from 'node:sqlite'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { catalog } from '../collection/catalog.ts'
import { localDate } from '../collection/csv.ts'
import { shift } from '../collection/schedule.ts'
import { instant, latestEdition } from '../data/store.ts'
import { releases } from '../data/tables.ts'
import { validFedLead } from '../monitor/bulletins.ts'
import { listCalendar } from '../monitor/calendar.ts'
import { validSanctionsLead } from '../monitor/sanctions.ts'
import { evaluateRelease, type ReleaseDecision } from '../monitor/signals.ts'
import { officialDocument } from '../monitor/signalsEvidence.ts'
import { importantGaps } from '../monitor/revisions.ts'
import { sections } from './templates.ts'
import type { Assignment, Evidence, Revision } from './types.ts'
import type { Part } from '../reports.ts'

type Verified = Extract<ReleaseDecision, { verified: true }>
const day = 86_400_000
const long = (task: Assignment) => ['monthly', 'quarterly'].includes(task.report.kind)

// Project only the required fields. The officialDocument whitelist and the
// dictionary checks in evaluateRelease exclude commercial quotes, archival
// proxies, nowcasts, collector diagnostics and invented indicator definitions.
function project(r: Verified): Evidence['facts'] {
  return r.facts.map(f => {
    const i = catalog.find(i => i.id === f.indicatorId && i.validFrom === f.validFrom)!
    return {
      id: f.observationId, indicator: i.id, economy: i.economy, dimension: i.dimension, name: i.name,
      basis: f.basis, unit: f.unit, period: f.period, scope: f.scope, family: r.family,
      releasePeriod: r.period, vintage: r.vintage, value: f.value, previous: f.previous, before: f.before,
      revision: f.revision, deltaUnit: f.deltaUnit, knownAt: r.knownAt, releasedAt: r.releasedAt,
      firstSeenAt: r.firstSeenAt, zone: r.zone, source: r.source, url: r.url, locator: r.locator, usage: r.usage,
      // A valid publication-time receipt does not imply permission to forward a survey.
      consensusStatus: f.consensus ? 'survey_not_forwarded' : f.consensusStatus,
    }
  })
}

function event(db: DatabaseSync, out: Evidence) {
  const { jobKey, report, cutoff, version } = out.task
  const row = db.prepare(`SELECT f.content, f.released_at, f.first_seen_at, f.release_id, i.url
    FROM event_flashes f LEFT JOIN incident_evidence i ON i.id=f.incident_id
    WHERE f.job_key=? AND f.family=? AND f.period=? AND f.version=? AND f.verified_at=?`)
    .get(jobKey, report.eventFamily, report.period, version, cutoff)
  if (!row) throw Error('invalid_flash_evidence')
  if (row.release_id !== null) {
    const decision = evaluateRelease(db, Number(row.release_id), cutoff)
    if (!decision.verified) throw Error('invalid_flash_evidence')
    out.facts = project(decision)
    if (decision.missingIndicators.length) out.gaps.push('本批次未核实的指标有' + decision.missingIndicators.join('、'))
    return
  }
  const { title, source, url, impact } = JSON.parse(String(row.content))
  const lead = { key: report.eventFamily!.slice(5), period: report.period, url }
  if (!report.eventFamily!.startsWith('NEWS-') || url !== row.url || !(validFedLead(lead) || validSanctionsLead(lead))
    || ![title, source, impact].every(s => typeof s === 'string' && s.trim())) throw Error('invalid_flash_evidence')
  out.announcement = { title, source, url, impact, releasedAt: row.released_at as string | null,
    firstSeenAt: row.first_seen_at as string | null }
}

// Sample each family independently so a busy daily curve cannot crowd
// out every monthly release. Keep the reference period and later evidence
// separate for month/quarter. Rank by statistical date, not import order.
function periodic(db: DatabaseSync, out: Evidence) {
  const { cutoff, startsAt, report } = out.task
  if (!startsAt || instant(startsAt) >= cutoff) throw Error('invalid_research_window')
  const extended = long(out.task)
  const end = report.kind === 'quarterly' ? report.period.slice(0, 5) + String(+report.period[6] * 3).padStart(2, '0')
    : report.period.slice(0, 7)
  const groups = db.prepare(`WITH periods AS (
    SELECT family,period,length(period) AS width, CASE WHEN substr(period,6,1)='Q'
      THEN substr(period,1,5)||printf('%02d',substr(period,7,1)*3) ELSE substr(period,1,7) END AS month
    FROM releases WHERE known_at ${extended ? '>=' : '>'} :start AND known_at<=:end
    GROUP BY family,period
  ), ranked AS (
    SELECT *, row_number() OVER (PARTITION BY family,width,month>:reference ORDER BY period DESC) AS rank
    FROM periods
  ) SELECT family,period FROM ranked WHERE rank<=2 ORDER BY rank,month>:reference,month DESC,period DESC,family`)
    .all({ start: startsAt, end: cutoff, reference: end })
  const batches: Evidence['facts'][] = []
  const blocked = new Set<string>()
  for (const { family, period } of groups) {
    const r = latestEdition(db, String(family), String(period), cutoff)
    if (!r || r.knownAt < startsAt || (!extended && r.knownAt === startsAt) || !officialDocument(r)) continue
    const result = evaluateRelease(db, r.id, cutoff)
    if (!result.verified) {
      blocked.add(r.family + ' ' + r.period + '（' + result.reason + '）')
      continue
    }
    // Retrieval time alone never establishes a new release. Historical
    // backfills are background, even when first observed during this issue.
    const timing = r.releasedAt ? (r.releasedAt < startsAt || (!extended && r.releasedAt === startsAt)
      ? 'background' : 'released') : 'observed'
    batches.push(project(result).map(f => ({ ...f, timing })))
  }
  const priority = { released: 0, observed: 1, background: 2 }
  batches.sort((a,b) => priority[a[0].timing!] - priority[b[0].timing!])
  // Sample across batches before adding more component rows or city scopes.
  const cap = extended ? 100 : 48
  for (let i = 0; i < Math.max(0, ...batches.map(b => b.length)); i++) {
    for (const batch of batches) {
      if (!batch[i]) continue
      if (out.facts.length === cap) {
        out.gaps.push('证据按来源和统计期抽样，未列出的分项及地区不能外推。')
        break
      }
      out.facts.push(batch[i])
    }
    if (out.facts.length === cap) break
  }
  if (out.facts.some(f => f.timing !== 'released'))
    out.gaps.push('仅有采集时间的资料不能认定为本期新发布。早期发布和补录只作背景，市场日表按交易日理解。')
  if (blocked.size) out.gaps.push('需回查原稿，暂不采用' + [...blocked].slice(0, 10).join('、'))
  if (!out.facts.length) out.gaps.push('覆盖期内无可用于本稿的已核实公开观测。')
}

function coverageGaps(out: Evidence) {
  if (long(out.task)) {
    out.missing = importantGaps(out)
    if (out.missing.length) out.gaps.push('本期重要数据待补充或未核实，' +
      [...new Set(out.missing.map(m => catalog.find(i => i.id === m.indicator)!.name))].join('、') + '。')
    for (const economy of ['美国', '中国', '欧元区', '日本']) {
      const missing = ['增长景气', '通胀', '就业与消费', '货币流动性', '财政信用', '外部贸易']
        .filter(d => !out.facts.some(f => f.economy === economy && f.dimension === d))
      if (missing.length) out.gaps.push(economy + '缺少可用证据，以下维度暂不判断，' + missing.join('、'))
    }
  }
}

// Reuse only the evidence frozen for the approved parent, plus the exact
// verified observations identified by the planner. A later trading day or
// an unrelated new publication must not enter an incremental edition.
function supplement(db: DatabaseSync, out: Evidence) {
  const row = db.prepare(`SELECT u.*,p.version,p.title,p.cutoff,p.publishedAt,f.packet
    FROM report_revisions u JOIN published_reports p ON p.draftId=u.base_draft
    JOIN drafts d ON d.id=p.draftId JOIN research_packets f ON f.job_key=d.job_key
    WHERE u.job_key=? AND p.id=? AND p.publishedAt<=?`)
    .get(out.task.jobKey, out.task.report.id, out.task.cutoff)
  if (!row) return false
  const prior: Evidence = JSON.parse(String(row.packet))
  const expected = sections(out.task.report.kind)
  const parts = db.prepare(`SELECT p.kind,p.content,
    (SELECT json_group_array(observation_id) FROM citations c WHERE c.draft_id=p.draft_id AND c.position=p.position) AS ids
    FROM parts p WHERE p.draft_id=? AND position<? ORDER BY position`).all(row.base_draft,expected.length)
    .map(p => ({kind: p.kind as Part['kind'], content:String(p.content), observations:JSON.parse(String(p.ids)) as number[]}))
  if (parts.length!==expected.length || parts.some((p,i) => !p.content.startsWith(expected[i]+'\n') ||
    p.observations.some(id => !prior.facts.some(f => f.id === id)))) throw Error('invalid_revision_parent')
  const revision: Revision = {
    mode: row.mode as Revision['mode'], title:String(row.title), baseVersion:Number(row.version),
    baseCutoff:String(row.cutoff), basePublishedAt:String(row.publishedAt), parts,
    headings:JSON.parse(String(row.headings)), inputs:JSON.parse(String(row.inputs)), replaced: [],
  }
  out.revision = revision
  const old = new Set(revision.inputs.map(i=>i.replaces))
  revision.replaced = prior.facts.filter(f => old.has(f.id))
    .map(({id,indicator,period,basis,unit,value,knownAt,source,url}) =>
      ({id,indicator,period,basis,unit,value,knownAt,source,url}))
  const read = db.prepare('SELECT release_id FROM observations WHERE id=?')
  const checked = new Map<number, Evidence['facts']>()
  for (const {id} of revision.inputs) {
    const release = Number(read.get(id)?.release_id)
    if (!checked.has(release)) {
      const batch = evaluateRelease(db, release, out.task.cutoff)
      if (!batch.verified) throw Error('source_conflict')
      checked.set(release, project(batch))
    }
    const fact = checked.get(release)!.find(f => f.id===id)
    if (!fact || fact.knownAt<=revision.baseCutoff) throw Error('invalid_revision_input')
    out.facts.push({ ...fact, timing: !fact.releasedAt ? 'observed' :
      fact.releasedAt<=revision.baseCutoff ? 'background' : 'released' })
  }
  const cited = new Set(parts.flatMap(p=>p.observations))
  out.facts.push(...prior.facts.filter(f => cited.has(f.id) && !old.has(f.id)))
  out.history = prior.history
  out.gaps.push(...prior.gaps.filter(g=>/采集时间|抽样|上期定稿|事件定稿|回查原稿/.test(g)))
  out.gaps.push('本次仅补入列明的核验资料，其他证据及上期对照沿用原版。')
  return true
}

function history(db: DatabaseSync, out: Evidence) {
  const { report, cutoff, startsAt } = out.task
  // Only the latest approved version at this cutoff. A subsequent flash
  // or source dispute suspends a commentary even if its old URL remains.
  const rows = db.prepare(`WITH candidates AS (
    SELECT p.*, row_number() OVER (PARTITION BY p.id ORDER BY p.version DESC) AS latest
    FROM published_reports p JOIN drafts d ON d.id=p.draftId
    WHERE p.publishedAt<=:cutoff AND p.cutoff<:cutoff AND (
      (p.kind=:kind AND p.period<:period AND p.eventFamily IS :family)
      OR (p.kind='event' AND p.publishedAt>:start AND p.id<>:id))
    AND NOT EXISTS (SELECT 1 FROM event_flashes f WHERE f.family=p.eventFamily AND f.period=p.period
      AND f.job_key<>d.job_key AND f.verified_at>=p.cutoff AND f.verified_at<=:cutoff)
    AND NOT EXISTS (SELECT 1 FROM monitor_decisions m JOIN releases r ON r.id=m.release_id
      WHERE r.family=p.eventFamily AND r.period=p.period AND m.reason='source_conflict'
      AND m.checked_at BETWEEN p.cutoff AND :cutoff)
  ), ranked AS (
    SELECT *, row_number() OVER (PARTITION BY kind ORDER BY period DESC,publishedAt DESC,id) AS rank
    FROM candidates WHERE latest=1
  ) SELECT id,kind,period,version,publishedAt,cutoff,draftId FROM ranked
    WHERE rank<=CASE WHEN kind=:kind THEN 1 ELSE 6 END ORDER BY rank,kind`)
    .all({ kind: report.kind, period: report.period, family: report.eventFamily, cutoff, start: startsAt, id: report.id })
  const orm = drizzle({ client: db })
  for (const row of rows) {
    if (long(out.task) && row.kind === report.kind && row.period !== shift(report.period, -1)) continue
    const citations = db.prepare(`SELECT DISTINCT o.release_id FROM citations c JOIN observations o ON o.id=c.observation_id
      WHERE c.draft_id=?`).all(row.draftId)
    if (citations.some(c => {
      const r = orm.select().from(releases).where(eq(releases.id, Number(c.release_id))).get()
      return !r || !officialDocument(r)
    })) continue
    const parts = db.prepare(`SELECT kind,content FROM parts WHERE draft_id=? AND kind IN ('summary','allocation')
      ORDER BY position`).all(row.draftId)
    const summary = parts.find(p => p.kind === 'summary')
    if (!summary) continue
    out.history.push({ id: String(row.id), version: Number(row.version), period: String(row.period),
      publishedAt: String(row.publishedAt), kind: row.kind as typeof report.kind, cutoff: String(row.cutoff),
      summary: String(summary.content).slice(0, 1200),
      allocations: parts.filter(p => p.kind === 'allocation').slice(0, 5).map(p => String(p.content).slice(0, 600)) })
  }
  if (!out.history.some(h => h.kind === report.kind)) out.gaps.push('截点前无可引用的同类上期定稿，不能虚构上期判断。')
  if (report.kind === 'weekly' && !out.history.some(h => h.kind === 'event')) out.gaps.push('本周未找到可引用的事件定稿。')
}

// The worker persists this single snapshot before calling either CLI.
// Explicit projection prevents passing through lease tokens or job internals.
export function buildEvidence(db: DatabaseSync, assignment: Assignment): Evidence {
  const { report: { kind, id, period, eventFamily }, startsAt, cutoff, targetAt, level, jobKey, version } = assignment
  const task = { report: { kind, id, period, eventFamily }, startsAt, cutoff: instant(cutoff), targetAt, level, jobKey, version }
  const out: Evidence = { task, facts: [], history: [], calendar: [], announcement: null, gaps: [] }
  if (kind === 'event') event(db, out)
  else if (!supplement(db, out)) periodic(db, out)
  coverageGaps(out)
  if (!out.revision) history(db, out)
  const horizon = kind === 'daily' ? new Date(Date.parse(period + 'T23:59:59.999+08:00')).toISOString()
    : new Date(Date.parse(cutoff) + day * (kind === 'weekly' ? 7 : 35)).toISOString()
  // A discovery window is only useful while its specific release is missing.
  // Quarterly AFRE may include March stock, which cannot settle March flow.
  out.calendar = listCalendar(db, cutoff)
    .filter(c => c.plannedAt || !out.facts.some(f => f.family === c.family && f.releasePeriod === c.period))
    .filter(c => c.origin !== 'wind' && c.status !== 'cancelled' && (c.plannedAt
      ? c.plannedAt > cutoff && c.plannedAt <= horizon
      : c.date ? c.date >= localDate(c.zone, cutoff) && c.date <= localDate(c.zone, horizon)
        : c.checkAt && c.checkAt >= (startsAt ?? cutoff) && c.checkAt <= horizon))
    .slice(0, 16).map(({ family, period, plannedAt, date, zone, source }) => ({ family, period, plannedAt, date, zone, source }))
  if (!out.calendar.length) out.gaps.push('观察窗口内无已核实的后续排期，日期待定。')
  out.gaps.push(out.facts.some(f => f.consensusStatus === 'survey_not_forwarded')
    ? '调查快照不在本稿可用材料中，不判断预期差。' : '无可用的事前调查快照，不判断预期差。')
  out.gaps.push(out.facts.some(f => f.dimension === '跨资产')
    ? '市场数据按来源当地交易日区分，未核实精确收盘时点和事件反应窗口，不能将发现时刻当作收盘时间。'
    : '缺少同期市场观测、收盘时间和事件反应窗口，不能据此推断市场表现。')
  return out
}
