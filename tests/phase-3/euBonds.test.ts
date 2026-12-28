import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { euBondsSample, fetchEuBonds } from '../../server/collection/euBonds.ts'

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime('2026-12-28T06:06:56.294Z') })
afterEach(() => { vi.useRealTimers() })

const de = { seriesId: 'DEGVB10Y', date: '2026-04-10', value: 3.0666 }
const fr = { seriesId: 'FRGVB10Y', date: '2026-04-10', value: 3.7081 }
const read = (body: unknown) => fetchEuBonds('2026-04', async () => Response.json(body))

it('单次请求指定组的整月数据，按日排序，两国同日数据归于同一版本', async () => {
  const request = vi.fn<typeof fetch>(async () => Response.json([
    fr, { ...fr, seriesId: 'EMGVB10Y' }, { ...fr, date: '2026-04-13', value: 3.7276 },
    { ...de, date: '2026-04-09', value: 2.989 }, { ...fr, date: '2026-04-09', value: 3.6083 },
    de, { ...de, date: '2026-04-13', value: 3.0998 },
  ]))
  const rows = await fetchEuBonds('2026-04', request)
  expect(request).toHaveBeenCalledExactlyOnceWith(
    'https://api.riksbank.se/swea/v1/Observations/ByGroup/100/2026-04-01/2026-04-30',
    expect.objectContaining({ redirect: 'error' }))
  expect(rows).toEqual(euBondsSample)
  expect(rows[1]).toMatchObject({
    family: 'EU-BONDS', sourceId: 'riksbank', period: de.date, timeBasis: 'retrieval', releasedAt: null,
    observations: [{ indicatorId: 'de.bond.10y', value: de.value }, { indicatorId: 'fr.bond.10y', value: fr.value }],
  })
})

it('缺列只保留原有观测，零或负数不补值，不跨日拼接或用欧元区平均代替', async () => {
  const rows = await read([
    { ...de, value: 0 }, { ...fr, date: '2026-04-13', value: -0.12 }, { ...fr, seriesId: 'EMGVB10Y' },
  ])
  expect(rows.map(row => row.observations)).toMatchObject([
    [{ indicatorId: 'de.bond.10y', value: 0 }], [{ indicatorId: 'fr.bond.10y', value: -0.12 }],
  ])
  expect(await read([])).toEqual([])
  expect(await fetchEuBonds('2026-04', async () => new Response(null, { status: 204 }))).toEqual([])
})

it('拦截错误期限、未知响应、错期、重复、周末、无效交易日与非数值', async () => {
  for (const body of [
    {}, [null], [de, de], [de, { ...fr, seriesId: 'FRGVB5Y' }], [{ ...de, seriesId: 'EMGVB10Y' }],
    [{ ...de, value: null }], [{ ...de, value: '3.1' }], [{ ...de, date: '2026-04-31' }],
    [{ ...de, date: '2026-05-01' }], [{ ...de, date: '2026-04-11' }], [{ ...de, date: null }],
  ]) await expect(read(body)).rejects.toThrow('check_manually')
})

it('按斯德哥尔摩日期拒收当日和未来报价，闰年二月使用 29 天', async () => {
  vi.setSystemTime('2026-04-10T21:59:59.000Z')
  await expect(read([de])).rejects.toThrow('check_manually')
  await expect(read([{ ...de, date: '2026-04-13' }])).rejects.toThrow('check_manually')
  const request = vi.fn<typeof fetch>(async () => Response.json([]))
  await fetchEuBonds('2024-02', request)
  expect(request).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/2024-02-01\/2024-02-29$/), expect.anything())
})

it('错误月份和未到期不联网，限流、中断、错误格式及超限响应只回传分类', async () => {
  const request = vi.fn<typeof fetch>(async () => new Response('private', { status: 429 }))
  await expect(fetchEuBonds('2026-13', request)).rejects.toThrow('check_manually')
  await expect(fetchEuBonds('2027-01', request)).rejects.toThrow('not_due')
  expect(request).not.toHaveBeenCalled()
  await expect(fetchEuBonds('2026-04', request)).rejects.toEqual(new Error('http_429'))
  expect(request).toHaveBeenCalledTimes(1)
  await expect(fetchEuBonds('2026-04', async () => { throw new Error('private') })).rejects.toEqual(new Error('read_failed'))
  for (const response of [new Response('private'), new Response('private', { headers: { 'content-type': 'application/json' } }),
    Response.json([de], { headers: { 'content-length': '9999999' } })]) {
    await expect(fetchEuBonds('2026-04', async () => response)).rejects.toEqual(new Error('check_manually'))
  }
})
