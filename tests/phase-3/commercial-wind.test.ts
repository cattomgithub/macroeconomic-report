import { expect, it, vi } from 'vitest'
import { windReceipt, validWindAction } from '../../server/collection/commercial/wind.ts'
import { coverage } from '../../server/collection/coverage.ts'

const dates = ['edb', '2024-02-27', '2024-03-04']
const sample = [...dates, 'market']
const secret = 'do-not-log'
const mock = (data: unknown, code: number | string = 0) =>
  vi.fn(async (_args: string[]) => ({ code, stdout: JSON.stringify(data) }))
const run = (metrics: unknown) => mock({ metrics, summary: secret })
const values = { date: ['20240229', '20240227'], value: [12345.6789, 23456.789], extra: secret }
const vix = { meta: { code: 'G0003892', name: '标准普尔500波动率指数(VIX)', source: '芝加哥期权交易所',
  freq: '日', updateDate: '20240322' }, ...values }
const copper = { meta: { code: 'S0029751', name: '现货结算价:LME铜', source: '伦敦金属交易所',
  unit: '美元/吨', currency: '美元', freq: '日' }, ...values }
const dxy = { meta: { code: 'M0000271', name: '美元指数', source: '行情', unit: '1973年3月=100', freq: '日' }, ...values }
const cnh = { meta: { code: 'M0290205', name: '即期汇率:美元兑离岸人民币(USDCNH)', source: '洲际交易所',
  freq: '日', unit: null }, ...values }

it('只允许已经结束的最多七个 UTC 自然日及预设品种组，非法请求不启动 CLI', async () => {
  const invoke = run([])
  const today = new Date().toISOString().slice(0, 10)
  for (const args of [[], ['edb'], ['call', ...dates.slice(1)], ['edb', today, today],
    ['edb', '2023-02-29', '2023-03-01'], ['edb', '2024-02-27', '2024-03-05'],
    ['edb', '2024-03-04', '2024-02-27'], ['edb', '2024-03', '2024-03'],
    [...sample, 'equity'], [...dates, 'G0003892'], [...dates, secret]]) {
    expect(validWindAction(args)).toBe(false)
    expect(await windReceipt(args, invoke)).toMatchObject({ provider: 'wind', action: 'invalid', outcome: 'invalid', calls: 0 })
  }
  expect(invoke).not.toHaveBeenCalled()
  expect(validWindAction(['edb', dates[1], dates[1]])).toBe(true)
})

it('一次查询只发送白名单中的一组 EDB 代码，返回顺序不影响映射，只保留观测范围与核验结论', async () => {
  const invoke = run([copper, dxy, cnh, vix])
  const result = await windReceipt(sample, invoke)
  expect(invoke).toHaveBeenCalledExactlyOnceWith(['scripts/cli.mjs', 'call', 'economic_get_indicator_series',
    JSON.stringify({ metricCodes: ['G0003892', 'M0000271', 'M0290205', 'S0029751'],
      startDate: dates[1], endDate: dates[2] })])
  expect(result).toMatchObject({ provider: 'wind', action: sample.join(':'), outcome: 'ok', calls: 1 })
  expect(result.receivedAt).toBe(new Date(result.receivedAt).toISOString())
  expect(result.checks?.map(c => c.metric)).toEqual(['metals.copper', 'fx.dxy', 'fx.usdcnh', 'vol.vix'])
  expect(result.checks?.[0].note).toBe('cash_settlement_time_unverified')
  expect(result.checks?.[3]).toEqual({ metric: 'vol.vix', symbol: 'G0003892', kind: 'series',
    count: 2, first: '2024-02-27', last: '2024-02-29', delay: 'unknown', note: 'unit_and_time_unverified',
    points: [{day:'2024-02-27'},{day:'2024-02-29'}] })
  expect(JSON.stringify(result)).not.toMatch(/20240322|12345\.6789|23456\.789|do-not-log|value|summary/)
})

it('旧版八项价格指数回执仍可核验，当前只保留沪深两项', async () => {
  const index = [
    ['G0001672', '美国:标准普尔500指数', '标准普尔'], ['G0001677', '美国:纳斯达克综合指数', '纳斯达克交易所'],
    ['G0001693', '恒生指数', '恒生指数有限公司'], ['N6784178', '欧元区STOXX50价格指数(欧元)', '斯托克'],
    ['G0001665', '东京日经225指数', '东京证券交易所'], ['F8702096', '东证TOPIX股价指数', '东京证券交易所'],
    ['M0020209', '沪深300指数', '上海证券交易所'], ['M0020188', '上证综合指数', '上海证券交易所'],
  ].map(([code, name, source]) => ({ meta: { code, name, source, freq: '日', unit: '点' }, ...values }))
  const equity = await windReceipt([...dates, 'equity'], run(index))
  expect(equity.outcome).toBe('ok')
  expect(equity.checks).toHaveLength(8)
  expect(coverage.filter(c => c.dimension === '权益').map(c => c.id).sort()).toEqual(['equity.csi300', 'equity.sse'])
  const all = run([...index.slice(0, 6), cnh, dxy, copper, vix])
  expect((await windReceipt(dates, all)).outcome).toBe('ok')
  expect(JSON.parse(all.mock.calls[0][0][3]).metricCodes).toHaveLength(10)
  expect((await windReceipt(dates, run(index))).outcome).toBe('invalid')
  expect((await windReceipt([...dates, 'equity'], run([vix]))).outcome).toBe('invalid')
})

