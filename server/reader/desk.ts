import type { DatabaseSync } from 'node:sqlite'
import { catalog } from '../collection/catalog.ts'
import { providers } from '../collection/commercial/types.ts'
import { residentStatus } from '../collection/residentStatus.ts'
import { listEditions } from '../monitor/editions.ts'
import { listFlashes } from '../monitor/flashes.ts'
import { agenda, monitorStatus, readEvent } from '../monitor/reading.ts'
import type { FlashFact } from '../monitor/signals.ts'
import { readerIndex, readerReport } from './reports.ts'
import { readerMarkets, sourceLink } from './markets.ts'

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
  return definition.name.startsWith(definition.economy) ? definition.name : definition.economy + definition.name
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
  const hasConflict = (row: { family: string; period: string }) => conflicts.has(row.family + '/' + row.period)
  const flashes = (listFlashes(db, asOf) as Flash[]).map((flash) => {
    const entry = events.get(flash.href)
    events.delete(flash.href)
    const work = editions.get(flash.jobKey)
    return {
      family: flash.family,
      period: flash.period,
      level: flash.level,
      time: flash.publishedAt,
      state: hasConflict(flash) ? 'source_conflict' : (work?.state ?? 'queued'),
      overdue: work?.overdue ?? false,
      name: eventName(flash.family, flash),
      flash: true,
      date: null,
      zone: null,
      status: entry?.status ?? null,
    }
  })
  return [
    ...flashes,
    ...Array.from(events.values(), (row) => ({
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

export function eventPage(db: DatabaseSync, family: string, period: string, asOf: string) {
  const event = readEvent(db, family, period, asOf)
  if (!event) return null
  const { flash, research, status, calendar, schedule } = event
  return {
    name: eventName(family, flash),
    family,
    period,
    flash: flash && publicFlash(flash),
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
    reports: reports.filter((r, i) => i < 12 || ['weekly', 'monthly', 'quarterly'].includes(r.kind)).slice(0, 18),
    latest: latest ? readerReport(db, latest.id, latest.version ?? undefined, asOf) : null,
    markets: readerMarkets(db, asOf),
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
