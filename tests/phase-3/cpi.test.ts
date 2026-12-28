import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchCpi, parseCpi } from '../../server/collection/cpi.ts'
import { cpiSample } from './cpi-sample.ts'

const date = '2026-04-10'
const period = '2026-03'
const now = '2026-12-27T12:00:00.000Z'

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(now) })
afterEach(() => { vi.useRealTimers() })

it('同一原稿生成四项，并按导入时间记录可知截点，表 A 未列的同比前值留空', () => {
  const release = parseCpi(date, period, cpiSample)
  expect(release).toMatchObject({
    family: 'US-CPI', sourceId: 'bls', vintage: 'release', period,
    url: 'https://www.bls.gov/news.release/archives/cpi_04102026.htm',
    locator: expect.stringMatching(/USDL-26-0599.*提供的原稿文本/),
    releasedAt: '2026-04-10T12:30:00.000Z', firstSeenAt: now, knownAt: now, plannedAt: '2026-04-10T12:30:00.000Z',
    timeBasis: 'embargo', zone: 'America/New_York',
  })
  expect(release.observations).toEqual([
    { indicatorId: 'us.cpi.mom', period, value: 0.9, previous: 0.3, before: null },
    { indicatorId: 'us.cpi.yoy', period, value: 3.3, previous: null, before: null },
    { indicatorId: 'us.core_cpi.mom', period, value: 0.2, previous: 0.2, before: null },
    { indicatorId: 'us.core_cpi.yoy', period, value: 2.6, previous: null, before: null },
  ])
})

it('冬季美东时间使用不同 UTC 偏移，负值和零值不作缺失处理', () => {
  const winter = cpiSample.replace('Friday, April 10', 'Thursday, December 10').replace('0599', '1764')
    .replace('MARCH', 'NOVEMBER').replace('March', 'November').replace('Mar.', 'Nov.')
    .replace('increased 0.9', 'decreased 0.1').replace('0.3 | 0.9', '0.0 | -0.1')
  const release = parseCpi('2026-12-10', '2026-11', winter)
  expect(release.releasedAt).toBe('2026-12-10T13:30:00.000Z')
  expect(release.observations[0]).toMatchObject({ period: '2026-11', value: -0.1, previous: 0 })
})

it('仅在正文与当期表 A 一致且月份正确时保留同比前值', () => {
  const narrative = ', after rising 0.3 percent in February. Over the last 12 months, the all items index increased ' +
    '3.3 percent before seasonal adjustment. The index for all items less food and energy rose 0.2 percent in March. ' +
    'The all items index rose 3.3 percent for the 12 months ending March, after rising 2.4 percent for the 12 months ending February. ' +
    'The all items less food and energy index rose 2.6 percent over the year, following a 2.5-percent increase over the 12 months ending February.'
  const full = cpiSample.replace('in March\n', 'in March' + narrative + '\n')
  expect(parseCpi(date, period, full).observations.map(o => o.previous)).toEqual([0.3, 2.4, 0.2, 2.5])
  expect(() => parseCpi(date, period, full.replace('ending February', 'ending January'))).toThrow('check_manually')
  expect(() => parseCpi(date, period, full.replace('2.6 percent', '2.4 percent'))).toThrow('check_manually')
  const flat = cpiSample.replace('increased 0.9 percent', 'was unchanged').replace('| 0.9', '| 0.0')
  expect(parseCpi(date, period, flat).observations[0].value).toBe(0)
})

it('日期、统计期或解禁时间不合法时不发请求，解禁时只请求固定官方地址', async () => {
  const request = vi.fn<typeof fetch>(async () => new Response(cpiSample))
  for (const [day, ref] of [['2026-02-30', '2026-01'], [date, '2026-00'], [date, '2026-04']]) {
    await expect(fetchCpi(day, ref, request)).rejects.toThrow('check_manually')
  }
  vi.setSystemTime('2026-04-10T12:29:59.999Z')
  await expect(fetchCpi(date, period, request)).rejects.toThrow('not_due')
  expect(() => parseCpi(date, period, cpiSample)).toThrow('not_due')
  expect(request).not.toHaveBeenCalled()
  vi.setSystemTime('2026-04-10T12:30:00.000Z')
  const release = await fetchCpi(date, period, request)
  expect(request).toHaveBeenCalledExactlyOnceWith(release.url, expect.objectContaining({ redirect: 'error' }))
  expect(release.locator).not.toContain('提供的原稿文本')
  expect(release.knownAt).toBe(release.releasedAt)
})

it('错期、版号冲突、表头变化、符号矛盾和缺值均转人工复核', () => {
  for (const raw of [
    cpiSample.replace('MARCH', 'FEBRUARY'), cpiSample + ' USDL-26-1234',
    cpiSample.replace('Mar.', 'Apr.'), cpiSample.replace('increased', 'decreased'),
    cpiSample.replace('2.6', '-'),
  ]) expect(() => parseCpi(date, period, raw)).toThrow('check_manually')
})

it('拒绝、限流、错误页及网络失败均止于本次请求，不返回错误页或底层异常', async () => {
  for (const status of [403, 429, 404, 200]) {
    const request = vi.fn<typeof fetch>(async () => new Response('private error page', { status }))
    const error = status === 200 ? 'check_manually' : 'http_' + status
    await expect(fetchCpi(date, period, request)).rejects.toEqual(new Error(error))
    expect(request).toHaveBeenCalledTimes(1)
  }
  await expect(fetchCpi(date, period, async () => { throw new Error('private') }))
    .rejects.toEqual(new Error('read_failed'))
})
