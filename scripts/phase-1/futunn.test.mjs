import test from 'node:test'
import assert from 'node:assert/strict'
import { accessStatus, observeBars, observeCalendar, observeSnapshot, payload, projectCalendar, readMarket, searchCalendar } from './futunn.mjs'

const hk = time => Date.parse('2026-12-28T' + time + '+08:00')
const day = '2026-12-28'
const us = { event_time: hk('21:30') / 1000, country: 'United States', previous: '0.0', predictive: null,
  announce: null, detail_url: 'secret', event_text: 'Seasonally Adjusted <em>Nonfarm</em> Payrolls' }

test('富途只选官方制造业及季调非农总量，保留真实零和缺口，禁止跨日或用事件日期代填报告期', () => {
  const [row] = projectCalendar([us, { ...us, event_text: 'Private Nonfarm Payrolls' },
    { ...us, event_time: us.event_time + 86400 }], 'nfp', day)
  assert.deepEqual(row, { edbIndexCode: 'G0000070', country: '美国', eventAt: '2026-12-28T13:30:00.000Z',
    dataDate: null, unit: null, previous: 0, forecast: null, present: null })
  const names = ['China’s Composite PMI', 'China Non-Manufacturing PMI', "China's official manufacturing <em>PMI</em>"]
  const candidates = projectCalendar(names.map(event_text => ({ ...us, country: 'China', event_text })), 'pmi', day)
  assert.deepEqual(candidates.map(v => v.edbIndexCode), ['M0017126'])
  assert.throws(() => projectCalendar([{ ...us, event_time: 0 }], 'nfp', day))
  assert.throws(() => projectCalendar([{ ...us, announce: 'unknown' }], 'nfp', day))
})

test('富途 CPI 只接受明确季调、周期及核心口径，不混入绝对指数，时刻相同也分别保留', () => {
  const names = ['US Seasonally Adjusted CPI Month-on-Month', 'US Seasonally Adjusted Core CPI Month-over-Month Rate',
    'Unadjusted CPI Year-on-Year Rate', 'Unadjusted Core CPI Year-on-Year Rate', 'Unadjusted CPI', 'CPI MoM']
  const rows = projectCalendar(names.map(event_text => ({ ...us, report_period: '2026-11', unit: '%', event_text })), 'cpi', day)
  assert.deepEqual(rows.map(v => v.edbIndexCode), ['G0000032', 'G0000034', 'G0000027', 'G0000029'])
  assert.equal(rows[0].dataDate, '2026-11')
  assert.doesNotMatch(JSON.stringify(rows), /secret|event_text/)
})

test('按富途分页指针读取并限制页数，丢弃游标与无关日期，停在目标日之后', async () => {
  const calls = [], result = []
  const page = (data, cursor) => ({ structuredContent: { ret_code: 0, data, pagination: { next_key: cursor, has_more: true } } })
  await searchCalendar('nfp', day, async args => {
    calls.push(args)
    return calls.length === 1 ? page([{ ...us, event_time: us.event_time - 86400 }], 'cursor')
      : page([us, { ...us, event_time: us.event_time + 86400 }], 'other')
  }, x => result.push(x))
  assert.equal(calls[0].keyword, 'Nonfarm')
  assert.equal(calls[1].next_key, 'cursor')
  assert.deepEqual(result.map(r => r.observations.length), [0, 1])
  assert.doesNotMatch(JSON.stringify(result), /cursor|secret/)
  const bounded = []
  await searchCalendar('nfp', day, async () => page([us], String(bounded.length)), x => bounded.push(x))
  assert.equal(bounded.length, 3)
  assert.equal(bounded[2].truncated, true)
})

test('FOMC 用财经事件搜索，只标出决议，声明、讲话和发布会不重复计入', async () => {
  const titles = ['FOMC Statement', "The Federal Reserve's <em>FOMC</em> announces its interest-rate decision.",
    'FOMC Press Conference', 'FOMC voter gives a speech']
  const result = []
  await searchCalendar('fomc', day, async args => {
    assert.equal(args.search_type, 3)
    return { structuredContent: { ret_code: 0, data: titles.map(event_text => ({ ...us, event_text })) } }
  }, v => result.push(v))
  assert.deepEqual(result[0].observations.map(r => r.eventType), ['fomc_decision'])
})
const section = (start, end) => ({ begin_timestamp: hk(start) / 1000, end_timestamp: hk(end) / 1000 })
const state = { code: 'HK.00700', market_state: 'MORNING', time_date: 20261228,
  trade_section: [section('09:30', '12:00'), section('13:00', '16:00')] }
