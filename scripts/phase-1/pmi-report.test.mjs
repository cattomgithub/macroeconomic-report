import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { probe as calendar } from './calendar.mjs'
import { pmiExpectation } from './pmi-expectation.mjs'
import { report, scenario } from './pmi-report.mjs'

const file = new URL('../../docs/phase-1/pmi-2026-12-observation.json', import.meta.url)
const saved = () => JSON.parse(readFileSync(file, 'utf8'))
const before = Date.parse('2026-12-30T08:00:00+08:00')
const after = Date.parse('2026-12-31T09:40:00+08:00')
const realSnapshot = saved()

test('冻结的 4 家机构范围与三个来源的分歧区间分离，保留 Wind 主基准和各自时间', () => {
  const plan = pmiExpectation(realSnapshot, { now: before })
  assert.deepEqual(plan.primary, { code: 'M0331594', source: 'Wind 一致预测', value: 49.45, min: 49, max: 49.7,
    institutions: 4, receivedAt: realSnapshot.wind.panel.receivedAt })
  assert.deepEqual(plan.disagreementRange, { min: 49.3, max: 49.5, sourceCount: 3 })
  assert.equal(plan.crossChecks.calendar.indicatorId, 534)
  assert.equal(plan.crossChecks.macro.indicatorId, 1003000042)
  assert.equal(plan.consensus, null)
})

test('逐项差值为公布值减预测，含相等、两个端点和落在机构范围但高于三条预测的情形', () => {
  for (const [value, inside, wind, calendar, macro] of [
    [49.2, false, -0.25, -0.3, -0.1],
    [49.3, true, -0.15, -0.2, 0],
    [49.4, true, -0.05, -0.1, 0.1],
    [49.45, true, 0, -0.05, 0.15],
    [49.5, true, 0.05, 0, 0.2],
    [49.6, false, 0.15, 0.1, 0.3],
    [49.8, false, 0.35, 0.3, 0.5],
  ]) {
    const out = scenario(realSnapshot, value, before)
    assert.equal(out.result, 'scenario')
    assert.equal(out.inDisagreementRange, inside)
    assert.deepEqual(Object.values(out.differences).map(d => d.points), [wind, calendar, macro])
    for (const d of Object.values(out.differences)) {
      assert.equal(d.direction, d.points === 0 ? '持平' : d.points > 0 ? '高于' : '低于')
      assert.ok(out.text.includes(d.signed + ' 个指数点'))
      if (d.points === 0) assert.equal(d.signed, '0.00')
    }
    assert.match(out.text, /假设情景.*Wind 一致预测 49.45.*富途日历预测 49.5.*富途宏观历史预测 49.3/)
    assert.doesNotMatch(out.text, /超预期|不及预期|百分点|百分比/)
  }
  assert.deepEqual(realSnapshot, saved())
})

test('单个富途缺失或晚到不代填，另一条有效信息继续保留；零值与无分歧分别处理', () => {
  const snapshot = saved()
  snapshot.futunn.calendar.receivedAt = snapshot.publishAt
  const partial = scenario(snapshot, 49.4, after)
  assert.equal(partial.differences.calendar, null)
  assert.equal(partial.differences.macro.points, 0.1)
  assert.deepEqual(partial.disagreementRange, { min: 49.3, max: 49.45, sourceCount: 2 })
  assert.match(partial.text, /富途日历缺少有效事前预测/)
  snapshot.futunn.macro.forecast = null
  const single = scenario(snapshot, 49.4, after)
  assert.equal(single.disagreementRange, null)
  assert.equal(single.inDisagreementRange, null)
  assert.equal(single.differences.wind.points, -0.05)
  assert.doesNotMatch(single.text, /分歧区间/)
  const equal = saved()
  equal.futunn.calendar.forecast = equal.futunn.macro.forecast = 49.45
  assert.equal(scenario(equal, 49.45, before).disagreementRange, null)
  equal.futunn.macro.forecast = 0
  assert.equal(scenario(equal, 0, before).differences.macro.points, 0)
  equal.futunn.macro.indicatorId = 534
  assert.equal(scenario(equal, 49, before).differences.macro, null)
})

