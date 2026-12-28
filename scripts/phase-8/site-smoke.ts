// Exercise the production entrypoint against an isolated, empty live schema.
// No installed jobs, Tailscale configuration, or network data are required.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { request, type OutgoingHttpHeaders } from 'node:http'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { openWriter } from '../../server/db.ts'
import { readerArguments } from '../../server/operations/private.ts'

const address = '127.0.0.1'
const host = 'home.example.ts.net'
const login = 'reader@example.com'

async function smoke(home: string, db: string, mode: 'local' | 'serve') {
  const probe = createServer()
  probe.listen(0, address)
  await once(probe, 'listening')
  const { port } = probe.address() as AddressInfo
  await new Promise<void>(resolve => probe.close(() => resolve()))
  const args = [db, String(port), mode]
  const headers: OutgoingHttpHeaders = { host: address + ':' + port }
  if (mode === 'serve') {
    const { access } = readerArguments([...args, host, login], 'install')
    assert(access.mode === 'serve')
    args.push(host, access.owner)
    Object.assign(headers, { host, 'x-forwarded-host': host, 'x-forwarded-proto': 'https',
      'x-forwarded-for': '100.64.1.2', 'tailscale-user-login': login })
  }
  const entry = resolve(import.meta.dirname, '../../server/api.ts')
  const app = spawn(process.execPath, [entry, '--private', ...args], {
    env: { HOME: home, PATH: '/usr/bin:/bin' }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000, killSignal: 'SIGKILL',
  })
  const exited = once(app, 'exit')
  let logged = false
  for (const stream of [app.stdout, app.stderr]) stream.on('data', () => { logged = true })
  const get = (path: string, sent = headers) => new Promise<{ status?: number; body: string }>((resolve, reject) => {
    const req = request({ host: address, port, path, headers: sent, agent: false, signal: AbortSignal.timeout(3000) },
      response => {
        let body = ''
        response.setEncoding('utf8')
        response.on('data', chunk => { body += chunk })
        response.on('end', () => resolve({ status: response.statusCode, body }))
        response.on('error', reject)
      })
    req.on('error', reject)
    req.end()
  })
  try {
    let root
    for (let i = 0; i < 100 && app.exitCode === null; i++) {
      try { root = await get('/'); break }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ECONNREFUSED') throw error
        await delay(100)
      }
    }
    assert(root?.status === 200 && root.body.includes('data-dataset="live"'))
    const bundles = [...root.body.matchAll(/(?:src|href)="(\/assets\/[\w.-]+)"/g)].map(m => m[1])
    assert(bundles.length >= 2)
    for (const path of [...bundles, '/reports', '/settings', '/api/reader/reports', '/api/reader/views',
      '/api/reader/home', '/api/reader/tasks']) assert.equal((await get(path)).status, 200)
    assert.equal((await get('/api/jobs/test')).status, 404)
    assert.equal((await get('/api/reader/reports', { ...headers, origin: 'https://outside.example' })).status, 403)
    assert.equal((await get('/', { host: address + ':' + port })).status, mode === 'local' ? 200 : 403)
    assert.equal((await get('/', { ...headers, 'tailscale-user-login': 'other@example.com' })).status, 403)
  } finally {
    if (app.exitCode === null) app.kill('SIGTERM')
    const [code] = await exited
    assert.equal(code, 0)
    assert.equal(logged, false)
  }
}

const home = mkdtempSync(join(tmpdir(), 'reader-smoke-'))
try {
  const db = join(home, 'smoke.sqlite')
  openWriter(db).close()
  await smoke(home, db, 'local')
  await smoke(home, db, 'serve')
  console.log(JSON.stringify({ isolated: true, local: 'ok', simulatedServe: 'ok' }))
} finally {
  rmSync(home, { recursive: true, force: true })
}
