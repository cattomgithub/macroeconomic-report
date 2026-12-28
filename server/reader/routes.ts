import type { DatabaseSync } from 'node:sqlite'
import type { FastifyInstance } from 'fastify'
import { dataset, needsMigration } from '../db.ts'
import { instant, validPeriod } from '../data/store.ts'
import { readerIndex, readerReport, readerUpdate, readerViews } from './reports.ts'
import { readerIndicators, readerMarkets, readerSeries } from './markets.ts'
import { briefs } from './briefs.ts'
import { calendar, eventPage, frontPage, operations } from './desk.ts'
import { site } from './site.ts'

export function readerRoutes(app: FastifyInstance, db: DatabaseSync) {
  const mode = dataset(db)
  site(app, mode)
  const ready = !needsMigration(db)
  type Params = Record<string, string>
  type Query = { asOf?: string; version?: string }
  function read(path: string, action: (params: Params, at: string, version?: number) => unknown) {
    app.get<{ Params: Params; Querystring: Query }>('/api/reader/' + path, ({ params, query }, reply) => {
      if (!ready) return reply.code(503).send({ error: 'migration_required' })
      const now = new Date().toISOString()
      let at = now
      if (query.asOf !== undefined) {
        if (path === 'tasks') return reply.code(400).send({ error: 'current_status_only' })
        try {
          at = instant(query.asOf)
        } catch {
          return reply.code(400).send({ error: 'invalid_cutoff' })
        }
        if (at > now) return reply.code(400).send({ error: 'future_cutoff' })
      }
      const v = query.version
      if (v !== undefined && (typeof v !== 'string' || !/^[1-9]\d*$/.test(v) || !Number.isSafeInteger(+v))) {
        return reply.code(400).send({ error: 'invalid_version' })
      }
      db.exec('BEGIN')
      try {
        const result = action(params, at, v ? Number(v) : undefined)
        if (result == null) return reply.callNotFound()
        return { dataset: mode, asOf: at, result }
      } finally {
        db.exec('ROLLBACK')
      }
    })
  }
  read('home', (_, at) => frontPage(db, at))
  read('briefs', (_, at) => briefs(db, at))
  read('reports', (_, at) => readerIndex(db, at))
  read('views', (_, at) => readerViews(db, at))
  read('reports/:id', ({ id }, at, v) => readerReport(db, id, v, at))
  read('updates/:id', ({ id }, at) => readerUpdate(db, id, at))
  read('calendar', (_, at) => calendar(db, at))
  read('events/:family/:period', ({ family, period }, at) =>
    validPeriod(period) ? eventPage(db, family, period, at) : null,
  )
  read('data', (_, at) => ({ indicators: readerIndicators(db, at), markets: readerMarkets(db, at, true) }))
  read('series/:id', ({ id }, at) => readerSeries(db, id, at))
  read('tasks', (_, at) => operations(db, at))
}
