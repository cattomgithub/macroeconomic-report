import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { quoteReceipt, probeQuote } from '../../scripts/phase-3/futu.mjs'
import { readQuote } from '../../scripts/phase-1/futunn.mjs'
import { futuReceipt, readFutu, validFutu } from '../../server/collection/commercial/futu.ts'

const now = Date.parse('2025-12-29T06:45:00.000Z')
const hk = 'equity.hsi', us = 'equity.sp500', fx = 'fx.usdcnh'
const bar = (n: number) => ({ code: 'HK.800000', date: 20251200 + n,
  time_key: Date.parse('2025-12-' + n + 'T00:00:00+08:00'), close_price: 98765 })
const snapshot = { code: 'HK.800000', update_time: now - 800, data_date: '2025-12-29', last_price: 98765 }
const run = async (kind: string, metrics: string[], data: unknown, extra = {}) => {
  const receipt = await quoteReceipt(kind, metrics, async () => ({
    reply: { structuredContent: { ret_code: 0, data, ...extra } },
  }), () => now)
  return futuReceipt(['cts4', kind, ...metrics], async () => JSON.stringify(receipt))
}

test('只读指令只接受既有主机、固定品种和明确的工具组合', async () => {
  for (const args of [['local', 'state', hk], ['cts4', 'permission', hk], ['cts4', 'state'], ['cts4', 'snapshot', hk, hk],
    ['cts4', 'daily', hk, us], ['cts4', 'daily', fx], ['cts4', 'snapshot', 'HK.00700'], ['cts4', 'trade', hk],
    ['cts4', 'state', 'constructor'], ['cts4', 'state', hk + ';id']]) {
    expect(validFutu(args)).toBe(false)
    let ran = false
    const result = await readFutu(args, async () => { ran = true; return '' })
    expect(ran).toBe(false)
    expect(result).toMatchObject({ calls: 0, outcome: 'invalid' })
  }
  await expect(readQuote('trade', {})).rejects.toThrow('invalid_quote')
  expect(validFutu(['cts4', 'permission'])).toBe(true)
  expect(validFutu(['cts4', 'snapshot', us, fx])).toBe(false)
  expect(validFutu(['cts4', 'snapshot', 'equity.csi300', 'equity.sse'])).toBe(true)
  await expect(probeQuote('snapshot', [us, fx], async () => ({ stopped: 'auth' }))).rejects.toThrow('invalid_futu_query')
  expect(validFutu(['cts4', 'daily', 'equity.nikkei225'])).toBe(false)
})

test('SSH 入口拒绝选项、追加参数、改主机和注入，离线无须 SSH', () => {
  const script = fileURLToPath(new URL('../../scripts/phase-1/mac-session.sh', import.meta.url))
  for (const args of [['cts4', 'daily'], ['cts4', 'daily', '-v'], ['elsewhere', 'permission'],
    ['cts4', 'state', hk + ';id'], ['cts4', 'permission', 'extra'], ['cts4', 'run', hk]]) {
    const [host, ...query] = args
    expect(spawnSync('/bin/sh', [script, host, 'futunn-p2', ...query], { env: { PATH: '/nonexistent' } }).status).toBe(2)
  }
})

test('权限工具未列出、未登录和全局无权限分开，禁止盲调与额外重试', async () => {
  for (const stopped of ['auth', 'unavailable']) {
    const receipt = await probeQuote('permission', [], async () => ({ stopped }), () => now)
    expect(receipt).toMatchObject({ calls: 0, outcome: stopped })
  }
  expect(await run('permission', [], { open_api_granted: false })).toMatchObject({ outcome: 'permission', calls: 1 })
  const auth = await run('permission', [], { open_api_granted: true, uid: 98765, updated_at: now / 1000,
    quotas: { sub_limit: 98765 }, markets: [
      { market: 'HK', items: [{ key: 'hk_stock', category: 'stock', level: 'LV1' }] },
      { market: 'US', items: [{ key: 'us_index', category: 'index', level: 'NONE' }] },
    ] })
  expect(auth).toMatchObject({ outcome: 'partial', checks: [{ symbol: 'US', delay: 'unknown', state: 'NONE' }] })
  expect(JSON.stringify(auth)).not.toMatch(/98765|uid|quota|hk_stock/)
})

test('批量状态按代码对应，未知状态及缺项不代表休市', async () => {
  const row = { code: 'HK.800000', market_state: 'AFTERNOON', time_date: 20251229 }
  const state = await run('state', [us, hk], { market_state_list: [row, { code: 'US..SPX', market_state: 'NONE' }] })
  expect(state).toMatchObject({ outcome: 'partial', checks: [
    { metric: us, count: 0, note: 'state_unavailable' },
    { metric: hk, count: 1, state: 'AFTERNOON', first: '2025-12-29', note: 'market_only' },
  ] })
  for (const rows of [[row, row], [{ ...row, code: 'US..IXIC' }], [{ ...row, time_date: 20250229 }],
    [{ ...row, market_state: 'unknown_secret' }]]) {
    expect((await run('state', [hk, us], { market_state_list: rows })).outcome).toBe('invalid')
  }
})

