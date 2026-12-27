import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { combineCalendar, probe, shouldCrossCheck } from './calendar.mjs'

const day = '2027-03-31'
const query = ['--personal-study', 'indicators', '中国', day]
const pipe = ['--cross-check', '-']
const row = { country: '中国', edbIndexCode: 'M0017126', indicatorName: '3月官方制造业PMI(%)',
  publishDate: day, publishDateTime: day + 'T09:30:00+08:00', dataDate: '2027-03', frequency: '月',
  unit: '%', forecast: 49.45, previous: 0, present: null }
const group = (...rows) => [{ country: '中国', ecoIndexBeanList: rows }]
const at = '2027-03-29T00:30:00.000Z'
const now = () => Date.parse('2027-03-31T12:00:00Z')
const candidate = { country: '中国', edbIndexCode: 'M0017126', eventAt: day + 'T01:30:00Z',
  dataDate: '2027-03', unit: '%', forecast: 49.5, previous: 0, present: null }
const evidence = (rows = [candidate], receivedAt = at) => ({
  tool: 'quote_economic_calendar_search', result: 'calendar_observed', receivedAt, observations: rows,
})
const primary = { kind: 'indicators', result: 'matched', rows: [row], country: '中国', date: day,
  confirmsFirstRelease: false, receivedAt: at, consensus: null }
const cross = (record, main = primary) => combineCalendar(main, record, now()).crossCheck
const response = (options, data) => Response.json({ jsonrpc: '2.0', id: JSON.parse(options.body).id,
  result: { content: [{ type: 'text', text: JSON.stringify(data) }] } })

test('统一实时入口依次调用 Wind、富途，同一查询保留两侧独立的读数与接收时间', async () => {
  const calls = []
  const result = await probe(['--mac', 'cts4', ...query.slice(1)], {
    now: () => Date.parse(at) + 5,
    readMac: (file, args) => {
      calls.push([file, args])
      return JSON.stringify(calls.length === 1 ? group(row) : evidence())
    },
  })
  assert.deepEqual(calls, [
    ['./mac-source.sh', ['cts4', 'calendar', 'indicators', 'cn', day]],
    ['./mac-session.sh', ['cts4', 'futunn-cross', 'pmi', day]],
  ])
  assert.equal(result.provenance, 'wind_mcp_via_ssh')
  assert.equal(result.crossCheck.rows[0].fields.forecast.result, 'different')
  assert.equal(result.crossCheck.rows[0].futunn.receivedAt, at)
  assert.equal(result.rows[0].forecast, 49.45)
  assert.equal(result.consensus, null)
})

test('统一入口不允许任意 SSH 参数，不在主源失败时启用富途，富途失败时仍能读 Wind', async () => {
  const args = ['--mac', 'cts4', ...query.slice(1)]
  let count = 0
  const fail = () => { count++; throw Error('private') }
  for (const invalid of [['--mac', '-o', ...query.slice(1)], [...args, 'other'], [...args.slice(0, 4), '2027-02-30']]) {
    assert.equal((await probe(invalid, { readMac: fail })).result, 'usage')
  }
  assert.equal(count, 0)
  assert.equal((await probe(args, { readMac: fail })).crossCheck.result, 'skipped_primary')
  assert.equal(count, 1)
  const result = await probe(args, { readMac: file => file === './mac-source.sh' ? JSON.stringify(group(row)) : fail() })
  assert.equal(result.crossCheck.result, 'unavailable')
  assert.equal(result.primary, 'wind')
  assert.equal(result.rows[0].forecast, row.forecast)
  assert.doesNotMatch(JSON.stringify(result), /private/)
})

test('美联储决议按同一时刻交叉核对，重复记录和时间分歧单独标出', () => {
  const decision = { country: '美国', publishDateTime: '2027-01-28T03:00:00+08:00', eventName: '1月美联储公布利率决议' }
  const data = { ...primary, country: '美国', kind: 'events', rows: [decision] }
  const event = { country: '美国', eventType: 'fomc_decision', eventAt: '2027-01-27T19:00:00Z' }
  const ok = cross(evidence([event]), data)
  assert.equal(ok.rows[0].timeResult, 'equal')
  assert.equal(cross(evidence([{ ...event, eventAt: '2027-01-27T19:30:00Z' }]), data).rows[0].timeResult, 'different')
  assert.equal(cross(evidence([event]), { ...data, rows: [decision, decision] }).result, 'ambiguous')
  assert.equal(cross(evidence([event]), { ...data, rows: [{ ...decision, eventName: '美联储主席讲话' }] }).result, 'not_applicable')
})

