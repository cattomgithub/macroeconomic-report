import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { inspect } from './cli.ts'
import { dataset, openReader, openWriter } from './db.ts'
import { replay } from './replay.ts'
import { initializeCatalog } from './collection/catalog.ts'
import { collectCommercial, validRequest } from './collection/commercial/run.ts'
import { channelStatus, marketChecks, marketDay, newsLeads, pmiChecks } from './collection/commercial/review.ts'
import { parseCpi } from './collection/cpi.ts'
import { coverage, matrix, summarize } from './collection/coverage.ts'
import { historyAudit, historySeries } from './collection/history.ts'
import { fillHistory, historyPlan } from './collection/historyFill.ts'
import { calculate } from './collection/derived.ts'
import { collectBatch, recentQuality } from './collection/pipeline.ts'
import { backfill, dailyPlan, missedBls, runTasks, schedule, runSlot, blockedProviders, overnightCheck } from './collection/schedule.ts'
import { captureSurvey, importPreview } from './collection/previews.ts'

import { verifyWindow } from './collection/releaseWindow.ts'
import { parseNfp } from './collection/bls.ts'
import { blsCalendar } from './collection/blsCalendar.ts'
import { pdfText } from './collection/pdfText.ts'
import { jecSample, parseJecJobs, parseJecReport } from './collection/blsJec.ts'
import { original, saveCrossCheck, syncNotices } from './collection/evidence.ts'
import { sampleBatches } from './collection/samples.ts'
import { validPeriod } from './data/store.ts'

const print = (value: unknown) => console.log(JSON.stringify(value, null, 2))
export async function demo(db: DatabaseSync) {
  if (dataset(db) !== 'replay') throw new Error('replay_database_required')
  replay(db)
  initializeCatalog(db)
  for (const {feed, period, rows} of sampleBatches()) {
    const result = await collectBatch(db, feed, period, 'sample', async () => rows)
    if (result.issues.length || !['ok', 'skipped'].includes(result.status)) {
      throw new Error('incomplete_sample:' + feed + ':' + result.issues[0]?.code)
    }
  }
  for (const item of jecSample) saveCrossCheck(db, item)
  return inspect(db)
}

const usage = 'npm run collect -- demo [DB] | coverage | quality DB | derive DB METRIC PERIOD [AS_OF] [WINDOW] | '
  + 'history DB FROM_MONTH TO_MONTH [AS_OF] | history-series DB ID FROM_MONTH TO_MONTH [AS_OF] | '
  + 'history-plan|history-fill DB FEED FROM TO [--refresh] | '
  + 'backfill DB FEED FROM [TO] | cpi[-file] DB DATE PERIOD | nfp[-file] DB DATE PERIOD | once DB | watch DB | '
  + 'calendar | bls-pending DB | window DB FAMILY PERIOD | notices DB | today DB overnight | jec-file DB PERIOD | jec-pdf DB cpi|nfp PERIOD | '
  + 'snapshot DB FILE | survey DB FILE | commercial DB PROVIDER ACTION... | '
  + 'channels DB [AS_OF] | leads DB [AS_OF] | market DB DATE [AS_OF] | market-checks DB FROM TO [AS_OF] | pmi-checks DB MONTH [AS_OF]'

