import type { DatabaseSync } from 'node:sqlite'
import { catalog } from '../collection/catalog.ts'
import { localDate } from '../collection/csv.ts'
import { providers } from '../collection/commercial/types.ts'
import { residentStatus } from '../collection/residentStatus.ts'
import { listEditions } from '../monitor/editions.ts'
import { listFlashes } from '../monitor/flashes.ts'
import { agenda, monitorStatus, readEvent } from '../monitor/reading.ts'
import type { FlashFact } from '../monitor/signals.ts'
import { readerIndex, readerReport } from './reports.ts'
import { readerMarkets, readerSeries, sourceLink } from './markets.ts'

type Flash = Omit<ReturnType<typeof listFlashes>[number], 'content'> & {
  content: {
    facts?: FlashFact[]
    url: string
    title?: string
    source: string
    usage?: string
    impact?: string
    missingIndicators?: string[]
  }
}

function eventName(family: string, flash?: Flash | null) {
  const definition = catalog.find((i) => i.family === family)
  const labels: Record<string, string> = {
    'US-FED': '美联储资产负债表',
    'US-CPI': '美国消费者价格指数',
    'US-NFP': '美国非农就业报告',
    'CN-AFRE': '中国社会融资规模',
    'JP-GDP': '日本国内生产总值',
    'EA-HICP': '欧元区调和消费者价格指数',
    'CN-PMI': '中国官方制造业 PMI',
  }
  if (flash?.content.title) return flash.content.title
  if (Object.hasOwn(labels, family)) return labels[family]
  if (!definition) return family
  return definition.name.startsWith(definition.economy)
    ? definition.name
    : definition.economy + definition.name
}

export function calendar(db: DatabaseSync, asOf: string) {
  const schedule = agenda(db, asOf)
  const events = new Map(schedule.map((row) => [row.href, row]))
  const editions = new Map(listEditions(db, asOf).map((row) => [row.jobKey, row]))
  const conflicts = new Set(
    db
      .prepare(
        `SELECT r.family, r.period FROM monitor_decisions m
    JOIN releases r ON r.id=m.release_id WHERE m.reason='source_conflict' AND m.checked_at<=:at
    AND NOT EXISTS (SELECT 1 FROM event_flashes f WHERE f.family=r.family AND f.period=r.period
      AND f.published_at<=:at AND f.verified_at>m.checked_at)`,
      )
      .all({ at: asOf })
      .map((r) => r.family + '/' + r.period),
  )
  const hasConflict = (row: { family: string; period: string }) =>
    conflicts.has(row.family + '/' + row.period)
  const flashes = (listFlashes(db, asOf) as Flash[]).map((flash) => {
    const entry = events.get(flash.href)
    events.delete(flash.href)
    const work = editions.get(flash.jobKey)
    const conflict = hasConflict(flash)
    const fact = !conflict && flash.content.facts?.find((f) => !f.scope && f.period === flash.period)
    return {
      family: flash.family,
      period: flash.period,
      level: flash.level,
      time: flash.publishedAt,
      state: conflict ? 'source_conflict' : (work?.state ?? 'queued'),
      overdue: work?.overdue ?? false,
      name: eventName(flash.family, flash),
      flash: true,
      date: null,
      zone: null,
      status: entry?.status ?? null,
      attribution: null,
      reading: fact ? { name: fact.name, basis: fact.basis, value: fact.value, unit: fact.unit } : null,
    }
  })
  // The monitoring queue orders by first check. A discovery window (e.g.
  // PBC) is not a publication date and must not interrupt the dated agenda.
  const day = (r: (typeof schedule)[number]) =>
    r.plannedAt ? localDate('Asia/Shanghai', r.plannedAt) : (r.date ?? '9999-99-99')
  const plans = [...events.values()].sort(
    (a, b) => day(a).localeCompare(day(b)) || (a.plannedAt ?? 'Z').localeCompare(b.plannedAt ?? 'Z'),
  )
  return [
    ...flashes,
    ...plans.map((row) => ({
      family: row.family,
      period: row.period,
      level: catalog.find((i) => i.family === row.family)?.level ?? null,
      time: row.plannedAt,
      state: hasConflict(row) ? 'source_conflict' : row.state,
      overdue: row.overdue,
      name: eventName(row.family),
      flash: false,
      date: row.date,
      zone: row.zone,
      status: row.status,
      attribution: row.attribution ?? null,
      reading: null,
    })),
  ]
}

