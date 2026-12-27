import test from 'node:test'
import assert from 'node:assert/strict'
import { combineCalendar } from './calendar.mjs'
import { accessStatus, enrichCalendar, matchHistory, projectCalendar } from './futunn.mjs'

const receivedAt = '2026-12-27T17:36:00.000Z'
const observedAt = '2026-12-27T17:36:01.000Z'
const now = Date.parse('2026-12-27T17:36:02Z')
const url = 'https://news.futunn.com/new-calendar/detail?indicatorId='
const nfp = {
  edbIndexCode: 'G0000070', indicatorId: 75, country: '美国', eventAt: '2027-01-08T13:30:00.000Z',
  unit: null, dataDate: null, previous: -0.6, forecast: 7, present: null,
}
const pmi = {
  edbIndexCode: 'M0017126', indicatorId: 534, country: '中国', eventAt: '2026-12-31T01:30:00.000Z',
  unit: null, dataDate: null, previous: 49.4, forecast: 49.5, present: null,
}
const history = {
  release_time: '2026-12-31 09:30:00', data_time: '2026-12-01', unit_type: 'VALUE',
  previous_value: '49.4', predict_value: '49.3', value: null,
}
const match = (row, overrides = {}) => {
  const payroll = row.edbIndexCode === 'G0000070'
  const wind = { country: row.country, edbIndexCode: row.edbIndexCode, frequency: '月',
    publishDateTime: row.eventAt, dataDate: '2026-12', unit: payroll ? '千人' : '%',
    previous: payroll ? -6 : 49.4, forecast: payroll ? null : 49.45, present: null, ...overrides }
  const result = combineCalendar({ kind: 'indicators', receivedAt, rows: [wind], result: 'matched', consensus: null },
    { tool: 'quote_economic_calendar_search', receivedAt, observations: [row] }, now)
  assert.equal(result.rows[0], wind)
  assert.equal(result.consensus, null)
  return result.crossCheck.rows[0]
}

test('同日同刻的非农热门记录证明万人口径，保留原始值、零、空及千人换算', async () => {
  const search = { country: 'United States', event_text: 'Seasonally Adjusted Nonfarm Payrolls',
    event_time: Date.parse(nfp.eventAt) / 1000, detail_url: url + '75&ignored=private', previous: '-0.6', predictive: '7' }
  const observations = projectCalendar([search], 'nfp', '2027-01-08')
  assert.deepEqual(observations, [nfp])
  const calls = []
  await enrichCalendar([{ observations }], 'nfp', '2027-01-08', async (tool, args) => {
    calls.push([tool, args])
    const data = tool === 'quote_economic_calendar_hot'
      ? [{ ...search, event_text: 'U.S. Seasonally Adjusted Nonfarm Payrolls', unit: '10,000 people' }]
      : [{ ...history, data_time: '2026-11-01', release_time: '2026-12-04 21:30:00' }]
    return { structuredContent: { ret_code: 0, data } }
  }, () => Date.parse(observedAt))
  assert.equal(calls[0][1].date, '20270108')
  assert.equal(calls[1][1].indicator_id, 1003000006)
  const item = match(observations[0])
  assert.equal(item.futunn.evidence.periodSource, 'bls_schedule')
  assert.equal(item.futunn.evidence.unitSource, 'futunn_hot')
  assert.deepEqual(item.futunn.evidence.raw, { dataDate: null, unit: null })
  assert.deepEqual(item.fields.previous, { wind: -6, futunn: -0.6, result: 'equal', futunnInWindUnit: -6 })
  assert.deepEqual(item.fields.forecast, { wind: null, futunn: 7, result: 'missing', futunnInWindUnit: 70 })
  assert.equal(match({ ...nfp, previous: 0 }, { previous: 0 }).fields.previous.result, 'equal')
  assert.doesNotMatch(JSON.stringify(item), /private/)
})

