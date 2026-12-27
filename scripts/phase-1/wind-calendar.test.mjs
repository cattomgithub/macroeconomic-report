import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { probe } from './wind-calendar.mjs'

const day = '2026-12-31'
const args = ['--personal-study', 'indicators', '中国', day]
const events = ['--personal-study', 'events', '美国', '2026-12-10']
const secret = 'fixture-only-private-key'
const indicator = {
  country: '中国', dataDate: '2026-12', edbIndexCode: 'M0017126', forecast: 49.45, frequency: '月',
  importanceLevels: 'high', indicatorName: '12月官方制造业PMI(%)', present: null, previous: 49.4,
  publishDate: day, publishDateTime: day + 'T09:30:00+08:00', source: '国家统计局', unit: '%',
}
const group = (...rows) => [{ country: '中国', ecoIndexBeanList: rows }]
const meeting = { eventId: '43810618687', eventName: '利率决议', importanceLevels: 'high',
  publishDate: events[3], publishDateTime: '2026-12-10T03:00:00+08:00' }
const calendar = [{ country: '美国', events: [meeting, { ...meeting, eventId: null, eventName: '预期摘要' }] }]
const reply = (id, rows) => ({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(rows) }] } })
const offline = (rows, query = args) => probe(['--normalize', ...query.slice(1)], { stdin: () => JSON.stringify(rows),
  credential: () => { throw Error(secret) }, request: () => { throw Error(secret) } })
const liveStub = (request, query = args) => probe(query, { credential: () => secret, request })

test('Wind 日历拒绝非白名单工具、国家、错日和额外参数，授权前不读取凭据或 stdin', async () => {
  let calls = 0
  const fail = () => { calls++; throw Error(secret) }
  for (const input of [[], ['--personal-study'], [...args, 'more'], ['--live', ...args.slice(1)],
    [args[0], 'constructor', ...args.slice(2)], [args[0], args[1], '中国香港', day],
    [...args.slice(0, 3), '2026-02-29'], [...args.slice(0, 3), '2026-2-01']]) {
    const result = await probe(input, { request: fail, credential: fail, stdin: fail })
    assert.equal(result.result, 'usage')
  }
  assert.equal(calls, 0)
})

test('Wind 固定宏观 MCP 地址与单日请求，保留代码、预测和空值，不认定调查共识或首报', async () => {
  const calls = []
  const record = await liveStub((url, options) => {
    calls.push({ url, options })
    return Response.json(reply(JSON.parse(options.body).id, group({ ...indicator, unknown: 'extra-private-data' })))
  })
  assert.equal(calls.length, 1)
  const [{ url, options }] = calls
  assert.equal(url, 'https://mcp.windalice.com/vserver_edb_data/mcp/')
  assert.equal(options.redirect, 'error')
  assert.equal(options.method, 'POST')
  assert.equal(options.headers.Authorization, 'Bearer ' + secret)
  assert.equal(options.headers.Accept, 'application/json, text/event-stream')
  const rpc = JSON.parse(options.body)
  assert.equal(rpc.method, 'tools/call')
  assert.deepEqual(rpc.params, { name: 'economic_query_indicator_releases',
    arguments: { startDate: day, endDate: day, countries: ['中国'] } })
  assert.equal(record.result, 'matched')
  assert.equal(record.count, 1)
  assert.equal(record.confirmsFirstRelease, false)
  assert.deepEqual(record.rows[0], { ...indicator, forecastKind: 'vendor_forecast', consensus: null })
  assert.ok(Number.isFinite(Date.parse(record.receivedAt)))
  assert.doesNotMatch(JSON.stringify(record), /extra-private-data|fixture-only/)
})

test('Wind SSE 允许分片、多行、心跳和无关 ID，读取对应回复后关闭，保留同刻无 ID 事件', async () => {
  let canceled = false, sent
  const record = await liveStub((url, options) => {
    sent = JSON.parse(options.body)
    const text = JSON.stringify(reply(sent.id, calendar)).replace(',"result"', ',\r\ndata: "result"')
    const bytes = new TextEncoder().encode(': ping\r\n\r\ndata: {"id":"other"}\r\n\r\ndata: ' + text + '\r\n\r\n')
    return new Response(new ReadableStream({
      start(controller) {
        for (let i = 0; i < bytes.length; i += 5) controller.enqueue(bytes.slice(i, i + 5))
      },
      cancel() { canceled = true },
    }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } })
  }, events)
  assert.deepEqual(sent.params, { name: 'economic_query_financial_events',
    arguments: { startDate: events[3], endDate: events[3], countries: ['美国'] } })
  assert.equal(record.result, 'matched')
  assert.equal(record.count, 2)
  assert.equal(record.rows[1].eventId, null)
  assert.equal(record.rows[0].publishDateTime, record.rows[1].publishDateTime)
  assert.equal(canceled, true)
})

