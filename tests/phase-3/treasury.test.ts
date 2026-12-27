import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchTreasury, parseTreasury, treasurySample } from '../../server/collection/treasury.ts'

const month = '2026-04'
const now = '2026-05-01T03:00:00.000Z' // Still April 30 in New York.
const nominal = 'Date,"1 Mo","2 Yr","10 Yr","30 Yr"\r\n04/10/2026,3.67,3.81,4.31,4.91'
const real = 'Date,"5 YR","7 YR","10 YR","20 YR","30 YR"\n04/10/2026,1.36,1.67,1.95,2.42,2.67'
const response = (csv: string) => new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8' } })

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(now) })
afterEach(() => { vi.useRealTimers() })

it('财政部官方回放保留周末缺口、两个文件的实际采集时间和各自列名', () => {
  expect(treasurySample.map(r => r.period.slice(-2))).toEqual(['09', '09', '10', '10', '13', '13'])
  const [, , ust, tips] = treasurySample
  expect(ust).toMatchObject({
    family: 'US-UST', sourceId: 'ust', knownAt: '2026-12-27T18:30:40.369Z', releasedAt: null,
    observations: [{ indicatorId: 'us.ust.2y', value: 3.81 }, { indicatorId: 'us.ust.10y', value: 4.31 }],
  })
  expect(tips).toMatchObject({
    family: 'US-TIPS', sourceId: 'ust', knownAt: '2026-12-27T18:30:42.548Z', releasedAt: null,
    observations: [{ indicatorId: 'us.tips.10y', value: 1.95 }],
  })
})

it('按月顺序请求官方两张表，按表头而非列号读取，不倒签历史发布时间', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(response(nominal)).mockResolvedValueOnce(response(real))
  const rows = await fetchTreasury(month, request)
  expect(rows).toEqual(treasurySample.slice(2, 4).map(r => ({ ...r, firstSeenAt: now, knownAt: now })))
  expect(request).toHaveBeenCalledTimes(2)
  for (const [index, row] of rows.entries()) {
    const url = new URL(row.url)
    expect(url.origin).toBe('https://home.treasury.gov')
    expect(url.pathname).toMatch(/daily-treasury-rates\.csv\/all\/202604$/)
    expect(url.searchParams.get('field_tdr_date_value_month')).toBe('202604')
    expect(url.searchParams.get('type')).toBe(index === 0 ? 'daily_treasury_yield_curve' : 'daily_treasury_real_yield_curve')
    expect(request).toHaveBeenNthCalledWith(index + 1, row.url, expect.objectContaining({ redirect: 'error' }))
  }
})

it('缺列、空值和 N/A 省略对应观测，保留零及负实际利率', () => {
  const rows = parseTreasury(month, 'US-UST', '\ufeffDate,"10 Yr"\n04/10/2026,\n04/09/2026,N/A\n04/08/2026,0', now)
  expect(rows).toMatchObject([{ period: '2026-04-08', observations: [{ indicatorId: 'us.ust.10y', value: 0 }] }])
  const partial = parseTreasury(month, 'US-UST', nominal.replace('4.31', ''), now)
  expect(partial[0].observations).toMatchObject([{ indicatorId: 'us.ust.2y', value: 3.81 }])
  expect(parseTreasury(month, 'US-TIPS', real.replace('1.95', '-0.05'), now)[0].observations[0].value).toBe(-0.05)
})

it('拒绝串表、重复日期或列、无效日历、跨月、未来交易日和非数字值', () => {
  for (const raw of [
    real, nominal.replace('2 Yr', '10 Yr'), nominal + '\r\n04/10/2026,1,2,3,4',
    ...['04/31', '03/31', '04/11'].map(day => nominal.replace('04/10', day)),
    nominal.replace('4.31', 'NaN'), nominal.replace('4.31', '4.31%'), nominal.replace('3.81,', ''),
    nominal.replace('"2 Yr"', '"2 Yr'), '<html>not available</html>',
  ]) expect(() => parseTreasury(month, 'US-UST', raw, now)).toThrow('check_manually')
  expect(() => parseTreasury(month, 'US-TIPS', nominal, now)).toThrow('check_manually')
  expect(() => parseTreasury(month, 'US-UST', nominal, '2026-04-10T03:00:00.000Z')).toThrow('check_manually')
})

it('在请求前检查纽约月份，限流、错误响应或网络异常不重试且不泄漏原始错误', async () => {
  const request = vi.fn<typeof fetch>()
  for (const value of ['2026-13', '202604', '2026-04&extra=1']) {
    await expect(fetchTreasury(value, request)).rejects.toThrow('check_manually')
  }
  await expect(fetchTreasury('2026-05', request)).rejects.toThrow('not_due')
  expect(request).not.toHaveBeenCalled()
  request.mockResolvedValueOnce(new Response('private', { status: 429 }))
    .mockResolvedValueOnce(new Response('private')).mockRejectedValueOnce(new Error('private'))
  for (const code of ['http_429', 'check_manually', 'read_failed']) {
    await expect(fetchTreasury(month, request)).rejects.toEqual(new Error(code))
  }
  expect(request).toHaveBeenCalledTimes(3)
})
