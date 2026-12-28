import { existsSync, readdirSync, readFileSync } from 'node:fs'
import type { FastifyInstance } from 'fastify'
import type { Dataset } from '../db.ts'

// Register only Vite's output by exact path. Never resolve request paths
// against the project root, which may also contain private research files.
export function site(app: FastifyInstance, mode: Dataset) {
  const index = new URL('../../dist/index.html', import.meta.url)
  if (!existsSync(index)) return
  const html = readFileSync(index, 'utf8').replace('<html ', '<html data-dataset="' + mode + '" ')
  for (const route of ['/', '/reports', '/read', '/event', '/calendar', '/data', '/review', '/settings']) {
    app.get(route, (_req, reply) =>
      reply
        .header(
          'Content-Security-Policy',
          "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
        )
        .type('text/html; charset=utf-8')
        .send(html),
    )
  }
  const assets = new URL('./assets/', index)
  for (const file of readdirSync(assets, { withFileTypes: true })) {
    if (!file.isFile() || !/^[\w.-]+\.(?:js|css)$/.test(file.name)) continue
    const type = file.name.endsWith('.css') ? 'text/css' : 'text/javascript'
    const bytes = readFileSync(new URL(file.name, assets))
    app.get('/assets/' + file.name, (_req, reply) => reply.type(type).send(bytes))
  }
}