const bars = (a = '10:13', b = '10:14') => ({
  kline_list: [a, b].map(t => ({ code: state.code, date: 20261228, time_key: hk(t), close_price: 12345 })),
})

test('后台缺少服务、未确认 OAuth 和工具范围变化分别停止且不输出工具详情', () => {
  const tools = { quote_market_state: {}, quote_cur_kline: {}, quote_economic_calendar_search: {} }
  assert.equal(accessStatus(undefined).stopped, 'server_not_listed')
  assert.equal(accessStatus({ tools }).stopped, 'oauth_unconfirmed')
  assert.equal(accessStatus({ authStatus: 'oAuth', tools }).stopped, undefined)
  const changed = accessStatus({ authStatus: 'oAuth', tools: { ...tools, extra_private_tool: {} } })
  assert.equal(changed.stopped, 'unexpected_tools')
  assert.doesNotMatch(JSON.stringify(changed), /private_tool/)
})

test('富途 MCP 只接受业务成功的数据，错误响应即使含上次行情也拦截', () => {
  const ok = { ret_code: 0, data: { market_state_list: [state] } }
  const text = { content: [{ text: JSON.stringify(ok) }] }
  assert.deepEqual(readMarket(payload(text)), state)
  assert.deepEqual(readMarket(payload({ structuredContent: ok })), state)
  for (const bad of [{ ...text, isError: true }, { ...text, structuredContent: { ...ok, ret_code: -3 } },
    { structuredContent: { data: ok.data } }, { content: [{ text: 'secret' }] }]) assert.equal(payload(bad), null)
  for (const bad of [[], [state, state], [{ ...state, code: 'US.OTHER' }], [{ ...state, market_state: 'NONE' }]]) {
    assert.equal(readMarket({ market_state_list: bad }), null)
  }
})

test('盘中临时会话只许状态、快照和分钟线，不改变默认三项范围', () => {
  const tools = { quote_market_state: {}, quote_market_snapshot: {}, quote_cur_kline: {} }
  const entry = { tools, authStatus: 'oAuth' }
  assert.equal(accessStatus(entry, 'futunn-window').stopped, undefined)
  assert.equal(accessStatus(entry).stopped, 'unexpected_tools')
  assert.equal(accessStatus({ ...entry, tools: { ...tools, other: {} } }, 'futunn-window').stopped, 'unexpected_tools')
})

test('快照仅测同一时段的时间差，不输出价格，不认定交易所传输延迟', () => {
  const at = hk('10:15:01')
  const data = { snapshot_list: [{ code: state.code, update_time: at - 721, price: 99999 }] }
  const row = observeSnapshot(state, data, at)
  assert.equal(row.snapshotAgeMs, 721)
  assert.equal(row.feedDelayVerified, false)
  assert.doesNotMatch(JSON.stringify(row), /99999/)
  assert.equal(observeSnapshot({ ...state, market_state: 'CLOSED' }, data, at).snapshotAgeMs, null)
  for (const patch of [{ code: 'HK.00001' }, { update_time: 0 }, { update_time: at + 1 },
    { update_time: hk('09:15') }, { update_time: at - 86400000 }]) {
    const result = observeSnapshot(state, { snapshot_list: [{ ...data.snapshot_list[0], ...patch }] }, at)
    assert.equal(result.result, 'check_manually')
    assert.ok(result.snapshotAgeMs == null)
  }
})

test('仅同一连续时段计算末根分钟线的时间差，不能据此确认数据源延迟', () => {
  const result = observeBars(state, bars(), hk('10:14:21'))
  assert.equal(result.lastBarAgeMs, 21000)
  assert.equal(result.feedDelayVerified, false)
  assert.equal(result.window, 'in_session')
  assert.doesNotMatch(JSON.stringify(result), /12345/)
  const afternoon = { ...state, market_state: 'AFTERNOON' }
  assert.equal(observeBars(afternoon, bars('13:10', '13:11'), hk('13:12')).lastBarAgeMs, 60000)
  for (const market_state of ['REST', 'CLOSED']) {
    const closed = observeBars({ ...state, market_state }, bars(), hk('17:00'))
    assert.equal(closed.lastBarAgeMs, null)
    assert.equal(closed.window, 'outside_session')
  }
})

