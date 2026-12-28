import { setTimeout as delay } from 'node:timers/promises'
import { dataset, openReader, openWriter } from './db.ts'
import { verifyResidentDatabase } from './recovery.ts'
import { audit } from './research/audit.ts'
import { readReport } from './reports.ts'
import { workOnce } from './research/worker.ts'

const usage = 'npm run research -- audit DB [REPORT_ID] | read DB REPORT_ID | run LIVE_DB --enable-models'
async function main() {
  const [action, file, argument, ...extra] = process.argv.slice(2)
  if (!file || extra.length) throw Error(usage)
  if (action === 'audit' || (action === 'read' && argument)) {
    const db = openReader(file)
    try {
      db.exec('BEGIN')
      const now = new Date().toISOString()
      if (action === 'audit') return audit(db, now, argument)
      const report = readReport(db, argument, undefined, now)
      if (!report) throw Error('published_report_not_found')
      return { dataset: dataset(db), report }
    } finally { db.close() }
  }
  if (action !== 'run' || argument !== '--enable-models') throw Error(usage)
  verifyResidentDatabase(file)
  const db = openWriter(file)
  const stop = new AbortController()
  const shutdown = () => stop.abort()
  process.on('SIGTERM', shutdown)
  process.on('SIGINT', shutdown)
  try {
    while (!stop.signal.aborted) {
      const work = await workOnce(db, undefined, stop.signal)
      if (work) console.log(JSON.stringify(work))
      if (work && !work.result.startsWith('cli_') && work.result !== 'review_format') continue
      const wait = !work ? 10_000 : ['cli_auth','cli_quota'].includes(work.result) ? 900_000 : 60_000
      try { await delay(wait, undefined, { signal: stop.signal }) }
      catch (error) { if (!stop.signal.aborted) throw error }
    }
  } finally { db.close() }
}

if (import.meta.main) {
  process.umask(0o077)
  try {
    const output = await main()
    if (output) console.log(JSON.stringify(output, null, 2))
  } catch (error) {
    const code = error instanceof Error ? error.message : ''
    console.error(JSON.stringify({ error: code === usage || /^[a-z_]{1,60}$/.test(code) ? code : 'research_failed' }))
    process.exitCode = 1
  }
}