test('Wind 成功后才读富途。记录实取时点与差异，保留零和空值，不改写主源', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(at) })
  const calls = []
  const result = await probe([...query, ...pipe], {
    credential: () => 'private-fixture',
    request: (_, opts) => { calls.push('wind'); return response(opts, group(row)) },
    stdin: () => {
      calls.push('futunn')
      return '{"authenticated":true,"restricted":true,"tools":3}\n' + JSON.stringify(evidence())
    },
    now,
  })
  assert.deepEqual(calls, ['wind', 'futunn'])
  assert.equal(result.primary, 'wind')
  assert.equal(result.source, 'Wind Alice 万得金融数据服务')
  assert.equal(result.result, 'matched')
  assert.equal(result.consensus, null)
  assert.equal(result.confirmsFirstRelease, false)
  assert.equal(result.rows[0].forecast, 49.45)
  const item = result.crossCheck.rows[0]
  assert.equal(item.futunn.receivedAt, at)
  assert.equal(item.fields.previous.result, 'equal')
  assert.equal(item.fields.present.result, 'missing')
  assert.deepEqual(item.fields.forecast, { wind: 49.45, futunn: 49.5, result: 'different' })
})

test('主源无数据、失败、未映射或时间不明时跳过交叉验证，不用富途替补', async () => {
  let reads = 0
  for (const data of [null, [], group({ ...row, edbIndexCode: 'other' }), group({ ...row, publishDateTime: null })]) {
    const result = await probe([...query, ...pipe], {
      credential: () => 'private-fixture',
      request: (_, opts) => data ? response(opts, data) : new Response(null, { status: 429 }),
      readCrossCheck: () => { reads++ },
    })
    assert.equal(shouldCrossCheck(result), false)
    assert.equal(result.crossCheck.result, !data || !data.length ? 'skipped_primary' : 'not_applicable')
    if (!data) assert.equal(result.result, 'rate_limited')
  }
  assert.equal(reads, 0)
})

test('缺口、错月、单位差异不能拿主源补齐，保留原始数值但不算一致或不一致', () => {
  for (const [patch, issue] of [[{ unit: null }, 'unit_missing'], [{ dataDate: null }, 'period_missing'],
    [{ dataDate: '2027-02' }, 'period_mismatch'], [{ unit: '点' }, 'unit_mismatch']]) {
    const item = cross(evidence([{ ...candidate, ...patch }])).rows[0]
    assert.equal(item.result, 'candidate_only')
    assert.ok(item.gaps.includes(issue))
    assert.deepEqual(item.fields.forecast, { wind: 49.45, futunn: 49.5, result: 'not_comparable' })
  }
  assert.equal(cross(evidence([])).result, 'no_match')
  assert.equal(cross(evidence([{ ...candidate, eventAt: day + 'T01:30:01Z' }])).result, 'no_match')
})

test('富途旧版个人观察不可自行补造单位或报告期，额外原文和账号信息不出现在结果中', () => {
  const old = { ...evidence(), observations: undefined, manufacturingMatches: 1, candidate: { hasOfficialLabel: true },
    personalStudy: { provider: 'futunn', eventAt: candidate.eventAt, forecast: 49.5, previous: 0,
      status: 'provider_forecast_only', title: 'private', detail_url: 'https://private.invalid/' } }
  const result = cross(old)
  assert.deepEqual(result.rows[0].gaps, ['period_missing', 'unit_missing'])
  assert.doesNotMatch(JSON.stringify(result), /private/)
})

