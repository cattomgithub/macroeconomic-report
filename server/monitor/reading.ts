import type { DatabaseSync } from 'node:sqlite'
import { dataset } from '../db.ts'
import { clock } from '../collection/residentPlan.ts'
import { instant } from '../data/store.ts'
import { calendarHistory, listCalendar, type CalendarEntry } from './calendar.ts'
import { calendarState } from './checks.ts'
import { eventLink, eventProgress, listFlashes } from './flashes.ts'
import { listEditions, planEditions } from './editions.ts'
import { bulletinStatus } from './incidents.ts'

export function agenda(db: DatabaseSync, asOf: string) {
  const profile = clock(db)?.profile ?? 'offline'
  const tasks = new Map(listEditions(db, asOf).filter(r => r.level && !r.superseded)
    .map(r => [eventLink(r.report.eventFamily!, r.report.period), r]))
  const recorded = db.prepare(`SELECT outcome FROM monitor_decisions m JOIN releases r ON m.release_id=r.id
    WHERE r.family=? AND r.period=? AND m.checked_at<=? ORDER BY m.checked_at DESC,r.id DESC LIMIT 1`)
  const probe = db.prepare(`SELECT t.due_at AS dueAt, r.status,r.completed_at AS completedAt FROM calendar_checks c
    JOIN resident_tasks t ON t.job_key=c.job_key
    LEFT JOIN collection_runs r ON r.job_key=t.job_key AND r.completed_at<=:at
    WHERE c.calendar_id=:id AND c.created_at<=:at ORDER BY c.created_at DESC,r.attempt DESC LIMIT 1`)
  return listCalendar(db, asOf).map((entry: CalendarEntry) => {
    const href = eventLink(entry.family, entry.period)
    const work = tasks.get(href)
    const assessment = recorded.get(entry.family, entry.period, asOf)
    const last = probe.get({ id: entry.id, at: asOf })
    const state = work?.state ?? (assessment?.outcome === 'recorded' ? 'recorded' : calendarState(entry, asOf, profile))
    return { ...entry, href, state, overdue: work?.overdue ?? false, lastCheck: last ?
      { ...last, dueAt: new Date(Number(last.dueAt)).toISOString() } : null }
  })
}

export function readEvent(db: DatabaseSync, family: string, period: string, asOf: string) {
  const schedule = calendarHistory(db, family, period, asOf)
  const result = eventProgress(db, family, period, asOf)
  if (!schedule.length && !result.flash && !result.checks.length && !result.sources.length) return
  const latest = schedule.at(-1)
  const status = result.status === 'awaiting_original' && latest
    ? calendarState(latest, asOf, clock(db)?.profile ?? 'offline') : result.status
  return { ...result, status, schedule, calendar: latest ?? null }
}

export function monitorStatus(db: DatabaseSync, asOf = new Date().toISOString()) {
  const now = Date.parse(instant(asOf))
  const state = db.prepare(`SELECT started_at AS startedAt,through_at AS throughAt,last_failure AS lastFailure
    FROM monitor_state WHERE id=1`).get()
  const editions = listEditions(db, asOf)
  const calendar = agenda(db, asOf)
  const next = planEditions(asOf, new Date(now + 100 * 86_400_000).toISOString())
  const flashes = listFlashes(db, asOf)
  const alerts = []
  if (!state) alerts.push('not_started')
  else if (dataset(db) === 'live' && (state.lastFailure || now - Date.parse(String(state.throughAt)) > 90_000)) alerts.push('monitor_late')
  const pending = db.prepare(`SELECT count(*) n FROM monitor_inputs i LEFT JOIN monitor_decisions d
    ON d.release_id=i.release_id WHERE d.release_id IS NULL`).get()!.n
  const bulletins = bulletinStatus(db)
  if (clock(db)?.profile === 'public' && state && bulletins.some(b =>
    !b.paused && now - Date.parse(b.nextAt ?? String(state.startedAt)) > 90_000)) alerts.push('bulletin_late')
  if (bulletins.some(b => b.errorCode)) alerts.push('bulletin_unavailable')
  if (bulletins.some(b => b.gapBefore)) alerts.push('bulletin_gap')
  if (bulletins.some(b => b.paused)) alerts.push('bulletin_paused')
  return {
    dataset: dataset(db), asOf, ...state, alerts, pending, bulletins, calibration: 'trial',
    calendar: { entries: calendar.length, next: calendar.filter(r => r.state === 'scheduled').slice(0, 5)
      .map(({ family,period,precision,plannedAt,checkAt,origin }) => ({ family,period,precision,plannedAt,checkAt,origin })) },
    recentFlashes: flashes.slice(0, 10).map(({ content, ...r }) => r),
    research: { queued: editions.filter(r => r.state === 'queued').length,
      overdue: editions.filter(r => !r.publishedAt && r.overdue).length, recent: editions.slice(0, 10) },
    upcoming: next.filter((item, i) => next.findIndex(n => n.report.kind === item.report.kind) === i),
  }
}
