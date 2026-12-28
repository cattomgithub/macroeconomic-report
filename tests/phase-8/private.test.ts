import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { buildApi } from '../../server/api.ts'
import { openWriter } from '../../server/db.ts'
import { readerArguments } from '../../server/operations/private.ts'

const host = 'home.example.ts.net'
const owner = 'reader@example.com'
const via = {
  host,
  'x-forwarded-host': host,
  'x-forwarded-for': '100.64.1.2',
  'x-forwarded-proto': 'https',
  'tailscale-user-login': owner,
}
const local = { host: '127.0.0.1:3310' }
const url = '/api/reader/reports'

function fixture(...profile: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'reader-access-'))
  const db = join(dir, 'live.sqlite')
  openWriter(db).close()
  const app = buildApi(db, readerArguments([db, '3310', ...profile], 'install').access)
  onTestFinished(async () => {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return app
}

it('需要配置单一回环端口，Serve 仅接受一个明确的私网域名与登录身份', () => {
  const args = (profile: string[]) => readerArguments(profile, 'install')
  const base = ['/db', '3310', 'serve']
  for (const invalid of [
    ['../db', '3310', 'local'], ['/db', '0', 'local'], ['/db', '99999', 'local'], ['/db', '03310', 'local'],
    ['/db', '3310'], ['/db', '3310', 'local', host], ['/db', '3310', 'public'], base, [...base, host],
    ...['0.0.0.0', '127.0.0.1', 'example.net', host + '.public', '*.example.ts.net', host + ':65536', host + '/']
      .map(name => [...base, name, owner]),
    ...['', '*', owner + ',other', owner + '\nother'].map(login => [...base, host, login]),
  ]) expect(() => args(invalid)).toThrow(/invalid_/)
  const ok = [...base, host + ':8443', owner]
  const { access } = args(ok)
  expect(access).toMatchObject({ mode: 'serve', host: host + ':8443', port: 3310, owner: expect.stringMatching(/^[a-f0-9]{64}$/) })
  expect(() => readerArguments(ok, 'service')).toThrow('invalid_serve_owner')
})

it('只接受单级私网 HTTPS 反代及本人请求，不信任应用参数、缺失身份或外部网络', async () => {
  const app = fixture('serve', host, owner)
  for (const headers of [via, { ...via, 'x-forwarded-for': 'fd7a:115c:a1e0::f', origin: 'https://' + host }]) {
    const response = await app.inject({ url, headers })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ dataset: 'live', result: [] })
    expect(response.headers).toMatchObject({
      'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'cross-origin-resource-policy': 'same-origin',
    })
    expect(response.headers).not.toHaveProperty('access-control-allow-origin')
    expect(response.body).not.toContain(owner)
  }
  const { 'tailscale-user-login': _, ...noIdentity } = via
  for (const headers of [
    local, noIdentity, { ...via, 'tailscale-user-login': 'other@example.com' },
    { ...via, 'tailscale-user-login': [owner, owner] }, { ...via, 'tailscale-funnel-request': '?1' },
    { ...via, 'x-forwarded-proto': 'http' }, { ...via, 'x-forwarded-host': 'other.example.ts.net' },
    { ...via, host: local.host }, { ...via, origin: 'https://outside.example' }, { ...via, origin: 'http://' + host },
    { ...via, forwarded: 'for=100.64.1.2' }, { ...via, 'x-forwarded-for': '100.64.1.2, 100.64.3.4' },
    { ...via, 'x-forwarded-for': '192.0.2.1' }, { ...via, 'x-forwarded-for': '127.0.0.1' },
    { ...via, 'x-forwarded-for': '::1' }, { ...via, 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors' },
  ]) {
    const response = await app.inject({ url: url + '?login=' + owner, headers })
    expect(response.statusCode).toBe(403)
    expect(response.json()).toEqual({ error: 'forbidden' })
    expect(response.headers).not.toHaveProperty('x-report-dataset')
  }
  expect((await app.inject({ url, headers: via, remoteAddress: '192.168.0.1' })).statusCode).toBe(403)
  expect((await app.inject({ url, headers: via, method: 'POST' })).statusCode).toBe(403)
  for (const path of ['/', '/api/jobs/task', '/assets/index.js', '/review']) {
    expect((await app.inject({ url: path, headers: local })).statusCode).toBe(403)
  }
})

it('local 只收回环及相同端口的本机请求，私有模式不注册旧查询与管理接口', async () => {
  const app = fixture('local')
  expect((await app.inject({ url, headers: { ...local, origin: 'http://' + local.host } })).statusCode).toBe(200)
  expect((await app.inject({ url, method: 'HEAD', headers: local })).statusCode).toBe(200)
  for (const headers of [
    via, { host: 'local.example:3310' }, { host: '127.0.0.1:3100' }, { ...local, origin: 'null' },
    { ...local, 'x-forwarded-for': '100.64.1.2' }, { ...local, 'tailscale-user-login': owner },
  ]) expect((await app.inject({ url, headers })).statusCode).toBe(403)
  for (const path of [
    '/api/jobs/task', '/api/events/US-CPI/2026-03', '/api/market', '/api/quality', '/api/history',
    '/api/collector', '/api/monitor', '/api/reports', '/server/api.ts', '/assets/private.sqlite',
  ]) {
    const response = await app.inject({ url: path, headers: local })
    expect(response.statusCode).toBe(404)
    expect(response.json()).toEqual({ error: 'not_found' })
  }
})

it('路由解析、非法参数和启动出错均不回显地址、身份或其他请求内容', async () => {
  const app = fixture('serve', host, owner)
  for (const path of [url + '/%C0private-token', url + '/' + 'private-token'.repeat(20), url + '?version=private-token']) {
    const response = await app.inject({ url: path, headers: via })
    expect([400, 414]).toContain(response.statusCode)
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.body).not.toMatch(/reader@example.com|private-token|localhost|sqlite|stack/)
  }
  const cli = spawnSync(process.execPath, ['server/api.ts', '--private', '/private-token', '3310', 'serve', host, owner], {
    encoding: 'utf8',
  })
  expect(cli.status).toBe(1)
  expect(cli.stdout).toBe('')
  expect(cli.stderr.trim()).toBe('private_site_unavailable')
})
