import { instant, validPeriod } from '../../data/store.ts'

// IBA holiday calendars distinguish a London auction date from a USD
// settlement date. The latter can roll even when the PM auction takes place.
const holidays = new Map([
  ['2026', ['01-01','04-03','04-06','05-04','05-25','08-31','12-25','12-28']],
  ['2027', ['01-01','03-26','03-29','05-03','05-31','08-30','12-24','12-27','12-28']],
])

export function goldCalendar(day: string, asOf: string) {
  if (!validPeriod(day) || day.length !== 10) throw new Error('invalid_market_day')
  const year = day.slice(0,4)
  const checkedAt = year === '2027' ? '2026-12-28T08:55:08.000Z' : '2026-12-28T08:49:07.000Z'
  const list = holidays.get(year)
  if (instant(asOf) < checkedAt || !list) return { day, status: 'unknown' as const }
  const md = day.slice(5)
  const closed = [0,6].includes(new Date(day).getUTCDay()) || list.includes(md)
  const status = closed ? 'no_auction' : ['12-24','12-31'].includes(md) ? 'no_pm' : 'scheduled'
  return { day, status, checkedAt, source: 'https://status.ice.com/publicdocs/Gold_Holiday_Calendar_' + year + '.pdf' }
}
