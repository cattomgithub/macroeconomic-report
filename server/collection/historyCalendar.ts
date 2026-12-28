import { validPeriod } from '../data/store.ts'

// Local observation dates, not publication timestamps. Explicit closures only
// within reviewed calendar years. Sources: docs/phase-3/history-calendar.md.
type Status = 'expected' | 'closed' | 'unknown'

function closures(years: Record<number, string>) {
  return new Set(Object.entries(years).flatMap(([year, days]) =>
    days.split(' ').map(day => year + '-' + day)))
}

// SIFMA US government securities. A shortened trading day can still have
// both Treasury curves, including the 2025-01-09 national day of mourning.
const usClosuresThrough2026 = {
  2022: '01-17 02-21 04-15 05-30 06-20 07-04 09-05 10-10 11-11 11-24 12-26',
  2023: '01-02 01-16 02-20 05-29 06-19 07-04 09-04 10-09 11-23 12-25',
  2024: '01-01 01-15 02-19 03-29 05-27 06-19 07-04 09-02 10-14 11-11 11-28 12-25',
  2025: '01-01 01-20 02-17 04-18 05-26 06-19 07-04 09-01 10-13 11-11 11-27 12-25',
  2026: '01-01 01-19 02-16 05-25 06-19 07-03 09-07 10-12 11-11 11-26 12-25',
}
const treasury = closures({
  ...usClosuresThrough2026,
  2027: '01-01 01-18 02-15 03-26 05-31 06-18 07-05 09-06 10-11 11-11 11-25 12-24',
})

// The NY Fed explicitly skipped two early-close Good Fridays. For 2027
// use the Desk's business-day rule and the NY Fed's own holiday schedule.
const reverseRepo = closures({
  ...usClosuresThrough2026,
  2023: usClosuresThrough2026[2023] + ' 04-07',
  2026: usClosuresThrough2026[2026] + ' 04-03',
  2027: '01-01 01-18 02-15 05-31 07-05 09-06 10-11 11-11 11-25',
})
// SIFMA recommends full closure on these Fed business days. Await the
// Desk's operating notices instead of inferring a skipped RRP operation.
const unconfirmedRepo = closures({ 2027: '03-26 06-18 12-24' })

// TARGET closing dates govern ECB reference rates for both currencies.
const target = closures({
  2022: '01-01 04-15 04-18 05-01 12-25 12-26',
  2023: '01-01 04-07 04-10 05-01 12-25 12-26',
  2024: '01-01 03-29 04-01 05-01 12-25 12-26',
  2025: '01-01 04-18 04-21 05-01 12-25 12-26',
  2026: '01-01 04-03 04-06 05-01 12-25 12-26',
  2027: '01-01 03-26 03-29 05-01 12-25 12-26',
})

// SWEA 100 publishes both international yields by Swedish banking day.
// A day off here says nothing about trading in Frankfurt or Paris.
const swea = closures({
  2024: '01-01 03-29 04-01 05-01 05-09 06-06 06-21 12-24 12-25 12-26 12-31',
  2025: '01-01 01-06 04-18 04-21 05-01 05-29 06-06 06-20 12-24 12-25 12-26 12-31',
  2026: '01-01 01-06 04-03 04-06 05-01 05-14 06-19 12-24 12-25 12-31',
  2027: '01-01 01-06 03-26 03-29 05-06 06-25 12-24 12-31',
})

// MTS Italy cash trading calendar, not its T+2 settlement calendar.
// Empty BMK0200 rows on open days remain gaps, including Ferragosto.
const mts = closures({
  2024: '01-01 03-29 04-01 05-01 12-24 12-25 12-26 12-31',
  2025: '01-01 04-18 04-21 05-01 12-24 12-25 12-26 12-31',
  2026: '01-01 04-03 04-06 05-01 12-24 12-25 12-31',
  2027: '01-01 03-26 03-29 12-24 12-31',
})

// Japanese national and substitute holidays, plus bank closures Dec 31–Jan 3.
// Only weekday exceptions are necessary. Sep 22, 2026 lies between holidays.
const jgb = closures({
  2022: '01-03 01-10 02-11 02-23 03-21 04-29 05-03 05-04 05-05 07-18 08-11 09-19 09-23 10-10 11-03 11-23',
  2023: '01-02 01-03 01-09 02-23 03-21 05-03 05-04 05-05 07-17 08-11 09-18 10-09 11-03 11-23',
  2024: '01-01 01-02 01-03 01-08 02-12 02-23 03-20 04-29 05-03 05-06 07-15 08-12 09-16 09-23 10-14 11-04 12-31',
  2025: '01-01 01-02 01-03 01-13 02-11 02-24 03-20 04-29 05-05 05-06 07-21 08-11 09-15 09-23 10-13 11-03 11-24 12-31',
  2026: '01-01 01-02 01-12 02-11 02-23 03-20 04-29 05-04 05-05 05-06 07-20 08-11 09-21 09-22 09-23 10-12 11-03 11-23 12-31',
  2027: '01-01 01-11 02-11 02-23 03-22 04-29 05-03 05-04 05-05 07-19 08-11 09-20 09-23 10-11 11-03 11-23 12-31',
})

const calendars = new Map([
  ['US-UST', treasury], ['US-TIPS', treasury], ['US-RRP', reverseRepo],
  ['ECB-FX', target], ['JP-JGB', jgb], ['EU-BONDS', swea], ['IT-BONDS', mts],
])
const firstDay = (family: string) => ['EU-BONDS','IT-BONDS'].includes(family) ? '2024-01-01' : '2022-01-01'
const lastDay = '2027-12-31'
const dayMs = 86_400_000

export function calendarDay(family: string, day: string): Status {
  const closed = calendars.get(family)
  if (!closed || !validPeriod(day) || day.length !== 10 ||
      day < firstDay(family) || day > lastDay) return 'unknown'
  if (family === 'US-RRP' && unconfirmedRepo.has(day)) return 'unknown'
  const weekday = new Date(day).getUTCDay()
  return weekday === 0 || weekday === 6 || closed.has(day) ? 'closed' : 'expected'
}

// A scheduled lower bound, never a replacement for actual firstSeenAt.
export function jgbEarliest(day: string): string | null {
  if (calendarDay('JP-JGB', day) !== 'expected') return null
  for (let t = Date.parse(day) + dayMs; ; t += dayMs) {
    const next = new Date(t).toISOString().slice(0,10)
    const status = calendarDay('JP-JGB', next)
    if (status === 'unknown') return null
    if (status === 'expected') return new Date(next + 'T09:30:00+09:00').toISOString()
  }
}

// Dates are ascending and unique. A missing day and an extra holiday
// observation must not cancel each other out in a window count.
export function dailyContinuity(family: string, dates: string[]) {
  if (!calendars.has(family) || !dates.length) return 'observed_only'
  const start = dates[0], end = dates.at(-1)!
  const from = firstDay(family)
  const observed = new Set(dates)
  let unknown = start < from || end > lastDay
  const until = Date.parse(end > lastDay ? lastDay : end)
  for (let t = Date.parse(start < from ? from : start); t <= until; t += dayMs) {
    const day = new Date(t).toISOString().slice(0,10)
    const status = calendarDay(family, day)
    if (status === 'unknown') unknown = true
    else if (observed.has(day) !== (status === 'expected')) return 'incomplete_window'
  }
  return unknown ? 'observed_only' : 'calendar_checked'
}
