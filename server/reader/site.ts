import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import type { Dataset } from '../db.ts'

const asset = /^[\w.-]+\.(?:js|css)$/

// A partial upload must not replace a working reader with just its JSON API.
export function verifySiteBundle(app: string, uid: number) {
  const dir = join(app, 'dist')
  const assets = join(dir, 'assets')
  const index = join(dir, 'index.html')
  const check = (file: string, directory = false) => {
    const info = lstatSync(file, { throwIfNoEntry: false })
    if (!info || info.uid !== uid || info.mode & 0o022 ||
      !(directory ? info.isDirectory() : info.isFile() && info.nlink === 1 && info.size > 0)) {
      throw Error('invalid_site_bundle')
    }
  }
  check(dir, true)
  check(assets, true)
  check(index)
  const files = readdirSync(assets).filter(name => asset.test(name))
  for (const name of files) check(join(assets, name))
  const entry = [...readFileSync(index, 'utf8').matchAll(/(?:href|src)="\/assets\/([^"]+)"/g)].map(m => m[1])
  if (!entry.some(name => name.endsWith('.js')) || !entry.some(name => name.endsWith('.css'))
    || !entry.every(name => files.includes(name))) throw Error('incomplete_site_bundle')
}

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
    if (!file.isFile() || !asset.test(file.name)) continue
    const type = file.name.endsWith('.css') ? 'text/css' : 'text/javascript'
    const bytes = readFileSync(new URL(file.name, assets))
    app.get('/assets/' + file.name, (_req, reply) => reply.type(type).send(bytes))
  }
}
