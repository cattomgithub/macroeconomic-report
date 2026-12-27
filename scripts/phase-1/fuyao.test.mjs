import test from 'node:test'
import assert from 'node:assert/strict'
import { probe, summarize } from './fuyao.mjs'

const key = 'fixture_only_not_a_key'
const pause = async () => {}
const timestamp = Date.parse('2026-12-25T00:00:00+08:00')
const ok = data => ({ code: 0, data })

test('三次读取都限定在 Fuyao，输出不含凭据、行情或新闻正文', async () => {
  const bodies = [
    ok({ timestamp, item: [{ thscode: '000001.SH', last_price: 0 }] }),
    ok({ thscode: '850002.TI', item: [{ timestamp, close_price: 12345.67 }] }),
    ok({ items: [{ title: '虚构快讯', seq: '9007199254740999', create_time_ms: timestamp }] }),
  ]
  const records = await probe(key, async (url, options) => {
    assert.equal(new URL(url).origin, 'https://fuyao.aicubes.cn')
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers['X-api-key'], key)
    assert.ok(!url.includes(key))
    return Response.json(bodies.shift())
  }, pause)
  assert.deepEqual(records.map(r => r.name), ['index', 'futures', 'flash'])
  assert.ok(records.every(r => r.result === 'matched' && r.count === 1))
  assert.doesNotMatch(JSON.stringify(records), /fixture_only|12345|虚构快讯|900719/)
})

test('秒限额和日额度均停止本次核验，日额度不得自动重试', async () => {
  for (const message of ['rate_limited', 'daily_limited']) {
    let calls = 0
    const rows = await probe(key, async () => {
      calls++
      return Response.json({ code: 4001, message }, { status: 429 })
    }, pause)
    assert.equal(calls, 1)
    assert.equal(rows[0].result, message)
  }
})

test('空输入、认证失败和网络异常不重试，不暴露底层错误', async () => {
  const invalid = await probe('', async () => assert.fail('unexpected request'), pause)
  assert.deepEqual(invalid, [{ result: 'invalid_input' }])
  const failed = await probe(key, async () => Response.json({ code: 2001 }), pause)
  assert.equal(failed.length, 1)
  assert.equal(failed[0].result, 'auth')
  const network = await probe(key, async () => { throw Error(key) }, pause)
  assert.deepEqual(network, [{ name: 'index', result: 'request_failed' }])
})

test('区分未授权、结果为空、标的错配和时间单位错配', () => {
  assert.equal(summarize('index', 200, { code: 2003 }).result, 'permission')
  assert.equal(summarize('index', 200, ok({ item: [] })).result, 'empty')
  const wrong = ok({ timestamp, item: [{ thscode: 'other', last_price: 1 }] })
  assert.equal(summarize('index', 200, wrong).result, 'check_manually')
  const seconds = ok({ items: [{ title: '样本', seq: '1', create_time_ms: timestamp / 1000 }] })
  assert.equal(summarize('flash', 200, seconds).result, 'check_manually')
})
