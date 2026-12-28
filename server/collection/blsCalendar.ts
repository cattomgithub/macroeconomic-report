import { archive } from '../../scripts/phase-1/bls.mjs'

type Family = 'US-NFP' | 'US-CPI'
export const zone = 'America/New_York'
const offset = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })

// 12:00 UTC is 07:00 or 08:00 ET, after the morning clock change in either direction.
export function embargoAt(date: string) {
  archive('US-CPI', date)
  const local = offset.formatToParts(Date.parse(date + 'T12:00:00Z'))
    .find(part => part.type === 'timeZoneName')!.value.slice(3)
  const time = Date.parse(date + 'T08:30:00' + local)
  if (!Number.isFinite(time)) throw new Error('check_manually')
  return new Date(time).toISOString()
}

export function checkEmbargo(date: string, period: string) {
  const at = embargoAt(date)
  if (!/^20\d\d-(0[1-9]|1[012])$/.test(period) || period >= date.slice(0, 7)) throw new Error('check_manually')
  if (Date.parse(at) > Date.now()) throw new Error('not_due')
  return at
}

export type BlsPlan = {
  family: Family, period: string, date: string, originalDate: string, zone: string, plannedAt: string | null,
  status: 'scheduled' | 'time_unconfirmed', source: string, timeSource: string | null,
}

// OMB page 4 explicitly assigns both series to the preceding reference month.
// These are original calendar dates, not evidence that the releases took place.
const calendars = [
  {
    year: 2026, source: 'https://www.whitehouse.gov/wp-content/uploads/2025/09/pfei_schedule_release_dates_cy2026.pdf#page=4',
    'US-NFP': [9, 6, 6, 3, 8, 5, 2, 7, 4, 2, 6, 4],
    'US-CPI': [13, 11, 11, 10, 12, 10, 14, 12, 11, 14, 10, 10],
  },
  {
    year: 2027, source: 'https://www.whitehouse.gov/wp-content/uploads/2026/10/FY2027-PFEI.pdf#page=4',
    'US-NFP': [8, 5, 5, 2, 7, 4, 2, 6, 3, 8, 5, 3],
    'US-CPI': [13, 11, 10, 13, 12, 10, 14, 11, 14, 14, 10, 10],
  },
]

// Separately transcribed from BLS annual calendars, checked 2026-12-28.
// Each row lists NFP and CPI at 08:30 ET. In February 2026 both dates changed.
// Adding an OMB year alone must never enable unattended retrieval.
const confirmed: Record<number, [number, number][]> = {
  2026: [[9,13], [11,13], [6,11], [3,10], [8,12], [5,10], [2,14], [7,12], [4,11], [2,14], [6,10], [4,10]],
  2027: [[8,13], [5,11], [5,10], [2,13], [7,12], [4,10], [2,14], [6,11], [3,14], [8,14], [5,10], [3,10]],
}

export const blsCalendar: BlsPlan[] = calendars.flatMap(row =>
  row['US-NFP'].flatMap((_, i) => (['US-NFP', 'US-CPI'] as const).map((family, column): BlsPlan => {
    const day = (n: number) => new Date(Date.UTC(row.year, i, n)).toISOString().slice(0, 10)
    const originalDate = day(row[family][i])
    const updated = confirmed[row.year]?.[i]?.[column]
    const date = updated ? day(updated) : originalDate
    const period = new Date(Date.UTC(row.year, i - 1, 1)).toISOString().slice(0, 7)
    // Keep the January evidence URL already stored with vendor receipts.
    const timeSource = row.year === 2027 && i === 0 ? 'https://www.bls.gov/schedule/2027/01_sched.htm'
      : 'https://www.bls.gov/schedule/' + row.year + '/'
    return { family, period, date, originalDate, zone, source: row.source,
      plannedAt: updated ? embargoAt(date) : null, status: updated ? 'scheduled' : 'time_unconfirmed',
      timeSource: updated ? timeSource : null }
  })))
