import Fastify from 'fastify'
import { resolve } from 'node:path'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { and, eq, lte } from 'drizzle-orm'
import { dataset, needsMigration, openReader } from './db.ts'
import { forecastsAt, instant, observationAt, observationsByScope, validPeriod } from './data/store.ts'
import { indicators, releases } from './data/tables.ts'
import { getJob } from './jobs.ts'
import { listReports, readReport } from './reports.ts'
import { catalog } from './collection/catalog.ts'
import { coverage, matrix, summarize } from './collection/coverage.ts'
import { channelStatus, localMetric, marketChecks, marketDay, pmiChecks, validReviewRange } from './collection/commercial/review.ts'
import { calculate } from './collection/derived.ts'
import { recentQuality } from './collection/pipeline.ts'
import { residentStatus } from './collection/residentStatus.ts'
import { historyAudit, historySeries, validHistoryRange } from './collection/history.ts'
import { sourceConflict } from './collection/conflicts.ts'
import { displayBasis } from './collection/releaseBasis.ts'
import { previewAt } from './collection/previews.ts'
import { windowStatus } from './collection/releaseWindow.ts'
import { evidenceAt } from './collection/evidence.ts'
import { agenda, monitorStatus, readEvent } from './monitor/reading.ts'
import { listEditions } from './monitor/editions.ts'
import { listFlashes } from './monitor/flashes.ts'
import { readerRoutes } from './reader/routes.ts'
import { verifySiteBundle } from './reader/site.ts'
import { readerAllowed, readerArguments, type ReaderAccess } from './operations/private.ts'
import { verifyResidentDatabase } from './recovery.ts'

type Period = { period: string }
type Cutoff = { asOf?: string }
function cutoff(value?: string) {
  if (value === undefined) return new Date().toISOString()
  if (typeof value !== 'string') return null
  try {
    return instant(value.replace(/(T\d\d:\d\d:\d\d)Z$/, '$1.000Z'))
  } catch {
    return null
  }
}