test('拒绝未来时间、错标的、错误单位、跳分钟、跨午休、无交易时段及收市边界', () => {
  const bad = [
    observeBars(state, bars(), hk('10:13:59')),
    observeBars(state, bars('10:12'), hk('10:15')),
    observeBars({ ...state, code: 'HK.00001' }, bars(), hk('10:15')),
    observeBars({ ...state, time_date: 20261227 }, bars(), hk('10:15')),
    observeBars({ ...state, trade_section: [] }, bars(), hk('10:15')),
    observeBars(state, bars('11:58', '11:59'), hk('12:00')),
    observeBars({ ...state, market_state: 'AFTERNOON', trade_section: [section('09:30', '16:00')] },
      bars('11:59', '12:00'), hk('13:01')),
  ]
  for (const patch of [{ code: 'HK.00001' }, { time_key: hk('10:13') / 1000 }, { date: 20261229 }, { close_price: null }]) {
    const data = bars()
    Object.assign(data.kline_list[0], patch)
    bad.push(observeBars(state, data, hk('10:15')))
  }
  assert.ok(bad.every(r => r.result === 'check_manually' && r.lastBarAgeMs == null))
})

const scheduled = Date.parse('2026-12-31T09:30:00+08:00')
const event = { event_time: scheduled / 1000, country: 'CN', event_text: 'China Manufacturing PMI',
  predictive: '0', previous: '12345', unit: '', announce: null, detail_url: 'https://private.invalid/' }
const calendar = (rows, at = scheduled - 1) => observeCalendar(rows, at, true)

test('同刻 PMI 逐条区分，调查证据不能跨记录拼合，零预测有值但仍不作共识', () => {
  const rows = [event, ...['China Non-Manufacturing PMI', '中国综合PMI', '财新制造业PMI', '非製造業PMI'].map(
    event_text => ({ ...event, event_text, predictive: '--', unit: '%', survey_time: 'private', source: 'private' }))]
  const result = calendar(rows)
  assert.equal(result.scheduledMatches, 5)
  assert.equal(result.manufacturingMatches, 1)
  assert.equal(result.forecastBeforeEvent, 1)
  assert.deepEqual(result.candidate, { hasForecast: true, hasPrevious: true, hasUnit: false, hasSource: false,
    hasSurveyTime: false, hasDecember: false, hasOfficialLabel: false, hasDetailLink: true })
  assert.equal(result.consensus, null)
  assert.equal(result.eligibleForModel, false)
  assert.doesNotMatch(JSON.stringify(result), /private|12345|China/)
})

test('已公布、晚到、单位错误、日期偏移和多个同口径候选均不可放行', () => {
  for (const at of [scheduled, scheduled + 1]) assert.equal(calendar([event], at).forecastBeforeEvent, 0)
  for (const announce of [0, '0', '42', '--']) assert.equal(calendar([{ ...event, announce }]).futureUnannounced, 0)
  assert.equal(calendar([{ ...event, event_time: scheduled }]).result, 'check_manually')
  assert.equal(calendar([{ ...event, event_time: event.event_time + 1 }]).scheduledMatches, 0)
  assert.equal(calendar([{ ...event, country: 'US' }]).manufacturingMatches, 0)
  assert.equal(calendar([event, event]).candidate, undefined)
  const official = calendar([{ ...event, event_text: '中国12月官方制造业PMI', source: 'test', survey_time: 1, unit: '%' }])
  assert.ok(official.candidate.hasDecember && official.candidate.hasOfficialLabel)
  assert.equal(official.consensus, null)
  const english = calendar([{ ...event, event_text: 'China Official Manufacturing PMI' }])
  assert.ok(english.candidate.hasOfficialLabel && !english.candidate.hasDecember)
})

test('仅明确选择个人研究才可见单条候选数值，禁止转为调查共识或带出链接和账号', () => {
  const row = { ...event, event_text: 'China Official Manufacturing PMI', predictive: '0', previous: '47.1' }
  const study = rows => observeCalendar(rows, scheduled - 10, true, true)
  assert.equal(calendar([row]).personalStudy, undefined)
  assert.deepEqual(study([row]).personalStudy, { forecast: 0, previous: 47.1, provider: 'futunn',
    eventAt: new Date(scheduled).toISOString(), status: 'provider_forecast_only', surveyVerified: false })
  assert.equal(study([row]).consensus, null)
  assert.doesNotMatch(JSON.stringify(study([row])), /private|China Official/)
  for (const rows of [[row, row], [event], [{ ...row, announce: '0' }], [{ ...row, predictive: '101' }],
    [{ ...row, previous: '47.1%' }], [{ ...row, previous: null }]]) assert.ok(study(rows).personalStudy == null)
})