test('严格区分同刻同名异码与同刻同码重复，不跨记录拼接，也不将修订覆盖首报', () => {
  const jobs = { ...row, country: '美国', unit: '千人', edbIndexCode: 'G0000070', indicatorName: '非农', present: 214 }
  const main = { ...primary, rows: [jobs], country: '美国', receivedAt: day + 'T02:00:00Z',
    releaseCheck: { useAsFirstRelease: false, comparisons: [{ result: 'different' }] } }
  const obs = { ...candidate, country: '美国', unit: '千人', edbIndexCode: jobs.edbIndexCode, present: 178 }
  const later = evidence([obs], main.receivedAt)
  const result = combineCalendar(main, later, now())
  assert.deepEqual(result.releaseCheck, main.releaseCheck)
  assert.equal(result.rows[0].present, 214)
  assert.equal(result.crossCheck.rows[0].fields.present.result, 'different')
  assert.equal(result.crossCheck.rows[0].fields.forecast.result, 'after_event')
  assert.equal(cross(later, { ...main, rows: [jobs, jobs] }).result, 'ambiguous')
  assert.equal(cross(evidence([candidate, { ...candidate, forecast: null }])).result, 'ambiguous')
  assert.equal(cross(evidence([{ ...candidate, edbIndexCode: 'G0000032', country: '美国' }])).result, 'no_match')
})

test('未来采样时间、无时区、无效日期、提前出现实际值及错误类型均不得通过', () => {
  for (const invalid of [evidence([candidate], '2028-02-01T00:00:00Z'), evidence([candidate], '2027-02-30T00:00:00Z'),
    evidence([candidate], '2027-02-01T00:00:00'), evidence([{ ...candidate, present: 0 }]),
    evidence([{ ...candidate, eventAt: '' }]), evidence([{ ...candidate, forecast: '0' }]), 'raw secret']) {
    const result = cross(invalid)
    assert.equal(result.result, 'invalid_evidence')
    assert.doesNotMatch(JSON.stringify(result), /secret/)
  }
  const exactTime = cross(evidence([candidate], candidate.eventAt))
  assert.equal(exactTime.rows[0].fields.forecast.result, 'after_event')
  assert.equal(cross(evidence(), { ...primary, receivedAt: null }).rows[0].fields.forecast.result, 'time_unverified')
})

test('Mac 原始数组与独立富途文件可同时使用，拒绝双重消费 stdin 或为财经事件填指标', async () => {
  const normalize = ['--normalize', ...query.slice(1)]
  const read = async (path, main) => {
    assert.equal(path, 'test.jsonl')
    assert.equal(main.provenance, 'caller_supplied')
    return JSON.stringify(evidence())
  }
  const result = await probe([...normalize, '--cross-check', 'test.jsonl'], {
    stdin: () => JSON.stringify(group(row)), readCrossCheck: read, now,
  })
  assert.equal(result.crossCheck.rows[0].beforeEvent.wind, null)
  assert.equal(result.crossCheck.rows[0].fields.previous.result, 'equal')
  for (const args of [[...normalize, ...pipe], ['--normalize', 'events', '美国', day, ...pipe],
    [...query, '--cross-check'], [...query, '--cross-check', ''], [...query, '--unknown', '-']]) {
    assert.equal((await probe(args)).result, 'usage')
  }
})

test('CLI 富途文件不可读时保留 Wind 原始数据，缺省不启动富途，错误不回显路径', () => {
  const file = fileURLToPath(new URL('./calendar.mjs', import.meta.url))
  const invoke = (...args) => spawnSync(process.execPath, [file, '--normalize', ...query.slice(1), ...args],
    { input: JSON.stringify(group(row)), encoding: 'utf8', env: { HOME: '/nonexistent' } })
  const degraded = invoke('--cross-check', '/nonexistent/private-fixture.json')
  assert.equal(degraded.status, 0)
  const record = JSON.parse(degraded.stdout)
  assert.equal(record.crossCheck.result, 'unavailable')
  assert.equal(record.rows[0].forecast, 49.45)
  assert.doesNotMatch(degraded.stdout + degraded.stderr, /private-fixture/)
  assert.equal(JSON.parse(invoke().stdout).crossCheck.result, 'not_requested')
  assert.equal(invoke(...pipe).status, 2)
})
