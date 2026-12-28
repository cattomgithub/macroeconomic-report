import { syncCalendar } from '../monitor/calendar.ts'
import type { DatabaseSync } from 'node:sqlite'
import { initializeCatalog } from '../collection/catalog.ts'
import { treasurySample } from '../collection/treasury.ts'
import { releases } from '../data/fixtures.ts'
import { recordRelease } from '../data/store.ts'
import { dataset, transaction } from '../db.ts'
import { processInputs } from '../monitor/flashes.ts'
import { scheduleEditions } from '../monitor/editions.ts'

// Keep this before the other inputs: only one event is under test. Discovery
// and processing clocks are simulated, never backdated in the live database.
export const verified = '2026-04-10T12:30:47.000Z'
export const slots = {
  event: verified, weekly: '2026-04-11T22:00:00.000Z', daily: '2026-04-12T22:00:00.000Z',
  monthly: '2026-04-19T22:00:00.000Z', quarterly: '2026-04-29T22:00:00.000Z',
}

export function prepareTrial(db: DatabaseSync) {
  if (dataset(db) !== 'replay') throw Error('replay_database_required')
  transaction(db, () => {
    if (db.prepare('SELECT 1 FROM events UNION ALL SELECT 1 FROM jobs LIMIT 1').get()) throw Error('empty_replay_required')
    initializeCatalog(db)
    for (const item of releases) {
      const firstSeenAt = new Date(Date.parse(item.knownAt) + 45_000).toISOString()
      recordRelease(db, { ...item, firstSeenAt, knownAt: firstSeenAt })
      if (item.family === 'US-CPI') processInputs(db, verified, verified.slice(0,10)+'T00:00:00.000Z')
    }
    syncCalendar(db, verified)
    for (const item of treasurySample) {
      const firstSeenAt = item.period + 'T21:00:00.000Z'
      recordRelease(db, { ...item, firstSeenAt, knownAt: firstSeenAt })
    }
    for (const kind of ['daily','weekly','monthly','quarterly'] as const) scheduleEditions(db, slots[kind], slots[kind], kind)
    if (db.prepare('SELECT count(*) AS n FROM research_queue').get()?.n !== 5) throw Error('invalid_trial')
  })
}