function publicFlash(row: Flash) {
  const { family, period, level, version, publishedAt, releasedAt, verifiedAt, firstSeenAt, content } = row
  const { title, source, impact, usage, url, missingIndicators, facts } = content
  return {
    family,
    period,
    level,
    version,
    publishedAt,
    releasedAt,
    verifiedAt,
    firstSeenAt,
    content: {
      title,
      source,
      impact,
      usage,
      url: sourceLink(url),
      missingIndicators,
      missingIndicatorNames: missingIndicators?.map((id) => catalog.find((i) => i.id === id)?.name ?? id),
      facts:
        facts?.map(
          ({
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
            surprise,
            consensus,
          }) => ({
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
            surprise,
            consensus: consensus && {
              value: consensus.value,
              organization: consensus.organization,
              url: sourceLink(consensus.url),
              capturedAt: consensus.capturedAt,
            },
          }),
        ) ?? [],
    },
  }
}

// Keep the monthly stock and year-to-quarter release separate. Reference
// values are earlier observations, never a proxy for this event's actual.
function priorReadings(db: DatabaseSync, family: string, period: string, asOf: string) {
  const frequencies = period.includes('Q')
    ? ['季', '随更新']
    : period.length === 7
      ? ['月']
      : ['日', '周', '会议', '事件', '操作日']
  return catalog
    .filter((i) => i.family === family && frequencies.includes(i.frequency))
    .flatMap(({ id }) => {
      const series = readerSeries(db, id, asOf)
      if (!series) return []
      const { name, basis, unit } = series.indicator
      const earlier = series.points.filter(
        (p) => p.period < period && !p.scope && (!p.selected || p.selected.releasePeriod < period),
      )
      const latest = earlier.at(-1)
      // Do not bridge a change of basis, mix scopes, or backfill a withdrawn value.
      const start = earlier.findLastIndex((p) => p.basis !== latest?.basis) + 1
      const points = earlier
        .slice(start)
        .slice(-24)
        .map((p) => ({
          period: p.period,
          value: p.value,
          reason: p.reason,
          url: p.selected?.url ?? null,
          source: p.selected?.source ?? null,
          vintage: p.selected?.vintage ?? null,
        }))
      return [
        {
          id,
          name,
          basis: latest?.basis ?? basis,
          unit,
          points,
          reason: series.reason ?? (points.length ? null : '暂无同口径历史数据'),
          usage: latest?.selected?.usage ?? null,
        },
      ]
    })
}

export function eventPage(db: DatabaseSync, family: string, period: string, asOf: string) {
  const event = readEvent(db, family, period, asOf)
  if (!event) return null
  const { flash, research, status, calendar, schedule } = event
  return {
    name: eventName(family, flash),
    family,
    period,
    flash: flash && publicFlash(flash),
    history: flash ? [] : priorReadings(db, family, period, asOf),
    timeline: event.timeline.map(publicFlash),
    status,
    calendar,
    schedule,
    research,
    analysis:
      event.analysis && research
        ? readerReport(db, research.report.id, research.publishedVersion ?? undefined, asOf)
        : null,
  }
}

export function frontPage(db: DatabaseSync, asOf: string) {
  const reports = readerIndex(db, asOf)
  const latest = reports[0]
  const edition = listEditions(db, asOf).find((e) => e.report.kind === 'daily' && !e.superseded)
  return {
    reports: reports
      .filter((r, i) => i < 12 || ['weekly', 'monthly', 'quarterly'].includes(r.kind))
      .slice(0, 18),
    latest: latest ? readerReport(db, latest.id, latest.version ?? undefined, asOf) : null,
    markets: readerMarkets(db, asOf, true),
    calendar: calendar(db, asOf),
    edition: edition ?? null,
    lastDaily: reports.find((r) => r.kind === 'daily') ?? null,
  }
}

export function operations(db: DatabaseSync, asOf: string) {
  const resident = residentStatus(db, new Date(asOf))
  const monitor = monitorStatus(db, asOf)
  const recent = db.prepare(`SELECT provider, received_at AS at, outcome FROM commercial_receipts
    WHERE provider=? AND received_at<=? ORDER BY received_at DESC,id DESC LIMIT 1`)
  const success = db.prepare(`SELECT max(received_at) AS at FROM commercial_receipts
    WHERE provider=? AND received_at<=? AND outcome='ok'`)
  const channels = providers.map((provider) => {
    const receipt = recent.get(provider, asOf)
    return {
      provider,
      outcome: receipt?.outcome as string | undefined,
      at: receipt?.at as string | undefined,
      lastSuccess: success.get(provider, asOf)?.at as string | null,
    }
  })
  const lastSuccess = db
    .prepare("SELECT max(completed_at) AS at FROM collection_runs WHERE status='ok' AND completed_at<=?")
    .get(asOf)?.at as string | null
  return {
    channels,
    lastSuccess,
    state: resident.state,
    alerts: resident.alerts,
    heartbeat: resident.heartbeatAt ?? null,
    runs: resident.results ?? [],
    through: String('throughAt' in monitor ? monitor.throughAt : ''),
    warnings: monitor.alerts,
    jobs: listEditions(db, asOf).filter((row) => !row.superseded),
    next: monitor.upcoming,
  }
}