test('四个 CPI 详情编号分别校验，不能把季调环比的证据用于另一指标', () => {
  for (const [edbIndexCode, indicatorId, previous] of [
    ['G0000032', 230, -0.1], ['G0000034', 233, 0.2], ['G0000027', 234, 3.7], ['G0000029', 232, 2.9],
  ]) {
    const row = { ...nfp, eventAt: '2027-01-13T13:30:00.000Z', edbIndexCode, indicatorId, previous, forecast: null }
    const item = match(row, { previous })
    assert.equal(item.futunn.dataDate, '2026-12')
    assert.equal(item.futunn.unit, '%')
    assert.equal(item.futunn.evidence.unitSource, 'futunn_detail')
    assert.equal(item.fields.previous.result, 'equal')
    assert.equal(match({ ...row, indicatorId: 75 }).result, 'candidate_only')
  }
})

test('制造业 PMI 由同刻历史取月份，按 0–100 指数读数比较，预测冲突不合并', () => {
  const item = match({ ...pmi, history: { ...matchHistory(pmi, [history]), observedAt } })
  assert.equal(item.futunn.evidence.periodSource, 'futunn_macro_history')
  assert.equal(item.futunn.unit, '指数读数')
  assert.equal(item.fields.previous.result, 'equal')
  assert.equal(item.fields.forecast.result, 'source_conflict')
  assert.equal(item.fields.forecast.wind, 49.45)
  assert.equal(item.fields.forecast.futunn, 49.5)
  assert.equal(item.futunn.evidence.history.forecast, 49.3)
  assert.equal(match(pmi).result, 'candidate_only')
})

test('不凭月份推算发布时间，错时、重复、冲突、异常格式不补齐或不判通过', () => {
  const proof = { ...matchHistory(pmi, [history]), observedAt }
  for (const patch of [{ release_time: '2026-12-31 09:33:00' }, { data_time: '2026-12-10' },
    { data_time: 123456 }, { unit_type: 'UNKNOWN' }, { previous_value: '1,000' }]) {
    assert.equal(matchHistory(pmi, [{ ...history, ...patch }]), undefined)
  }
  assert.equal(matchHistory(pmi, [history, history]), undefined)
  for (const patch of [{ observedAt: '2027-01-01T00:00:00.000Z' }, { dataDate: '2026-11' },
    { present: 51 }, { previous: 49.3 }, { unitType: 'PERCENT' }, { indicatorId: 1003000006 }]) {
    assert.equal(match({ ...pmi, history: { ...proof, ...patch } }).result, 'candidate_only')
  }
  const other = match({ ...nfp, eventAt: '2027-02-05T13:30:00.000Z' })
  assert.equal(other.futunn.dataDate, null)
  assert.ok(other.gaps.includes('period_missing'))
  for (const patch of [{ dataDate: '2026-11' }, { unit: '千人' }, { unknownUnit: true },
    { hot: { unit: '%', eventAt: nfp.eventAt, observedAt } }, { indicatorId: null }]) {
    assert.equal(match({ ...nfp, ...patch }).result, 'candidate_only')
  }
})

test('只接受富途官方详情的唯一数字编号，附加工具失败不影响原始记录或永久权限', async () => {
  const search = { country: 'United States', event_text: 'Seasonally Adjusted Nonfarm Payrolls',
    event_time: Date.parse(nfp.eventAt) / 1000 }
  for (const detail_url of [url + '75&indicatorId=534', url + 'anything',
    url.replace('futunn.com', 'futunn.com.example.org') + '75', 'http://news.futunn.com/new-calendar/detail?indicatorId=75']) {
    assert.equal(projectCalendar([{ ...search, detail_url }], 'nfp', '2027-01-08')[0].indicatorId, undefined)
  }
  const pages = [{ observations: [nfp] }]
  let calls = 0
  await enrichCalendar(pages, 'nfp', '2027-01-08', async () => { calls++; throw Error('unavailable') })
  assert.equal(calls, 1)
  assert.equal(pages[0].enrichmentIncomplete, true)
  assert.equal(pages[0].observations[0].unit, null)
  const entry = { authStatus: 'oAuth', tools: { quote_economic_calendar_search: {}, quote_macro_indicator_history: {},
    quote_economic_calendar_hot: {} } }
  assert.equal(accessStatus(entry, 'futunn-cross').stopped, undefined)
  assert.equal(accessStatus(entry).stopped, 'unexpected_tools')
  entry.tools.extra = {}
  assert.equal(accessStatus(entry, 'futunn-cross').stopped, 'unexpected_tools')
})
