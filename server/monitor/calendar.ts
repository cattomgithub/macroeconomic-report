import type { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual } from 'node:util'
import { catalog } from '../collection/catalog.ts'
import { localDate } from '../collection/csv.ts'
import { feedFamilies, quarterly } from '../collection/feeds.ts'
import { calendarDay } from '../collection/historyCalendar.ts'
import type { PublicFeed } from '../collection/schedule.ts'
import { instant, validPeriod } from '../data/store.ts'
import { transaction } from '../db.ts'
import { calendarPlans } from './calendarSources.ts'

export type CalendarInput = {
  family: string, period: string, zone: string, date: string | null, time: string | null,
  source: string, observedAt: string, status?: 'scheduled' | 'rescheduled' | 'holiday' | 'cancelled',
  // A search window is not a release time. Use only when no exact clock time is available.
  checkFrom?: string | null,
}
type Version = Omit<Required<CalendarInput>, 'checkFrom'> & {
  id: number, version: number, origin: 'manual' | 'official' | 'wind' | 'window',
  plannedAt: string | null, checkAt: string | null,
}
export type CalendarEntry = Version & {
  precision: 'date_pending' | 'time_pending' | 'exact', feed: PublicFeed, target: string,
  attribution?: string,
}

function sourceZone(family: string) {
  if (family.startsWith('US-')) return 'America/New_York'
  if (family.startsWith('CN-')) return 'Asia/Shanghai'
  if (family.startsWith('JP-')) return 'Asia/Tokyo'
  if (['EA-RATES','EA-WAGES','ECB-FX'].includes(family)) return 'Europe/Berlin'
  if (family === 'EU-BONDS') return 'Europe/Stockholm'
  if (family === 'IT-BONDS') return 'Europe/Rome'
  return 'Europe/Luxembourg'
}

// Use only the existing collectors. Neither the feed nor a retrieval URL can be specified by a calendar.
const feeds = Object.keys(feedFamilies).filter((key): key is PublicFeed => key !== 'china')
function collector(family: string, period: string) {
  if (!validPeriod(period)) throw Error('invalid_period')
  const feed = feeds.find(key => quarterly(key) === period.includes('Q') && feedFamilies[key].includes(family))
  const frequencies = period.length === 10 ? ['日','事件','操作日','会议','周'] : period.includes('Q') ? ['季','随更新'] : ['月']
  if (!feed || !catalog.some(i => i.family === family && frequencies.includes(i.frequency))
    || (['US-FED','US-TGA'].includes(family) && new Date(period).getUTCDay() !== 3)
    || (family === 'US-CLAIMS' && new Date(period).getUTCDay() !== 6)) throw Error('invalid_calendar_target')
  return { feed, target: period.slice(0,7) }
}

// Try offsets on both sides of the source's clock change and require a unique round trip.
// A spring gap and an autumn fold must both be resolved by the publisher, never by the host timezone.
function utc(zone: string, date: string, time: string) {
  if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw Error('invalid_calendar_time')
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'longOffset' })
  function offset(at: number) {
    return clock.formatToParts(at).find(p => p.type === 'timeZoneName')!.value.slice(3) || 'Z'
  }
  const wall = date + 'T' + time + ':00'
  const noon = Date.parse(date + 'T12:00:00Z')
  const offsets = new Set([offset(noon - 86_400_000), offset(noon + 86_400_000)])
  const candidates = [...offsets].map(o => Date.parse(wall + o)).filter(t =>
    Number.isFinite(t) && Date.parse(wall + offset(t)) === t)
  if (candidates.length !== 1) throw Error('ambiguous_or_missing_local_time')
  return new Date(candidates[0]).toISOString()
}