async function main() {
  const [action, file, ...args] = process.argv.slice(2)
  if (action === 'calendar' && !file) return print(blsCalendar)
  if (action === 'coverage' && file === undefined) return print({ totals: summarize(coverage), matrix })
  if (action === 'demo' && args.length === 0) {
    const db = openWriter(file ?? '.local/phase3.sqlite', 'replay')
    try { return print(await demo(db)) } finally { db.close() }
  }
  if (!file || !action) throw new Error(usage)
  if (action === 'history-plan' || action === 'history-fill') {
    const [feed,from,to,option] = args
    if (args.length !== 3 && !(args.length === 4 && option==='--refresh')) throw Error(usage)
    const refresh = option === '--refresh'
    if (action === 'history-plan') {
      const db = openReader(file, 'report')
      try { return print(historyPlan(db,feed,from,to,refresh)) } finally { db.close() }
    }
    const db = openWriter(file)
    try {
      initializeCatalog(db)
      const result = await fillHistory(db,feed,from,to,refresh)
      print(result)
      if (result.runs.some(r=>r.issues.length || r.status!=='ok')) process.exitCode = 1
      return
    } finally { db.close() }
  }
  if (action === 'history' || action === 'history-series') {
    const id = action === 'history-series' ? args.shift() : undefined
    if (args.length < 2 || args.length > 3) throw Error(usage)
    const [from,to,asOf = new Date().toISOString()] = args
    const db = openReader(file, 'report')
    try {
      db.exec('BEGIN')
      if (id === undefined) return print(historyAudit(db,from,to,asOf))
      const result = historySeries(db,id,from,to,asOf,true)
      if (!result) throw Error('unknown_indicator')
      return print(result)
    } finally { db.close() }
  }
  if (action === 'commercial') {
    const [provider, ...params] = args
    if (!validRequest(provider, params)) throw new Error('invalid_commercial_request')
    const db = openWriter(file)
    try {
      initializeCatalog(db)
      const result = await collectCommercial(db, provider, params)
      print(result)
      if (result.status !== 'ok' && !(result.status === 'skipped' && result.reason === 'duplicate')) process.exitCode = 1
      return
    } finally { db.close() }
  }
  if (['channels','leads','market','market-checks','pmi-checks'].includes(action)) {
    const offset = action === 'market-checks' ? 2 : action === 'market' || action === 'pmi-checks' ? 1 : 0
    if (args.length < offset || args.length > offset + 1) throw new Error(usage)
    const asOf = args[offset] ?? new Date().toISOString()
    const db = openReader(file, 'report')
    try {
      db.exec('BEGIN')
      if (action === 'pmi-checks') return print(pmiChecks(db,args[0],asOf))
      if (action === 'market-checks') return print(marketChecks(db,args[0],args[1],asOf))
      return print(action === 'channels' ? channelStatus(db, asOf)
        : action === 'leads' ? newsLeads(db, asOf) : marketDay(db, args[0], asOf, true))
    } finally { db.close() }
  }
  if ((action === 'snapshot' || action === 'survey') && args.length === 1) {
    const data = JSON.parse(readFileSync(args[0], 'utf8'))
    const db = openWriter(file)
    try {
      initializeCatalog(db)
      return print(action === 'snapshot' ? importPreview(db, data) : captureSurvey(db, data))
    } finally { db.close() }
  }
  if (action === 'quality' || action === 'derive' || action === 'bls-pending') {
    const db = openReader(file, 'report')
    try {
      if (action === 'bls-pending' && !args.length) return print(missedBls(db, new Date()))
      if (action === 'quality' && !args.length) return print(recentQuality(db))
      if (action === 'derive' && args.length >= 2 && args.length <= 4) {
        const [metric, period, asOf = new Date().toISOString(), window] = args
        return print(calculate(db, metric, period, asOf, window ? Number(window) : undefined))
      }
      throw new Error(usage)
    } finally { db.close() }
  }
  if (action === 'window' && args.length === 2) {
    const db = openWriter(file)
    try {
      initializeCatalog(db)
      return print(await verifyWindow(db, args[0], args[1]))
    } finally { db.close() }
  }
  const tasks = action === 'backfill' && (args.length === 2 || args.length === 3)
    ? backfill(args[0], args[1], args[2]) : action === 'once' && !args.length ? dailyPlan(new Date())
      : action === 'today' && args.length === 1 && args[0] === 'overnight' ? [overnightCheck()] : null
  const bls = /^(cpi|nfp)(-file)?$/.test(action) && args.length === 2
  const jecPdf = action === 'jec-pdf' && args.length === 2 && ['cpi','nfp'].includes(args[0])
  if (!tasks && !bls && !jecPdf && !(action === 'jec-file' && args.length === 1)
    && !(['watch','notices'].includes(action) && args.length === 0)) throw new Error(usage)
  const db = openWriter(file)
  try {
    initializeCatalog(db)
    if (action === 'notices') return print(await syncNotices(db))
    if (action === 'jec-file' || jecPdf) {
      const reference = jecPdf
        ? parseJecReport(args[0] === 'cpi' ? 'US-CPI' : 'US-NFP', args[1], pdfText(readFileSync(0), 8))
        : parseJecJobs(args[0], readFileSync(0, 'utf8'))
      return print({ inserted: saveCrossCheck(db, reference), confirmsRelease: false })
    }
    if (action === 'watch') {
      const timer = schedule(db, print)
      print({ nextUtc: timer.next })
      await new Promise<void>(resolve => {
        for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => resolve())
      })
      await timer.stop()
      return
    }
    const slot = runSlot(new Date(), 'manual')
    let results
    if (tasks) {
      results = await runTasks(db, tasks, slot)
    } else {
      const [date, period] = args
      if (!validPeriod(date) || date.length !== 10 || !validPeriod(period) || period.includes('Q')
        || period.length !== 7 || period >= date.slice(0, 7)) throw new Error('invalid_date')
      const feed = action.startsWith('nfp') ? 'nfp' : 'cpi'
      const text = action.endsWith('-file') ? readFileSync(0, 'utf8') : null
      if (text === null && blockedProviders(db, slot).has('bls')) throw new Error('source_paused')
      const key = text === null ? slot + ':' + date : date + '-' + createHash('sha256').update(text).digest('hex')
      results = [await collectBatch(db, feed, period, key, async () => {
        if (text === null) return original(feed, period, fetch, date)
        const parse = feed === 'cpi' ? parseCpi : parseNfp
        return [parse(date, period, text)]
      })]
    }
    print(results)
    if (results.some(r => r.issues.length || !['ok', 'skipped'].includes(r.status))) process.exitCode = 1
  } finally { db.close() }
}

if (import.meta.main) await main()