it('拒绝混淆现货与期货、离岸与在岸、月频与日频、不同单位或不同机构的返回', async () => {
  for (const meta of [{ name: '期货结算价:LME铜3个月' }, { unit: '美分/磅' }, { currency: '人民币' },
    { source: '其他' }, { code: 'S0029749' }, { freq: '月' }]) {
    expect((await windReceipt(sample, run([{ ...copper, meta: { ...copper.meta, ...meta } }]))).outcome).toBe('invalid')
  }
  for (const meta of [{ name: '即期汇率:美元兑人民币(USDCNY)' }, { unit: '%' }]) {
    expect((await windReceipt(sample, run([{ ...cnh, meta: { ...cnh.meta, ...meta } }]))).outcome).toBe('invalid')
  }
})

it('拒绝重复标识、错期、无效日期、非有限正数及错位数组，缺项不补齐或静默判为完整', async () => {
  for (const metrics of [[vix, vix], null, [{}], [null], [vix, { meta: { code: secret } }]]) {
    expect((await windReceipt(sample, run(metrics))).outcome).toBe('invalid')
  }
  for (const patch of [{ date: ['20240229', '20240229'] }, { date: ['20240229', '20240230'] },
    { date: ['20240229', '20240226'] }, { date: ['20240229', '20240305'] },
    { date: ['20240229', 20240227] }, { date: [] }, { value: [1] }, { value: ['2', 1] }, { value: [1, 0] },
    { value: [-3, 5] }, { value: [1, null] }]) {
    const bad = { ...vix, ...patch }
    expect((await windReceipt(sample, run([bad]))).outcome).toBe('invalid')
    const partial = await windReceipt(sample, run([bad, cnh]))
    expect(partial.outcome).toBe('partial')
    expect(partial.checks?.map(c => c.metric)).toEqual(['fx.usdcnh'])
  }
  expect((await windReceipt(sample, run([copper]))).outcome).toBe('partial')
  expect((await windReceipt(sample, run([]))).outcome).toBe('empty')
  expect((await windReceipt(sample, run([{ ...vix, date: [], value: [] }]))).outcome).toBe('empty')
})

it('业务错误、权限、限流及超时均不重试，不转交正文或账户字段', async () => {
  for (const [code, status, expected] of [['AUTH_ERROR', 401, 'auth'], ['PERMISSION_DENIED', 403, 'permission'],
    ['TOOL_ERROR', 429, 'rate_limited'], ['NETWORK_ERROR', 503, 'unavailable'], ['TIMEOUT', null, 'timeout'],
    ['TOOL_ERROR', 422, 'failed'], [secret, null, 'failed']]) {
    const invoke = mock({ ok: false, metrics: [vix], code, status, message: secret, api_key: secret })
    const result = await windReceipt(sample, invoke)
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(result.outcome).toBe(expected)
    expect(result.checks).toBeUndefined()
    expect(JSON.stringify(result)).not.toContain(secret)
  }
  for (const [code, outcome] of [['ENOENT', 'unavailable'], ['ETIMEDOUT', 'timeout'], [0, 'invalid'], [1, 'failed']] as const) {
    const result = await windReceipt(sample, async () => ({ code, stdout: secret }))
    expect(result.outcome).toBe(outcome)
    expect(JSON.stringify(result)).not.toContain(secret)
  }
  expect((await windReceipt(sample, async () => { throw Error(secret) })).outcome).toBe('failed')
})

it('网关成功时仍检查 Wind 业务错误，不使用错误体内的伪观测', async () => {
  for (const [message, outcome] of [['已达到每日调用上限', 'daily_limited'], ['请求过于频繁', 'rate_limited'],
    ['积分不足', 'permission'], ['当前账号未开通此项权限', 'permission']]) {
    const invoke = mock({ isError: true, message: message + secret, metrics: [copper] })
    const result = await windReceipt(sample, invoke)
    expect(result.outcome).toBe(outcome)
    expect(result.checks).toBeUndefined()
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(result)).not.toContain(secret)
  }
})

it('Wind 与本机收盘按日期逐一比对，逐日保留核验结论，缺值和差异不得补入价格', async () => {
  const query = [...dates, 'equity']
  const rows = [{meta:{code:'M0020188',name:'上证综合指数',source:'上海证券交易所',freq:'日',unit:'点'},...values}]
  const lookup = vi.fn((id:string,p:string) => id === 'equity.sse' && ['2024-02-27','2024-02-29'].includes(p) ?
    {id: p.endsWith('29') ? 2 : 1, value: p.endsWith('29') ? values.value[0] : values.value[1]} : undefined)
  const result = await windReceipt(query,run(rows),lookup)
  expect(lookup).toHaveBeenCalledTimes(14)
  expect(result.checks![0].points).toEqual([{day:'2024-02-27',comparison:'equal',referenceId:1},
    {day:'2024-02-29',comparison:'equal',referenceId:2}])
  expect(result.checks![0]).toMatchObject({note:'sample_equals_local_closes',first:'2024-02-27',last:'2024-02-29'})
  expect(JSON.stringify(result)).not.toMatch(/12345|23456|do-not-log/)
  const different = await windReceipt(query,run(rows),()=>({id:1,value:321}))
  expect(different.checks![0].note).toBe('sample_differs_from_local_closes')
  const missing = await windReceipt(query,run(rows),()=>undefined)
  expect(missing.checks![0].note).toBe('local_closes_incomplete')
})
