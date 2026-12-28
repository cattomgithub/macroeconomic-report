import type { DatabaseSync } from 'node:sqlite'
import { localDate, validateMonth } from './csv.ts'
import { calendarDay, jgbEarliest } from './historyCalendar.ts'

const zones = new Map([
  ['US-UST','America/New_York'], ['US-TIPS','America/New_York'], ['US-RRP','America/New_York'],
  ['ECB-FX','Europe/Berlin'], ['JP-JGB','Asia/Tokyo'], ['CN-INDICES','Asia/Shanghai'],
  ['EU-BONDS','Europe/Stockholm'], ['IT-BONDS','Europe/Rome'],
])

// Check closed local dates only. A calendar never establishes that a quote
// actually arrived. Unknown intervals cannot certify a contiguous series.
export function sessions(db: DatabaseSync, family: string, month: string, asOf: string) {
  validateMonth(month)
  const zone = zones.get(family)
  if (!zone) return null
  const today = localDate(zone,asOf)
  // BMK0200 is a monthly file. No day of the current month can be
  // considered missing before the month has ended.
  if (family === 'IT-BONDS' && month >= today.slice(0,7)) return { expected: [], closed: [], unknown: [] }
  const cn = new Map<string,boolean>()
  if (family === 'CN-INDICES') {
    const rows = db.prepare(`SELECT day,is_open FROM index_sessions s JOIN commercial_receipts r ON s.receipt_id=r.id
      WHERE s.day BETWEEN ? AND ? AND r.received_at<=? ORDER BY r.received_at, r.id`)
      .all(month+'-01',month+'-31',asOf)
    for (const row of rows) cn.set(String(row.day),row.is_open === 1)
  }
  const expected: string[] = [], closed: string[] = [], unknown: string[] = []
  for (let t = Date.parse(month+'-01'); ; t += 86400000) {
    const day = new Date(t).toISOString().slice(0,10)
    if (!day.startsWith(month) || day >= today) break
    const state = family === 'CN-INDICES' ? !cn.has(day) ? 'unknown' : cn.get(day) ? 'expected' : 'closed'
      : calendarDay(family,day)
    if (state === 'unknown') unknown.push(day)
    else if (state === 'closed') closed.push(day)
    else if (family !== 'JP-JGB' || (jgbEarliest(day) ?? '9999') <= asOf) expected.push(day)
  }
  return { expected, closed, unknown }
}
