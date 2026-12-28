import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { expect, it, onTestFinished } from 'vitest'
import { openReader, openWriter } from '../../server/db.ts'

// Freeze the calendar across independent processes, but use real OS signals,
// timeouts and SQLite connections. No child may contact a provider.
const instant = '2026-12-27T16:00:17.000Z'
const preload = 'data:text/javascript,' + encodeURIComponent(`
  globalThis.fetch = () => process.exit(88)
  const fixed = Date.parse('${instant}')
  globalThis.Date = class extends Date {
    constructor(...args) { super(...(args.length ? args : [fixed])) }
    static now() { return fixed }
  }
`)
const entry = ['--import', preload, 'server/resident.ts']
const options = { env: { TZ: 'America/New_York' }, killSignal: 'SIGKILL' as const }

function database() {
  const dir = mkdtempSync(join(tmpdir(), 'macro-resident-cli-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  return join(dir, 'resident.sqlite')
}

function cli(code: 0 | 1 | 2, ...args: string[]) {
  const result = spawnSync(process.execPath, [...entry, ...args], { ...options, encoding: 'utf8', timeout: 8_000 })
  expect(result.error).toBeUndefined()
  expect(result.status, result.stderr).toBe(code)
  if (code === 1) expect(result.stdout).toBe('')
  return JSON.parse(code === 1 ? result.stderr : result.stdout)
}

async function run(file: string, signal: 'SIGTERM' | 'SIGINT', first: boolean, verify: () => void) {
  const child = spawn(process.execPath, [...entry, 'run', file, 'offline'], { ...options, timeout: 20_000 })
  const closed = once(child, 'close')
  let errors = ''
  child.stderr.on('data', chunk => { errors += chunk })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const event = async () => {
    const line = await lines.next()
    if (line.done) throw Error(errors || 'collector_exited_before_event')
    return JSON.parse(line.value)
  }
  try {
    // Synchronize on the worker's acknowledgement instead of a fixed sleep.
    expect(await event()).toEqual({ event: 'started', profile: 'offline' })
    expect(await event()).toMatchObject({ event: 'backup_verified', day: '2026-12-28', created: first, retained: 1 })
    verify()
    expect(child.kill(signal)).toBe(true)
    expect(await event()).toEqual({ event: 'stopped' })
    expect(await closed, errors).toEqual([0, null])
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    await closed
  }
}

it('CLI 可离线预览北京时间计划，拒绝未知档位', () => {
  expect(cli(0, 'plan', 'offline')).toMatchObject({ profile: 'offline', feeds: [], providers: [], dueToday: [], next: [] })
  expect(cli(0, 'plan', 'core')).toMatchObject({
    timezone: 'Asia/Shanghai', providers: ['ecb', 'eurostat', 'treasury'], dueToday: [],
    next: ['treasury', 'ecb'].map(feed => ({ feed, target: '2026-12', dueAt: '2026-12-27T21:35:00.000Z' })),
  })
  expect(cli(1, 'plan', 'unknown')).toEqual({ error: 'invalid_profile' })
}, 15_000)

it('CLI 缺库时不建库，回放库不可启动，健康探针以退出码 2 区分不可用', () => {
  const file = database()
  expect(cli(1, 'run', file, 'offline')).toEqual({ error: 'database_required' })
  expect(readdirSync(dirname(file))).toEqual([])
  openWriter(file, 'replay').close()
  expect(cli(1, 'run', file, 'offline')).toEqual({ error: 'live_database_required' })
  expect(cli(2, 'check', file)).toMatchObject({ dataset: 'replay', state: 'unavailable', healthy: false, alerts: ['replay'] })
}, 15_000)

it('CLI 可暂停和恢复公开来源，只能按当前漏采区间的精确截止时间确认', () => {
  const file = database()
  const db = openWriter(file)
  try {
    const end = Date.parse(instant)
    db.prepare(`INSERT INTO resident_state(id,profile,started_at,heartbeat_at,stopped_at,through_at,gap_from,gap_to)
      VALUES(1,'core',?,?,?,?,?,?)`).run(end, end, end, end, end - 1000, end)
    expect(cli(1, 'resume', file, 'bls')).toEqual({ error: 'invalid_provider' })
    expect(cli(0, 'pause', file, 'eurostat')).toEqual({ provider: 'eurostat', operatorPaused: true })
    expect(db.prepare('SELECT provider FROM resident_pauses').all()).toEqual([{ provider: 'eurostat' }])
    expect(cli(0, 'resume', file, 'eurostat')).toEqual({ provider: 'eurostat', operatorPaused: false })
    expect(db.prepare('SELECT provider FROM resident_pauses').all()).toEqual([])
    const gap = () => db.prepare('SELECT gap_from,gap_to FROM resident_state').get()
    expect(cli(1, 'ack-gap', file, new Date(end - 1).toISOString())).toEqual({ error: 'gap_mismatch' })
    expect(gap()).toEqual({ gap_from: end - 1000, gap_to: end })
    expect(cli(0, 'ack-gap', file, instant)).toEqual({ acknowledgedThrough: instant })
    expect(gap()).toEqual({ gap_from: null, gap_to: null })
  } finally { db.close() }
}, 20_000)

it('真实进程排斥重复启动，SIGTERM 和 SIGINT 均正常退出，同日重启复用备份', async () => {
  const file = database()
  openWriter(file).close()
  expect(cli(2, 'check', file)).toMatchObject({ state: 'not_started', healthy: false })
  await run(file, 'SIGTERM', true, () => {
    expect(cli(1, 'run', file, 'offline')).toEqual({ error: 'collector_already_running' })
    const status = cli(0, 'check', file)
    expect(status).toMatchObject({
      state: 'running', profile: 'offline', healthy: true, starts: 1, stoppedAt: null, alerts: [],
      backup: { day: '2026-12-28', retained: 1, failedAt: null },
    })
    expect(status).not.toHaveProperty('owner')
  })
  expect(cli(0, 'status', file)).toMatchObject({ state: 'stopped', healthy: false, stoppedAt: instant, alerts: ['stopped'] })
  await run(file, 'SIGINT', false, () => {
    expect(cli(0, 'check', file)).toMatchObject({ state: 'running', healthy: true, starts: 2 })
  })
  expect(cli(2, 'check', file)).toMatchObject({ state: 'stopped', healthy: false, starts: 2 })
  expect(readdirSync(file + '.backups')).toEqual(['2026-12-28'])
  const reader = openReader(file)
  try {
    expect(reader.prepare('SELECT owner,last_error FROM resident_state').get()).toEqual({ owner: null, last_error: null })
    expect(reader.prepare('SELECT count(*) AS n FROM resident_tasks').get()).toEqual({ n: 0 })
    expect(reader.prepare('SELECT count(*) AS n FROM collection_runs').get()).toEqual({ n: 0 })
  } finally { reader.close() }
}, 30_000)