test('不以其他来源替代 Wind，拒绝错误编号、错月、失配、无效家数、越界及未来快照', () => {
  for (const corrupt of [
    s => { s.code = 'other' }, s => { delete s.windSeries }, s => { s.windSeries.value = 'M0017126' }, s => { s.wind.panel.period = '2026-11' },
    s => { s.wind.panel.max = 49.3 }, s => { s.wind.panel.min = null }, s => { s.wind.panel.institutions = 0 },
    s => { s.wind.panel.institutions = 1.5 }, s => { s.wind.forecast = 49.5 }, s => { s.wind.panel.value = null },
    s => { s.wind.panel.receivedAt = s.publishAt }, s => { s.wind.receivedAt = '2026-12-28T01:30:00' },
    s => { s.wind.panel.receivedAt = '2026-12-31T08:00:00+08:00' }, s => { s.result = 'not_pre_release' },
    s => { s.publishAt = '2027-01-01T09:30:00+08:00' },
  ]) {
    const snapshot = saved()
    corrupt(snapshot)
    assert.equal(scenario(snapshot, 49.4, before).result, 'unverified_snapshot')
  }
  for (const value of [null, '', '49.4', NaN, Infinity, 101, -1]) assert.throws(() => scenario(realSnapshot, value, before))
})

test('主日历的更新或出现公布值不会覆盖历史快照，也不会触发事后取预测', async () => {
  const live = { edbIndexCode: 'M0017126', country: '中国', indicatorName: '12月官方制造业PMI(%)', unit: '%',
    source: '国家统计局', frequency: '月', publishDateTime: realSnapshot.publishAt, publishDate: realSnapshot.day,
    dataDate: '2026-12', forecast: 49.9, present: 49.4 }
  const query = row => calendar(['--normalize', 'indicators', '中国', realSnapshot.day], {
    stdin: () => JSON.stringify([{ country: '中国', ecoIndexBeanList: [row] }]), now: () => after,
  })
  const out = await query(live)
  assert.equal(out.pmiExpectation.primary.value, 49.45)
  assert.equal(out.rows[0].forecast, 49.9)
  assert.equal(out.pmiExpectation.differences, undefined)
  assert.equal((await query({ ...live, publishDateTime: '2026-12-31T10:00:00+08:00' })).pmiExpectation, undefined)
  assert.equal((await query({ ...live, dataDate: '2026-03' })).pmiExpectation, undefined)
})

const url = 'https://www.stats.gov.cn/sj/zxfb/202612/t20261231_1234567.html'
const page = (stamp = '09:30', cell = '49.4') => new Response(
  '<title>2026年12月中国采购经理指数运行情况 - 国家统计局</title>' +
  '<meta name="PubDate" content="2026-12-31 ' + stamp + ':00">' +
  '<p>2026/12/31 ' + stamp + '</p><p>12月份，制造业采购经理指数（PMI）为49.4%，较上月持平。</p>' +
  '<p>表1 中国制造业PMI及构成指数（经季节调整）</p><table><tr><td>单位：%</td></tr><tr><td>PMI</td></tr>' +
  '<tr><td>2026年12月</td><td>' + cell + '</td>' + '<td>50.0</td>'.repeat(5) + '</tr></table>',
  { headers: { 'Content-Type': 'text/html' } })

test('未发布不联网，目录和原稿通过后才输出预期差，拒绝矛盾的正文和表格', async () => {
  const calls = []
  const request = async path => {
    calls.push(path)
    return path === url ? page() : new Response('<a href="' + url + '">2026年12月中国采购经理指数运行情况</a>',
      { headers: { 'content-type': 'text/html' } })
  }
  const waiting = await report(realSnapshot, { request, now: () => before })
  assert.equal(waiting.result, 'pending_release')
  assert.equal(waiting.differences, undefined)
  assert.equal(calls.length, 0)
  const done = await report(realSnapshot, { request, now: () => after })
  assert.equal(done.result, 'compared')
  assert.deepEqual(calls, ['https://www.stats.gov.cn/sj/zxfb/', url])
  assert.match(done.text, /国家统计局.*−0.05.*−0.10.*\+0.10/)
  assert.equal(done.official.source, url)
  assert.equal(done.inDisagreementRange, true)
  const bad = await report(realSnapshot, { now: () => after, url, request: async () => page('09:30', '49.8') })
  assert.equal(bad.result, 'check_manually')
  assert.equal(bad.differences, undefined)
})

test('实际发布时间提前则重查各来源接收时点，等时视为无效', async () => {
  const snapshot = saved()
  const options = { url, request: async () => page('09:20'), now: () => after }
  snapshot.futunn.calendar.receivedAt = '2026-12-31T09:20:00+08:00'
  assert.equal((await report(snapshot, options)).differences.calendar, null)
  snapshot.wind.panel.receivedAt = '2026-12-31T09:21:00+08:00'
  assert.equal((await report(snapshot, options)).result, 'unverified_snapshot')
})