function normalize(input: CalendarInput, origin: Version['origin']) {
  const { family, period, zone, date, time, observedAt, status = 'scheduled', source, checkFrom = null } = input
  instant(observedAt)
  collector(family, period)
  if (zone !== sourceZone(family)) throw Error('invalid_calendar_zone')
  if (!['scheduled','rescheduled','holiday','cancelled'].includes(status)
    || (date !== null && (!validPeriod(date) || date.length !== 10)) || (date === null && time !== null)
    || (status !== 'cancelled' && calendarDay(family, period) === 'closed')) throw Error('invalid_calendar_date')
  const url = typeof source === 'string' && URL.parse(source)
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.search ||
    (url.hash && !/^#page=\d+$/.test(url.hash))) throw Error('invalid_calendar_source')
  if (checkFrom !== null && (time !== null || status === 'cancelled'
    || localDate(zone, instant(checkFrom)) < (date ?? ''))) throw Error('invalid_calendar_window')
  const plannedAt = date !== null && time !== null ? utc(zone, date, time) : null
  const checkAt = status === 'cancelled' ? null : plannedAt ?? checkFrom
  return { family, period, zone, date, time, observedAt, status, source: url.href, origin, plannedAt, checkAt }
}

const projection = `SELECT id, family, period, version, observed_at AS observedAt, origin, source, status, zone,
  local_date AS date, local_time AS time, planned_at AS plannedAt, check_at AS checkAt FROM calendar_versions`
function describe(row: Version): CalendarEntry {
  const precision = !row.date ? 'date_pending' : !row.time ? 'time_pending' : 'exact'
  const attribution = row.origin === 'wind' ? { attribution: '数据来源于 Wind Alice 万得金融数据服务' } : {}
  return { ...row, ...collector(row.family,row.period), precision, ...attribution }
}

function save(db: DatabaseSync, input: CalendarInput, origin: Version['origin']) {
  const { family, period, observedAt } = input
  const latest = db.prepare(projection + ' WHERE family=? AND period=? ORDER BY version DESC LIMIT 1')
    .get(family, period) as Version | undefined
  // An operator's amended schedule (including a cancellation) outranks an older packaged plan.
  if (latest?.origin === 'manual' && origin !== 'manual') return latest
  const values = normalize(input, origin)
  if (latest) {
    const prior = observedAt >= latest.observedAt ? latest : db.prepare(projection +
      ' WHERE family=? AND period=? AND observed_at=?').get(family, period, observedAt) as Version | undefined
    if (prior && isDeepStrictEqual({ ...prior, observedAt }, { id: prior.id, version: prior.version, ...values })) return prior
    if (observedAt <= latest.observedAt) throw Error('conflicting_calendar_revision')
  }
  const version = (latest?.version ?? 0) + 1
  db.prepare('INSERT INTO events(family,period) VALUES (?,?) ON CONFLICT DO NOTHING').run(family,period)
  const result = db.prepare(`INSERT INTO calendar_versions (family,period,version,observed_at,origin,source,
    status,zone,local_date,local_time,planned_at,check_at)
    VALUES (:family,:period,:version,:observedAt,:origin,:source,:status,:zone,:date,:time,:plannedAt,:checkAt)`)
    .run({ ...values, version })
  return { id: Number(result.lastInsertRowid), version, ...values }
}

export function upsertCalendar(db: DatabaseSync, input: CalendarInput) {
  return transaction(db, () => describe(save(db, input, 'manual')))
}

export function syncCalendar(db: DatabaseSync, now: string) {
  return transaction(db, () => {
    const plans = calendarPlans(db, instant(now))
    const count = db.prepare('SELECT count(*) AS n FROM calendar_versions')
    const before = Number(count.get()!.n)
    for (const plan of plans) save(db, plan, plan.origin)
    return Number(count.get()!.n) - before
  })
}

export function calendarHistory(db: DatabaseSync, family: string, period: string, asOf: string) {
  const rows = db.prepare(projection + ' WHERE family=? AND period=? AND observed_at<=? ORDER BY version')
    .all(family, period, instant(asOf)) as Version[]
  return rows.map(describe)
}

export function listCalendar(db: DatabaseSync, asOf: string) {
  const rows = db.prepare(projection + ` AS c WHERE observed_at<=:at AND NOT EXISTS (
    SELECT 1 FROM calendar_versions later WHERE later.family=c.family AND later.period=c.period
      AND later.observed_at>c.observed_at AND later.observed_at<=:at)
    ORDER BY check_at NULLS LAST, family, period`).all({ at: instant(asOf) }) as Version[]
  return rows.map(describe)
}

// No rolling time window. A restart must still see the unresolved release.
// The monitor owns verification, retries and completion for each (family, period).
export function dueChecks(db: DatabaseSync, now: string) {
  return listCalendar(db, now).filter(entry => entry.checkAt !== null && entry.checkAt <= now)
}
