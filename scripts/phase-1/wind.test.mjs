import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { probe } from './wind.mjs'

const study = ['--personal-study']
const releases = JSON.parse(readFileSync(new URL('../../docs/phase-1/releases.json', import.meta.url)))
const [march] = releases.find(r => r.event === 'CN-PMI' && r.period === '2026-03').observations
const series = {
  meta: { code: 'M0017126', source: '国家统计局', name: '中国:制造业PMI', unit: '%', freq: '月', updateDate: '20261130' },
  date: ['20260228', '20260331'], value: [march.previous, march.value],
}
const success = metrics => ({ status: 0, stdout: JSON.stringify({ metrics }) })
const check = patch => probe(study, () => success([{ ...series, ...patch }]))

test('Wind 无参数或额外参数不启动 CLI，明确同意后只在官方技能目录调用一次固定指标', () => {
  const calls = []
  const run = (...args) => { calls.push(args); return success([series]) }
  for (const args of [[], ['--help'], ['--personal-study', '--other'], ['other']]) {
    assert.equal(probe(args, run).result, 'usage')
  }
  assert.equal(calls.length, 0)
  const result = probe(study, run)
  assert.equal(calls.length, 1)
  const [[node, args, options]] = calls
  assert.equal(node, process.execPath)
  assert.deepEqual(args.slice(0, 3), ['scripts/cli.mjs', 'call', 'economic_get_indicator_series'])
  assert.equal(args.length, 4)
  assert.deepEqual(JSON.parse(args[3]), { metricCodes: ['M0017126'], startDate: '2026-02-01', endDate: '2026-03-31' })
  assert.equal(options.cwd, join(homedir(), '.codex/skills/wind-mcp-skill'))
  assert.equal(options.env.WIND_SKILL_AUTO_UPDATE, '0')
  assert.equal(options.env.WIND_MCP_ENDPOINT, undefined)
  assert.equal(options.env.WIND_API_KEY, undefined)
  assert.deepEqual(options.stdio, ['ignore', 'pipe', 'ignore'])
  assert.equal(result.result, 'matched')
  assert.equal(result.matched, 2)
  assert.equal(result.checked, 2)
  assert.equal(result.consensus, null)
  assert.equal(result.confirmsFirstRelease, false)
  assert.equal(result.receivedAt, new Date(result.receivedAt).toISOString())
  assert.ok(Number.isInteger(result.ms) && result.ms >= 0)
  assert.doesNotMatch(JSON.stringify({ ...result, receivedAt: undefined }), /20261130|50\.4|"value"|"previous":/)
})

test('Wind 必须匹配机构、序列代码、指标、单位及月频，禁止多个指标混用', () => {
  for (const patch of [{ source: '其他' }, { code: 'other' }, { name: '中国:非制造业PMI' }, { freq: '日' }, { unit: '点' }]) {
    assert.equal(check({ meta: { ...series.meta, ...patch } }).result, 'metadata_mismatch')
  }
  for (const metrics of [[], [series, series], null]) {
    assert.equal(probe(study, () => success(metrics)).result, 'unexpected_format')
  }
})

test('Wind 按日期配对两月数值，拒绝缺值、重复、错期和前值变化', () => {
  const [prior, current] = series.value
  assert.equal(check({ date: [...series.date].reverse(), value: [current, prior] }).result, 'matched')
  for (const patch of [{ date: ['20260228', '20260228'] }, { date: ['20260228', '20260430'] },
    { date: ['20260331'] }, { value: [prior] }, { value: [null, current] }, { value: [prior, String(current)] }]) {
    assert.equal(check(patch).result, 'invalid_observations')
  }
  for (const value of [[0, current], [prior, 0], [current, prior]]) {
    const row = check({ value })
    assert.equal(row.result, 'difference')
    assert.equal(row.matched, value[0] === current ? 0 : 1)
  }
})

test('Wind 错误按白名单归类，非零退出、错误体和超时均不重试、不泄露敏感字段', () => {
  const secret = 'private-detail'
  const error = (code, status) => ({ status: 1,
    stdout: JSON.stringify({ ok: false, code, status, api_key: secret, message: secret, metrics: [series] }) })
  const cases = [
    [error('AUTH_ERROR'), 'auth'], [error('PERMISSION_DENIED'), 'permission'],
    [error('TOOL_ERROR', 400), 'tool_error'], [error('SERVICE_ERROR', 429), 'rate_limited'],
    [error('SERVICE_ERROR'), 'service_error'], [error('NETWORK_ERROR'), 'network_error'],
    [error('TIMEOUT'), 'timeout'], [error(secret), 'cli_error'], [{ ...error('AUTH_ERROR'), status: 0 }, 'auth'],
    [{ ...success([series]), status: 1 }, 'cli_error'], [{ status: 0, stdout: secret }, 'unexpected_format'],
    [{ error: { code: 'ETIMEDOUT' } }, 'timeout'], [{ error: { code: 'ENOENT' } }, 'cli_unavailable'],
  ]
  for (const [reply, expected] of cases) {
    let count = 0
    const row = probe(study, () => { count++; return { ...reply, stderr: secret } })
    assert.equal(count, 1)
    assert.equal(row.result, expected)
    assert.equal(row.matched, undefined)
    assert.ok(!JSON.stringify(row).includes(secret))
  }
  assert.equal(probe(study, () => { throw Error(secret) }).result, 'cli_error')
})