test('Wind 按精确分组保留同行指标，区分零、空、无记录和仅有其他地区', async () => {
  const foreign = { country: '中国香港', ecoIndexBeanList: [{ ...indicator, edbIndexCode: 'other' }] }
  const rows = group({ ...indicator, present: 0, forecast: 0, previous: 0 },
    { ...indicator, edbIndexCode: 'M0000000', forecast: null, previous: null, publishDateTime: null })
  const record = await offline([foreign, ...rows])
  assert.equal(record.count, 2)
  assert.equal(record.provenance, 'caller_supplied')
  assert.equal(record.receivedAt, undefined)
  assert.equal(record.rows[0].forecastKind, 'vendor_forecast')
  assert.equal(record.rows[0].forecast, 0)
  assert.equal(record.rows[0].present, 0)
  assert.equal(record.rows[0].previous, 0)
  assert.equal(record.rows[1].edbIndexCode, 'M0000000')
  assert.equal(record.rows[1].forecast, null)
  assert.equal(record.rows[1].forecastKind, null)
  assert.equal(record.rows[1].publishDateTime, null)
  assert.equal((await offline([])).result, 'empty')
  assert.equal((await offline(group())).result, 'empty')
  assert.equal((await offline([foreign])).result, 'no_exact_group')
})

test('Wind 不接受跨北京时间自然日、错地区、缺代码、数值字符串或混合错误记录', async () => {
  const utc = { ...indicator, publishDateTime: '2026-12-30T16:00:00Z' }
  assert.equal((await offline(group(utc))).result, 'matched')
  for (const patch of [{ country: '美国' }, { edbIndexCode: '' }, { previous: '49.4' }, { forecast: {} },
    { publishDate: '2026-12-30' }, { publishDateTime: '2026-12-31T16:00:00Z' }, { publishDateTime: '09:30' }]) {
    const row = await offline(group(indicator, { ...indicator, ...patch }))
    assert.equal(row.result, 'check_manually')
    assert.equal(row.rows, undefined)
  }
  assert.equal((await offline(calendar)).result, 'no_exact_group')
  assert.equal((await offline({ error: secret })).result, 'check_manually')
})

test('Wind HTTP、工具、RPC、超时、密钥回显均停止且不泄漏信息', async () => {
  const cases = [
    [() => new Response(secret, { status: 401 }), 'auth'],
    [() => new Response(secret, { status: 403 }), 'permission'],
    [() => new Response(secret, { status: 429 }), 'rate_limited'],
    [() => new Response(secret, { status: 500 }), 'http_error'],
    [() => { throw Error(secret) }, 'network_error'],
    [() => { throw new DOMException(secret, 'TimeoutError') }, 'timeout'],
    [id => Response.json({ jsonrpc: '2.0', id, result: { isError: true, content: [{ text: secret }] } }), 'tool_error'],
    [id => Response.json({ jsonrpc: '2.0', id, error: { message: secret } }), 'rpc_error'],
    [() => Response.json(reply('incorrect', group(indicator))), 'invalid_rpc'],
    [id => Response.json(reply(id, group({ ...indicator, source: secret }))), 'check_manually'],
  ]
  for (const [respond, expected] of cases) {
    let calls = 0
    const record = await liveStub((url, opts) => { calls++; return respond(JSON.parse(opts.body).id) })
    assert.equal(calls, 1)
    assert.equal(record.result, expected)
    assert.equal(record.rows, undefined)
    assert.ok(!JSON.stringify(record).includes(secret))
  }
})

test('Wind --normalize 从管道读取原始数组，未知格式退出 1，禁用任何真实网络', () => {
  const command = [fileURLToPath(new URL('./wind-calendar.mjs', import.meta.url)), '--normalize', ...events.slice(1)]
  const run = input => spawnSync(process.execPath, command, { input, encoding: 'utf8', env: { HOME: '/nonexistent' } })
  const ok = run(JSON.stringify(calendar))
  assert.equal(ok.status, 0)
  assert.equal(JSON.parse(ok.stdout).count, 2)
  const bad = run(secret)
  assert.equal(bad.status, 1)
  assert.ok(!(bad.stdout + bad.stderr).includes(secret))
})

test('美国日历允许其他行单位空白，非农以千人换算并标出当期及上期修订差异', async () => {
  const query = ['--normalize', 'indicators', '美国', '2026-04-03']
  const nfp = { ...indicator, country: '美国', dataDate: '2026-03', publishDate: query[3],
    publishDateTime: query[3] + 'T20:30:00+08:00', edbIndexCode: 'G0000070', unit: '千人',
    indicatorName: '3月非农就业人口变动:季调(千人)', present: 214, previous: -156 }
  const check = row => offline([{ country: '美国', ecoIndexBeanList: [row, { ...row, edbIndexCode: 'other', unit: '' }] }], query)
  const record = await check(nfp)
  assert.equal(record.rows[1].unit, null)
  assert.equal(record.releaseCheck.useAsFirstRelease, false)
  assert.deepEqual(record.releaseCheck.comparisons[0],
    { code: 'G0000070', result: 'different', presentMatches: false, previousMatches: false })
  assert.equal((await check({ ...nfp, present: 178, previous: -133 })).releaseCheck.comparisons[0].result, 'consistent')
  assert.equal((await check({ ...nfp, unit: '' })).releaseCheck.comparisons[0].result, 'unverified')
})
