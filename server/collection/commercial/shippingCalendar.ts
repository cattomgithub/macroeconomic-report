import { instant, validPeriod } from '../../data/store.ts'

// Project review time, not an index release or the time the publisher posted
// the notice. Earlier cutoffs must not inherit even a later holiday correction.
const verifiedAt = '2026-12-28T08:39:26.000Z'

type Entry = {
  day: string
  metric: 'shipping.bdi' | 'shipping.scfi' | 'shipping.wci'
  status: 'scheduled' | 'not_scheduled' | 'unknown'
  noticeDate?: string
  verifiedAt?: string
  movedFrom?: string
  movedTo?: string
  assessmentConfirmed?: true
}

// See docs/phase-3/credit-shipping.md for the two annual notices per
// publisher. Use the BDI group, not the tanker or Asian holiday lists.
const baltic = new Map([
  ['2026', { noticeDate: '2026-07-03', holidays: ['01-01','04-03','04-06','05-04','05-25','08-31'] }],
  ['2027', { noticeDate: '2026-10-23', holidays: ['01-01','03-26','03-29','05-03','05-31','08-30'] }],
])

// SCFI, not the separately published SCFIS. The 2027 notice brings the
// first assessment forward into 2026, superseding the earlier year's list.
const shanghai = new Map([['2026','2025-12-05'], ['2027','2026-11-24']])
const suspended = new Set(['2026-01-02','2026-02-20','2027-02-12'])
const shifts = new Map([
  ['2026-05-01','2026-04-30'], ['2026-06-19','2026-06-18'],
  ['2026-09-25','2026-09-24'], ['2026-10-02','2026-09-30'],
  ['2027-01-01','2026-12-31'], ['2027-02-05','2027-02-04'],
  ['2027-10-01','2027-09-30'],
])
const originals = new Map([...shifts].map(([from,to]) => [to,from]))

// Only publication schedules and explicitly dated assessments belong here.
// No receipt, price, observed publication time or missed release is inferred.
export function shippingCalendar(day: string, asOf: string): Entry[] {
  if (!validPeriod(day) || day.length !== 10) throw new Error('invalid_market_day')
  const bdi: Entry = { day, metric: 'shipping.bdi', status: 'unknown' }
  const scfi: Entry = { day, metric: 'shipping.scfi', status: 'unknown' }
  const wci: Entry = { day, metric: 'shipping.wci', status: 'unknown' }
  const entries = [bdi,scfi,wci]
  if (instant(asOf) < verifiedAt) return entries

  const weekday = new Date(day).getUTCDay()
  const calendar = baltic.get(day.slice(0,4))
  if (calendar) {
    const md = day.slice(5)
    const planned = weekday >= 1 && weekday <= 5 && md < '12-25' && !calendar.holidays.includes(md)
    bdi.status = planned ? 'scheduled' : 'not_scheduled'
    bdi.noticeDate = calendar.noticeDate
    bdi.verifiedAt = verifiedAt
  }

  const movedFrom = originals.get(day)
  const notice = shanghai.get((movedFrom ?? day).slice(0,4))
  if (notice) {
    const movedTo = shifts.get(day)
    const planned = movedFrom || (weekday === 5 && !movedTo && !suspended.has(day))
    scfi.status = planned ? 'scheduled' : 'not_scheduled'
    scfi.noticeDate = notice
    scfi.verifiedAt = verifiedAt
    if (movedFrom) scfi.movedFrom = movedFrom
    if (movedTo) scfi.movedTo = movedTo
  }

  // Drewry dated this assessment, but did not supply an annual calendar.
  if (day === '2026-12-17') {
    wci.assessmentConfirmed = true
    wci.verifiedAt = verifiedAt
  }
  return entries
}
