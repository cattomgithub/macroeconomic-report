import test from 'node:test'
import assert from 'node:assert/strict'
import { pmiPanel } from './wind.mjs'
import { audit } from './pmi-forecast.mjs'

const args = ['--personal-study', 'cts4', '2026-12-31']
const period = '2026-12'
const time = '2026-12-31T09:30:00+08:00'
const before = '2026-12-28T01:51:20+08:00'
const fixtures = [
  ['M0331594', '万得一致预测:中国:制造业PMI', 49.45],
  ['M0341791', '万得一致预测:中国:制造业PMI:最大值', 49.7],
  ['M0341809', '万得一致预测:中国:制造业PMI:最小值', 49],
  ['M0341845', '预测机构家数:中国:制造业PMI', 4],
]
const rows = () => fixtures.map(([code, name, value], i) => ({
  meta: { code, name, source: 'Wind', unit: i === 3 ? '家' : '%', freq: '月', updateDate: '20261208' },
  date: ['20261231'], value: [value],
}))
const response = metrics => ({ status: 0, stdout: JSON.stringify({ metrics, token: 'private' }) })
const panel = () => ({ ...pmiPanel(period, () => response(rows())), receivedAt: before })
const event = { country: '中国', source: '国家统计局', edbIndexCode: 'M0017126', dataDate: period,
  frequency: '月', unit: '%', forecast: 49.45, present: null, publishDate: args[2], publishDateTime: time }
const primary = { primary: 'wind', result: 'matched', receivedAt: before, rows: [event] }
const now = () => Date.parse(time) + 1000

test('四个 EDB 序列仅按正确报告期和指标编码核对，元数据更新日期不能当作调查截止', () => {
  let calls = 0
  const data = pmiPanel(period, (bin, cmd, options) => {
    calls++
    assert.deepEqual(JSON.parse(cmd[3]), { metricCodes: fixtures.map(r => r[0]), startDate: '2026-12-01', endDate: '2026-12-31' })
    assert.equal(options.env.WIND_API_KEY, undefined)
    return response(rows().reverse())
  })
  assert.equal(calls, 1)
  assert.equal(data.institutions, 4)
  assert.deepEqual([data.min, data.value, data.max], [49, 49.45, 49.7])
  assert.equal(data.updateDates.M0331594, '20261208')
  assert.equal(data.surveyCutoff, null)
  assert.equal(data.constituentsVerified, false)
  assert.doesNotMatch(JSON.stringify(data), /private/)
})

test('缺项、越界、错期、错单位、重复序列和非整数样本数均不能确认样本', () => {
  for (const alter of [
    r => r.pop(), r => { r[2] = r[3] }, r => { r[0].date[0] = '20261130' }, r => { r[1].value = [null] },
    r => { r[1].value[0] = 49 }, r => { r[3].meta.unit = '%' }, r => { r[2].meta.name = '非制造业' },
    r => { r[3].value = [0] }, r => { r[3].value = [4.5] }, r => { r[3].value = [1] },
  ]) {
    const metrics = rows()
    alter(metrics)
    assert.notEqual(pmiPanel(period, () => response(metrics)).result, 'panel_observed')
  }
  assert.equal(pmiPanel('2026-13', () => { throw Error() }).result, 'usage')
})

test('主日历与 EDB 相符仍并列保留两条富途预测，绝不合并成三票调查', async () => {
  const cross = { edbIndexCode: event.edbIndexCode, publishDateTime: time, gaps: [],
    fields: { forecast: { futunn: 49.5 }, present: { futunn: null } },
    futunn: { receivedAt: before, eventAt: time, dataDate: period, evidence: { indicatorId: 534,
      history: { indicatorId: 1003000042, dataDate: period, forecast: 49.3, observedAt: before } } } }
  const result = await audit(args, { query: async () => ({ ...primary, crossCheck: { result: 'compared', rows: [cross] } }), panel, now })
  assert.equal(result.result, 'wind_panel_matched')
  assert.equal(result.wind.forecast, 49.45)
  assert.equal(result.futunn.calendar.forecast, 49.5)
  assert.equal(result.futunn.macro.forecast, 49.3)
  assert.equal(result.futunn.conflict, true)
  assert.equal(result.consensus, null)
  assert.equal(result.expectation.primary.value, 49.45)
  assert.equal(result.expectation.crossChecks.calendar.value, 49.5)
  assert.equal(result.expectation.crossChecks.macro.value, 49.3)
  assert.deepEqual(result.expectation.disagreementRange, { min: 49.3, max: 49.5, sourceCount: 3 })
  const single = structuredClone(cross)
  delete single.futunn.evidence.history
  const fallback = await audit(args, { query: () => ({ ...primary, crossCheck: { rows: [single] } }), panel, now })
  assert.equal(fallback.expectation.crossChecks.calendar.value, 49.5)
  assert.equal(fallback.expectation.crossChecks.macro.value, null)
  assert.deepEqual(fallback.expectation.disagreementRange, { min: 49.45, max: 49.5, sourceCount: 2 })
})

test('未授权、日历失败和错指标不查 EDB，事后数据与不一致版本不能通过', async () => {
  const fail = () => { throw Error('unexpected call') }
  assert.equal((await audit([], { query: fail, panel: fail })).result, 'usage')
  for (const items of [[], [event, event], [{ ...event, unit: '人' }], [{ ...event, edbIndexCode: 'other' }]]) {
    assert.equal((await audit(args, { query: () => ({ ...primary, rows: items }), panel: fail })).result, 'unverified_event')
  }
  assert.equal((await audit(args, { query: () => ({ ...primary, result: 'auth' }), panel: fail })).result, 'calendar_unavailable')
  for (const [patch, expected] of [[{ receivedAt: time }, 'not_pre_release'], [{ value: 49.5 }, 'wind_difference'],
    [{ period: '2026-11' }, 'panel_unavailable']]) {
    const result = await audit(args, { query: () => primary, panel: () => ({ ...panel(), ...patch }), now })
    assert.equal(result.result, expected)
    assert.equal(result.consensus, null)
  }
})
