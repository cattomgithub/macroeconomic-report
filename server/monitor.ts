import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { dataset, openReader, openWriter } from './db.ts'
import { validPeriod } from './data/store.ts'
import { upsertCalendar } from './monitor/calendar.ts'
import { demo } from './monitor/demo.ts'
import { listEditions, planEditions } from './monitor/editions.ts'
import { listFlashes, rulesAt, setRules } from './monitor/flashes.ts'
import { agenda, monitorStatus, readEvent } from './monitor/reading.ts'
import { verifyResidentDatabase } from './recovery.ts'

const usage = 'npm run monitor -- plan FROM_UTC TO_UTC | demo [REPLAY_DB] | status|calendar|flashes|editions|rules DB | event DB FAMILY PERIOD | calendar-import|rules-import LIVE_DB < file.json'

function main() {
  const [action, path, a, b, ...extra] = process.argv.slice(2)
  if (extra.length) throw Error(usage)
  if (action === 'plan' && path && a && !b) {
    if (Date.parse(a) - Date.parse(path) > 366 * 86_400_000) throw Error('invalid_edition_range')
    return planEditions(path, a)
  }
  if (action === 'demo' && !a) {
    const db = openWriter(resolve(path ?? '.local/phase4.sqlite'), 'replay')
    try {
      demo(db)
      return monitorStatus(db, '2026-06-08T01:00:00.000Z')
    } finally { db.close() }
  }
  if (!path || (action === 'event' ? !a || !validPeriod(b) : !!a)) throw Error(usage)
  if (action === 'calendar-import' || action === 'rules-import') {
    verifyResidentDatabase(path)
    const value = JSON.parse(readFileSync(0, 'utf8'))
    const db = openWriter(path)
    try {
      if (action === 'rules-import') return setRules(db, value)
      return upsertCalendar(db, { ...value, observedAt: new Date().toISOString() })
    } finally { db.close() }
  }
  if (!['calendar','editions','flashes','rules','status','event'].includes(action)) throw Error(usage)
  const db = openReader(path)
  try {
    db.exec('BEGIN')
    const asOf = new Date().toISOString()
    if (action === 'status') return monitorStatus(db, asOf)
    const data = action === 'event' ? readEvent(db, a, b, asOf) : action === 'calendar' ? agenda(db, asOf)
      : action === 'flashes' ? listFlashes(db, asOf) : action === 'rules' ? rulesAt(db, asOf) : listEditions(db, asOf)
    if (!data) throw Error('event_not_found')
    return { dataset: dataset(db), asOf, [action]: data }
  } finally { db.close() }
}

if (import.meta.main) {
  process.umask(0o077)
  try { console.log(JSON.stringify(main(), null, 2)) }
  catch (error) {
    const message = error instanceof Error ? error.message : ''
    console.error(JSON.stringify({ error: message === usage || /^[a-z_]{1,60}$/.test(message) ? message : 'monitor_failed' }))
    process.exitCode = 1
  }
}