test('快照仅判断显式延迟标记，不利用收发间隔、市场状态猜测实时性', async () => {
  for (const [flag, delay] of [[true, 'delayed'], [false, 'realtime'], [undefined, 'unknown'], ['false', 'unknown']]) {
    const result = await run('snapshot', [hk], { snapshot_list: [{ ...snapshot, is_delay: flag }] })
    expect(result).toMatchObject({ outcome: 'ok', checks: [{ kind: 'snapshot', delay, at: '2025-12-29T06:44:59.200Z',
      note: 'snapshot_only', count: 1 }] })
    expect(JSON.stringify(result)).not.toMatch(/98765|last_price/)
  }
  const spot = await run('snapshot', [fx], { snapshot_list: [{ code: 'FX.USDCNH', update_time: now, last_price: 7.1 }] })
  expect(spot.checks?.[0]).toMatchObject({ count: 1, note: 'date_unknown' })
  expect(spot.checks?.[0].first).toBeUndefined()
  const wrongDate = await run('snapshot', [fx], { snapshot_list: [{ ...snapshot, code: 'FX.USDCNH', data_date: '2030-12-28' }] })
  expect(wrongDate.outcome).toBe('invalid')
})

test('部分快照无权读取时显式停止，缺项不补，拒绝重复和跨代码', async () => {
  const skipped = [{ code: 'US..SPX', reason: 'permission_denied' }]
  const result = await run('snapshot', [hk, us], { snapshot_list: [snapshot] }, { skipped })
  expect(result).toMatchObject({ outcome: 'permission', checks: [{ count: 1 }, { count: 0, note: 'permission_denied' }] })
  const partial = await run('snapshot', [hk, us], { snapshot_list: [snapshot] })
  expect(partial).toMatchObject({ outcome: 'partial', checks: [{ count: 1 }, { count: 0, note: 'missing' }] })
  for (const patch of [{ code: 'US..VIX' }, { last_price: 0 }, { last_price: null }, { update_time: now + 1 },
    { data_date: '2025-12-28' }, { update_time: now / 1000 }, { equity_valid: true }, { trust_valid: true }]) {
    expect((await run('snapshot', [hk], { snapshot_list: [{ ...snapshot, ...patch }] })).outcome).toBe('invalid')
  }
  expect((await run('snapshot', [hk, us], { snapshot_list: [snapshot, snapshot] })).outcome).toBe('invalid')
})

test('一次未复权日线请求，剔除市场当地当日，不留行情原值或正文', async () => {
  const calls: unknown[] = []
  const receipt = await quoteReceipt('daily', [hk], async (kind: string, args: unknown) => {
    calls.push({ kind, args })
    const data = { kline_list: [22, 23, 24, 26, 29].map(bar) }
    return { reply: { content: [{ text: JSON.stringify({ ret_code: 0, data, secret: 98765 }) }] } }
  }, () => now)
  expect(calls).toEqual([{ kind: 'daily', args: { symbol: 'HK.800000', ktype: 2, autype: 0, num: 5 } }])
  expect(receipt).toMatchObject({ outcome: 'ok', calls: 1, checks: [{
    kind: 'daily', count: 4, first: '2025-12-22', last: '2025-12-26', note: 'current_day_excluded',
  }] })
  expect(JSON.stringify(receipt)).not.toMatch(/98765|close_price|secret/)
  expect(await futuReceipt(['cts4', 'daily', hk], async () => JSON.stringify(receipt))).toEqual(receipt)
  expect((await run('daily', [hk], { kline_list: [bar(29)] })).outcome).toBe('empty')
  expect((await run('daily', [hk], { kline_list: [bar(24)] })).outcome).toBe('partial')
})

test('美国日线按纽约日期而非 UTC 判断，禁止错日期或紊乱顺序', async () => {
  // 纽约冬令时前日的 20:00 在 UTC 已到次日。
  const quote = { code: 'US..SPX', date: 20251224, time_key: Date.parse('2025-12-25T01:00:00Z'), close_price: 321 }
  expect((await run('daily', [us], { kline_list: [quote] })).checks?.[0]).toMatchObject({ first: '2025-12-24' })
  for (const rows of [[quote], [bar(24), bar(24)], [bar(24), bar(23)], [bar(30)], [{ ...bar(24), close_price: '9' }],
    [{ ...bar(24), date: 20251223 }], [{ ...bar(24), time_key: 0 }], [20, 21, 22, 23, 24, 25].map(bar)]) {
    expect((await run('daily', [hk], { kline_list: rows })).outcome).toBe('invalid')
  }
})

