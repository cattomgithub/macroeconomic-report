import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ecbSample, fetchEcb, parseEcb } from '../../server/collection/ecb.ts'

const header = 'KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE,OBS_STATUS,OBS_CONF,UNIT,UNIT_MULT,TITLE_COMPL'
const usd = 'EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-04-10,1.1711,A,F,USD,0,"ECB reference exchange rate, US dollar/Euro"'
const jpy = 'EXR.D.JPY.EUR.SP00.A,D,JPY,EUR,SP00,A,2026-04-10,186.43,A,F,JPY,0,"ECB reference exchange rate, Japanese yen/Euro"'
const now = '2026-04-09T22:05:00.000Z' // Already April 10 in Frankfurt.
const parse = (...rows: string[]) => parseEcb('2026-04', [header, ...rows].join('\r\n'), now)

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(now) })
afterEach(() => { vi.useRealTimers() })

it('按法兰克福日期合并同日欧元参考汇率，来源及采集时刻可追溯', () => {
  expect(ecbSample.map(r => r.period)).toEqual(['2026-04-09', '2026-04-10', '2026-04-13'])
  expect(ecbSample[1]).toMatchObject({
    family: 'ECB-FX', sourceId: 'ecb', knownAt: '2026-12-27T18:33:30.094Z', releasedAt: null,
    observations: [{ indicatorId: 'fx.eurusd', value: 1.1711 }, { indicatorId: 'fx.eurjpy', value: 186.43 }],
  })
  expect(parse(jpy, usd)).toEqual([{ ...ecbSample[1], firstSeenAt: now, knownAt: now }])
})

it('缺值只保留可用币种，不用上一交易日补齐另一币种', () => {
  const missing = jpy.replace('186.43,A', ',M')
  expect(parse(missing)).toEqual([])
  expect(parse(jpy.replace('04-10', '04-09'), usd, missing)).toMatchObject([
    { period: '2026-04-09', observations: [{ indicatorId: 'fx.eurjpy' }] },
    { period: '2026-04-10', observations: [{ indicatorId: 'fx.eurusd' }] },
  ])
})

it('拒绝反向报价、错单位、错误频率、非正常状态、重复观测和日期错位', () => {
  for (const invalid of [
    usd.replace('D.USD', 'D.GBP'), usd.replace(',USD,EUR', ',EUR,USD'), usd.replace(',D,', ',M,'),
    usd.replace(',SP00,', ',SP99,'), usd.replace(',USD,0', ',JPY,0'), usd.replace(',USD,0', ',USD,3'),
    usd.replace(',A,F,', ',P,F,'), usd.replace(',A,F,', ',A,C,'), usd.replace(',A,F,', ',M,F,'),
    ...['', '0', '-1', '1.1711%'].map(v => usd.replace('1.1711', v)),
    ...['03-31', '04-31', '04-13'].map(day => usd.replace('04-10', day)),
  ]) expect(() => parse(invalid)).toThrow('check_manually')
  expect(() => parse(usd, usd)).toThrow('check_manually')
  expect(() => parseEcb('2026-04', header.replace('OBS_CONF', 'OBS_STATUS'), now)).toThrow('check_manually')
})

it('以固定 ECB 入口一次请求两个币种，含闰月最后一天，异常响应不泄漏正文', async () => {
  const body = header + '\n' + usd.replace('2026-04-10', '2024-02-29')
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(body, { headers: { 'Content-Type': 'text/csv' } }))
  await expect(fetchEcb('2026-13', request)).rejects.toThrow('check_manually')
  await expect(fetchEcb('2026-05', request)).rejects.toThrow('not_due')
  expect((await fetchEcb('2024-02', request))[0].period).toBe('2024-02-29')
  expect(request).toHaveBeenCalledExactlyOnceWith(
    'https://data-api.ecb.europa.eu/service/data/EXR/D.USD+JPY.EUR.SP00.A?startPeriod=2024-02-01&endPeriod=2024-02-29&format=csvdata',
    expect.objectContaining({ redirect: 'error' }),
  )
  request.mockResolvedValueOnce(new Response('private', { status: 403 }))
  await expect(fetchEcb('2026-04', request)).rejects.toEqual(new Error('http_403'))
})
