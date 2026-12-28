import type { DatabaseSync } from 'node:sqlite'
import { Cron } from 'croner'
import { blsCalendar } from '../collection/blsCalendar.ts'
import { localDate } from '../collection/csv.ts'
import { fedArchiveDate, fedEarliest } from '../collection/fed.ts'
import { jpGdpPlan } from '../collection/jpGdp.ts'
import { pmiPlannedAt } from '../collection/nbs.ts'
import { dailyPlan, schedules, shift } from '../collection/schedule.ts'
import type { CalendarEntry, CalendarInput } from './calendar.ts'

type Plan = CalendarInput & { origin: Exclude<CalendarEntry['origin'],'manual'> }
const beijing = 'Asia/Shanghai'
const nbs = 'https://www.stats.gov.cn/xw/tjxw/tzgg/202512/t20251224_1962137.html'
const pbc = 'https://www.pbc.gov.cn/diaochatongjisi/116219/116225/'
const pbcCheck = new Cron(schedules.find(s => s.feeds.includes('pbc'))!.time, { timezone: beijing })

// Read only timestamps from the already checked US and China calendar captures.
// An empty forecast is still a calendar receipt. No survey, secondary feed or numeric fields here.
function windTimes(db: DatabaseSync, now: string) {
  const rows = db.prepare(`WITH evidence AS (
    SELECT family,period,indicator_id,series,planned_at,captured_at,status IN ('observed','empty') AS usable
      FROM forecast_receipts WHERE source_id='wind' AND captured_at<=:now
    UNION ALL
    SELECT family,period,indicator_id,series,planned_at,captured_at,1 FROM forecasts
      WHERE source_id='wind' AND kind='vendor' AND captured_at<=:now),
    ranked AS (SELECT *, rank() OVER(PARTITION BY family,period,indicator_id,series ORDER BY captured_at DESC) AS n
      FROM evidence)
    SELECT family,period,min(planned_at) AS at FROM ranked WHERE n=1 GROUP BY family,period
    HAVING min(usable)=1 AND min(planned_at)=max(planned_at)`).all({ now })
  return new Map(rows.map(row => [row.family + '/' + row.period, row.at]))
}

// On first use import the issuer's current day and upcoming dated releases.
// Thereafter the database retains missed windows, even across month and year changes.
export function calendarPlans(db: DatabaseSync, now: string) {
  const plans: Plan[] = []
  const wind = windTimes(db, now)
  const today = localDate(beijing, now)
  const usDay = localDate('America/New_York', now)
  const jpDay = localDate('Asia/Tokyo', now)
  function dated(family: string, period: string, zone: string, date: string, at: string | null,
    source: string, status: CalendarInput['status'] = 'scheduled') {
    const time = at && new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: zone })
      .format(new Date(at))
    // Wind is the primary calendar when aligned. Keep the issuing agency as independent evidence.
    // A discrepancy never overrides its embargo. All actual checks use the original source collector.
    const origin = at && wind.get(family + '/' + period) === at ? 'wind' : 'official'
    plans.push({ family, period, zone, date, time, source, observedAt: now, status, origin })
  }
  for (const b of blsCalendar) {
    if (b.date >= usDay) dated(b.family, b.period, b.zone, b.date, b.plannedAt,
      b.timeSource ?? b.source, b.date === b.originalDate ? 'scheduled' : 'rescheduled')
  }
  for (let month = 1; month <= 12; month++) {
    const period = '2026-' + String(month).padStart(2,'0')
    const at = pmiPlannedAt(period)
    if (at && at.slice(0,10) >= today) dated('CN-PMI', period, beijing, at.slice(0,10), at, nbs,
      at.startsWith(period) ? 'scheduled' : 'rescheduled')
  }
  const wed = '2026-12-23'
  const shifted = fedArchiveDate(wed)
  if (shifted >= usDay) dated('US-FED', wed, 'America/New_York', shifted, fedEarliest(wed),
    'https://www.federalreserve.gov/newsevents/2026-december.htm', 'holiday')

  // ESRI's quarterly calendar is finite. Do not extend it by estimating next year's dates.
  for (const quarter of [1,2,3,4]) {
    const period = '2026-Q' + quarter
    const at = jpGdpPlan(period, 'first')
    const date = at && localDate('Asia/Tokyo', at)
    if (date && date >= jpDay) dated('JP-GDP', period, 'Asia/Tokyo', date, at,
      'https://www.esri.cao.go.jp/en/sna/data/sokuhou/files/2026/' +
      (quarter === 4 ? 'qe263_2/pdf/gaiyou2632_e.pdf#page=18' : 'toukei_2026.html'))
  }

  // Inherit the existing first check in the PBC discovery window, not a publication date.
  // The stock and the year-to-quarter total have different periods and different collectors.
  for (const month of [today.slice(0,7), shift(today.slice(0,7), 1)]) {
    if (today > month + '-23') continue
    const start = pbcCheck.nextRun(new Date(month + '-08T00:00:00+08:00'))!
    for (const task of dailyPlan(start)) {
      if (task.feed !== 'pbc' && task.feed !== 'cn-afre-ytd') continue
      plans.push({ family: 'CN-AFRE', period: task.target, date: null, time: null, zone: beijing,
        source: pbc, checkFrom: start.toISOString(), observedAt: now, origin: 'window' })
    }
  }
  return plans
}