test('业务拒绝、限流、配额和鉴权失败不使用随附旧值，不泄露错误原文', async () => {
  const blocked = await quoteReceipt('daily', [hk], async () => ({
    reply: { error: { code: 'permission_denied', message: 'secret' } },
  }), () => now)
  expect(blocked).toMatchObject({ outcome: 'permission', calls: 1 })
  expect(JSON.stringify(blocked)).not.toContain('secret')
  for (const [ret_code, outcome] of [[-9, 'permission'], [-11, 'rate_limited'], [-12, 'rate_limited'],
    [-12102, 'auth'], [-8, 'unavailable'], [-5, 'failed']]) {
    const result = await run('daily', [hk], { kline_list: [bar(24)] }, { ret_code, ret_msg: 'secret' })
    expect(result).toMatchObject({ calls: 1, outcome })
    expect(result.checks).toBeUndefined()
    expect(JSON.stringify(result)).not.toMatch(/secret|98765/)
  }
})

test('接收端只接纳预期标的及限定字段，SSH 中断按已用一次保守计数', async () => {
  const valid = await run('snapshot', [hk], { snapshot_list: [snapshot] })
  for (const patch of [{ last_price: 98765 }, { note: 'secret' }, { symbol: 'US..IXIC' }, { metric: 'equity.nasdaq' },
    { count: 10 }, { at: '2035-01-01T00:00:00.000Z' }]) {
    const reply = { ...valid, checks: [{ ...valid.checks![0], ...patch }] }
    const res = await futuReceipt(['cts4', 'snapshot', hk], async () => JSON.stringify(reply))
    expect(res.outcome).toBe('invalid')
    expect(res.checks).toBeUndefined()
  }
  const calls: string[][] = []
  const fail = await futuReceipt(['cts4', 'state', hk, fx], async args => {
    calls.push(args)
    return ''
  })
  expect(calls).toEqual([['cts4', 'futunn-p2', 'state', 'equity.hsi,fx.usdcnh']])
  expect(fail).toMatchObject({ calls: 1, outcome: 'unavailable' })
})

test('盘后撮合状态按富途的字段保存，缺日及当地尚未来到的日期保持未知', async () => {
  const row = {code:'SH.000001',market_state:'STIB_AFTER_HOURS_END',time_date:20251226}
  const result = await run('state',['equity.sse'],{market_state_list:[row]})
  expect(result).toMatchObject({outcome:'ok',checks:[{state:row.market_state, note:'market_only'}]})
  // 06:45 UTC is 01:45 in New York. A future date cannot be asserted as a morning session.
  for (const time_date of [undefined,20251230]) {
    const response = await run('state',[us],{market_state_list:[{code:'US..SPX', market_state:'MORNING',time_date}]})
    expect(response).toMatchObject({outcome:'empty',checks:[{count:0,note:'state_unavailable'}]})
  }
  const beforeMidnight = Date.parse('2025-12-29T02:00:00.000Z')
  const data = {market_state_list:[{code:'US..SPX',market_state:'MORNING',time_date:20251229}]}
  const late = await quoteReceipt('state',[us],async()=>({reply:{structuredContent:{ret_code:0,data}}}),()=>beforeMidnight)
  expect(late).toMatchObject({outcome:'empty',checks:[{count:0}]})
})

test('跳过的请求含明确拒绝时，即使混入不合法的行情字段也须暂停', async () => {
  const skipped = [{code:'HK.800000',reason:'permission_denied'}]
  for (const kind of ['daily','state','snapshot']) {
    for (const [data,extra] of [[{skipped},{}],[{kline_list:[bar(24)]},{skipped}]]) {
      const result = await run(kind,[hk],data,extra)
      expect(result).toMatchObject({outcome:'permission',calls:1})
      expect(result.checks).toBeUndefined()
    }
  }
  expect((await run('state',[us],{skipped})).outcome).toBe('invalid')
})

test('日线只传实际返回的已结束日期，拒绝插入日期、错误时间、缺项、拒绝和额外报价字段', async () => {
  const result = await run('daily',[hk],{kline_list:[22,23,24,26,29].map(bar)})
  const check = result.checks![0]
  expect(check.points).toEqual([22,23,24,26].map(d=>({day:'2025-12-'+d})))
  const altered = (change: object) => futuReceipt(['cts4','daily',hk],async()=>JSON.stringify({
    ...result, checks:[{...check,...change}],
  }))
  for (const patch of [
    {note:'permission_denied'}, {note:'prior_local_days'}, {last:'2025-12-29'},
    {points:check.points!.slice(1)}, {points:check.points!.toReversed()},
    {points:check.points!.map((p,i)=>i===1 ? {...p,close_price:1234} : p)},
    {points:check.points!.map((p,i)=>i===1 ? check.points![0] : p)},
    {last:'2025-12-29',points:[...check.points!.slice(0,3),{day:'2025-12-29'}]},
  ]) expect((await altered(patch)).outcome).toBe('invalid')
})