// No worker, model, write connection or third-party credentials in this process.
export function buildApi(path: string, access?: ReaderAccess) {
  const db = openReader(path, access ? 'current' : 'report')
  const mode = dataset(db)
  const app = Fastify({
    logger: false,
    // Routing errors occur before onRequest. Never echo a bad URL or query.
    frameworkErrors(error, _request, reply) {
      reply.raw.writeHead(error.statusCode === 414 ? 414 : 400, {
        'Cache-Control': 'no-store', 'Content-Type': 'application/json',
      })
      reply.raw.end('{"error":"invalid_request"}')
    },
  })
  app.addHook('onClose', async () => db.close())
  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    reply.header('Referrer-Policy', 'no-referrer')
    reply.header('X-Content-Type-Options', 'nosniff')
    reply.header('Cross-Origin-Resource-Policy', 'same-origin')
    if (access && !readerAllowed(request, access)) {
      return reply.code(403).send({ error: 'forbidden' })
    }
    reply.header('X-Report-Dataset', mode)
  })
  app.setErrorHandler((_error, _request, reply) => reply.code(500).send({ error: 'read_failed' }))
  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'not_found' }))
  readerRoutes(app, db)
  // Do not register the data, task, or audit APIs on a private reading site.
  if (access) return app

  const monitor = !needsMigration(db)
  const orm = drizzle({ client: db })
  for (const [route, read] of Object.entries({ calendar: agenda, editions: listEditions, flashes: listFlashes })) {
    app.get<{ Querystring: Cutoff }>('/api/' + route, ({ query }, reply) => {
      if (!monitor) return reply.code(503).send({ error: 'migration_required' })
      const asOf = cutoff(query.asOf)
      if (!asOf) return reply.code(400).send({ error: 'invalid_cutoff' })
      db.exec('BEGIN')
      try { return { dataset: mode, asOf, [route]: read(db, asOf) } } finally { db.exec('ROLLBACK') }
    })
  }
  app.get('/api/monitor', (_req, reply) => {
    if (!monitor) return reply.code(503).send({ error: 'migration_required' })
    db.exec('BEGIN')
    try { return monitorStatus(db) } finally { db.exec('ROLLBACK') }
  })

  app.get<{ Querystring: Cutoff }>('/api/reports', ({ query }, reply) => {
    const asOf = cutoff(query.asOf)
    if (!asOf) return reply.code(400).send({ error: 'invalid_cutoff' })
    return { dataset: mode, reports: listReports(db, asOf) }
  })
  app.get<{ Params: { id: string }, Querystring: { version?: string } & Cutoff }>(
    '/api/reports/:id', ({ params, query }, reply) => {
      const asOf = cutoff(query.asOf)
      if (!asOf) return reply.code(400).send({ error: 'invalid_cutoff' })
      const v = query.version
      if (v !== undefined && (typeof v !== 'string' || !/^[1-9]\d*$/.test(v) || !Number.isSafeInteger(Number(v)))) {
        return reply.code(400).send({ error: 'invalid_version' })
      }
      const report = readReport(db, params.id, v ? Number(v) : undefined, asOf)
      if (!report) return reply.callNotFound()
      return { dataset: mode, report }
    })

  // Earlier databases retain immutable dictionary entries outside the current scope.
  const activeIds = new Set(catalog.map(i => i.id))
  app.get('/api/indicators', () => ({
    dataset: mode,
    indicators: orm.select().from(indicators).orderBy(indicators.id, indicators.validFrom)
      .all().filter(i => activeIds.has(i.id)).map(i => ({ ...i, basis: displayBasis(i), validFrom: i.validFrom || null })),
  }))
  app.get('/api/coverage', () => ({ dataset: mode, totals: summarize(coverage), matrix, coverage }))
  app.get('/api/quality', () => ({ dataset: mode, rows: recentQuality(db) }))
  app.get('/api/collector', () => {
    db.exec('BEGIN')
    try { return residentStatus(db) } finally { db.exec('ROLLBACK') }
  })
  type Range = Cutoff & {from:string, to:string}
  app.get<{ Querystring: Range }>('/api/history', ({query},reply) => {
    const asOf = cutoff(query.asOf)
    if (!asOf || !validHistoryRange(query.from,query.to)) return reply.code(400).send({ error:'invalid_range_or_cutoff' })
    db.exec('BEGIN')
    try { return { dataset:mode, ...historyAudit(db,query.from,query.to,asOf) } } finally { db.exec('ROLLBACK') }
  })
  app.get<{ Params: {id:string}, Querystring: Range }>('/api/history/:id', ({params,query},reply) => {
    const asOf = cutoff(query.asOf)
    if (!asOf || !validHistoryRange(query.from,query.to)) return reply.code(400).send({ error:'invalid_range_or_cutoff' })
    db.exec('BEGIN')
    try {
      const result = historySeries(db,params.id,query.from,query.to,asOf)
      return result ? { dataset:mode, ...result } : reply.callNotFound()
    } finally { db.exec('ROLLBACK') }
  })
  app.get<{ Querystring: Cutoff }>('/api/channels', ({ query }, reply) => {
    const asOf = cutoff(query.asOf)
    if (!asOf) return reply.code(400).send({ error: 'invalid_cutoff' })
    db.exec('BEGIN')
    try { return { dataset: mode, ...channelStatus(db, asOf) } } finally { db.exec('ROLLBACK') }
  })
  app.get<{ Querystring: Period & Cutoff }>('/api/pmi-checks', ({ query }, reply) => {
    const asOf = cutoff(query.asOf)
    if (!asOf || !validPeriod(query.period) || query.period.length !== 7 || query.period[5] === 'Q') {
      return reply.code(400).send({ error: 'invalid_month_or_cutoff' })
    }
    return { dataset: mode, ...pmiChecks(db,query.period,asOf) }
  })
  app.get<{ Querystring: Period & Cutoff }>('/api/market', ({ query }, reply) => {
    const asOf = cutoff(query.asOf)
    if (!asOf || !validPeriod(query.period) || query.period.length !== 10) {
      return reply.code(400).send({ error: 'invalid_period_or_cutoff' })
    }
    db.exec('BEGIN')
    try { return { dataset: mode, ...marketDay(db, query.period, asOf) } } finally { db.exec('ROLLBACK') }
  })
  app.get<{ Querystring: Cutoff & { from: string, to: string } }>('/api/market-checks', ({ query }, reply) => {
    const asOf = cutoff(query.asOf)
    if (!asOf || !validReviewRange(query.from,query.to)) {
      return reply.code(400).send({ error: 'invalid_range_or_cutoff' })
    }
    db.exec('BEGIN')
    try { return { dataset: mode, ...marketChecks(db,query.from,query.to,asOf) } } finally { db.exec('ROLLBACK') }
  })
  app.get<{ Params: { metric: string }, Querystring: Period & Cutoff & { window?: string } }>(
    '/api/derived/:metric', ({ params, query }, reply) => {
      const asOf = cutoff(query.asOf)
      const window = query.window
      if (!asOf || !validPeriod(query.period)) return reply.code(400).send({ error: 'invalid_period_or_cutoff' })
      if (localMetric(params.metric.replace(/^(trend|percentile|surprise)\./, ''))) return reply.callNotFound()
      if (window !== undefined && (typeof window !== 'string' || !/^[1-9]\d{0,2}$/.test(window)
        || !/^(trend|percentile)\./.test(params.metric))) return reply.code(400).send({ error: 'invalid_window' })
      db.exec('BEGIN')
      try {
        const result = calculate(db, params.metric, query.period, asOf, window ? Number(window) : undefined)
        if (result.value === null) {
          if (result.reason === 'unknown_metric') return reply.callNotFound()
          if (result.reason === 'invalid_window') return reply.code(400).send({ error: result.reason })
        }
        return { dataset: mode, asOf, metric: params.metric, period: query.period, ...result }
      } finally {
        db.exec('ROLLBACK')
      }
    })
  app.get<{ Params: { id: string }, Querystring: Period & Cutoff & { scope?: string } }>(
    '/api/observations/:id', ({ params, query }, reply) => {
      const asOf = cutoff(query.asOf)
      if (!asOf || !validPeriod(query.period)) return reply.code(400).send({ error: 'invalid_period_or_cutoff' })
      if (!activeIds.has(params.id) || localMetric(params.id)) return reply.callNotFound()
      if (query.scope !== undefined && (typeof query.scope !== 'string' || !query.scope.trim() || query.scope.length > 120)) {
        return reply.code(400).send({ error: 'invalid_scope' })
      }
      db.exec('BEGIN')
      try {
        const fact = observationAt(db, params.id, query.period, asOf, query.scope)
        if (!fact) {
          const all = !query.scope && observationsByScope(db, params.id, query.period, asOf)
          return all ? { dataset: mode, asOf, ...all } : reply.callNotFound()
        }
        const { validFrom, scope, ...value } = fact.observation
        const observation = scope ? { ...value, scope } : value
        const conflict = sourceConflict(fact,asOf)
        return { dataset: mode, asOf, ...fact, observation, ...(conflict && {warning:'source_conflict'}),
          indicator: { ...fact.indicator, basis: displayBasis(fact.indicator,fact.release), validFrom: validFrom || null } }
      } finally { db.exec('ROLLBACK') }
    })

  app.get<{ Params: Period & { family: string }, Querystring: Cutoff }>(
    '/api/events/:family/:period', ({ params, query }, reply) => {
      const { family, period } = params
      const asOf = cutoff(query.asOf)
      if (!asOf || !validPeriod(period)) return reply.code(400).send({ error: 'invalid_period_or_cutoff' })
      db.exec('BEGIN')
      try {
        const rows = orm.select().from(releases).where(and(eq(releases.family, family),
          eq(releases.period, period), lte(releases.knownAt, asOf))).orderBy(releases.knownAt).all()
        // Show provenance, not raw vendor observations or panel details.
        const forecasts = forecastsAt(db, family, period, asOf).map(f => ({
          indicatorId: f.indicatorId, sourceId: f.sourceId, series: f.series, kind: f.kind,
          capturedAt: f.capturedAt, surveyCutoff: f.surveyCutoff, plannedAt: f.plannedAt,
        }))
        const preview = previewAt(db, family, period, asOf)
        const evidence = evidenceAt(db, family, period, asOf)
        const progress = monitor ? readEvent(db, family, period, asOf) : undefined
        if (!progress && !rows.length && !forecasts.length && !preview.receipts.length && !evidence.length) return reply.callNotFound()
        const verification = windowStatus(db, family, period, asOf)
        const plan = progress?.calendar
        return { dataset: mode, family, period, asOf, releases: rows, forecasts, ...preview, evidence, ...progress,
          verification: verification && plan && plan.origin === 'manual' ? {
            ...verification, plannedAt: plan.plannedAt, timeSource: plan.source,
            state: verification.state === 'original' ? 'original' : plan.status === 'cancelled' ? 'cancelled'
              : plan.plannedAt && asOf < plan.plannedAt ? 'not_due' : 'no_original',
          } : verification }
      } finally {
        db.exec('ROLLBACK')
      }
    })

  app.get<{ Params: { key: string } }>('/api/jobs/:key', ({ params }, reply) => {
    const job = getJob(db, params.key)
    return job ? { dataset: mode, job } : reply.callNotFound()
  })
  return app
}

if (import.meta.main) {
  const [file, ...args] = process.argv.slice(2)
  try {
    const site = file === '--private' ? readerArguments(args, 'service') : null
    if (!site && (!file || args.length)) throw Error('npm start -- FILE')
    if (site) {
      verifySiteBundle(resolve(import.meta.dirname, '..'), process.getuid!())
      verifyResidentDatabase(site.db)
    }
    const app = buildApi(site?.db ?? file, site?.access)
    for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => void app.close())
    const address = await app.listen({ host: '127.0.0.1', port: site?.access.port ?? 3100 })
    if (!site) console.log(address)
  } catch (error) {
    if (file !== '--private') throw error
    console.error('private_site_unavailable')
    process.exitCode = 1
  }
}
