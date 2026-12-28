import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { eurostatSample, fetchEurostat } from '../../server/collection/eurostat.ts'

const dimension = (index: Record<string, number>) => ({ category: { index } })
const common = { version: '2.0', class: 'dataset', source: 'ESTAT' }
const price = {
  ...common, extension: { agencyId: 'ESTAT', id: 'PRC_HICP_MINR' }, updated: '2026-12-17T11:00:00+0100',
  id: ['freq', 'unit', 'coicop18', 'geo', 'time'], size: [1, 1, 1, 1, 1], value: { 0: 2.6 },
  dimension: {
    freq: dimension({ M: 0 }), unit: dimension({ RCH_A: 0 }), coicop18: dimension({ TOTAL: 0 }),
    geo: dimension({ EA: 0 }), time: dimension({ '2026-03': 0 }),
  },
}
const gdp = {
  ...common, extension: { agencyId: 'ESTAT', id: 'NAMQ_10_GDP' }, updated: '2026-12-23T11:00:00+0100',
  id: ['freq', 'unit', 's_adj', 'na_item', 'geo', 'time'], size: [1, 1, 1, 1, 3, 1],
  value: { 0: 0, 1: 0.4, 2: -0.2 }, status: { 1: 'p' },
  dimension: {
    freq: dimension({ Q: 0 }), unit: dimension({ CLV_PCH_PRE: 0 }), s_adj: dimension({ SCA: 0 }),
    na_item: dimension({ B1GQ: 0 }), geo: dimension({ EA21: 0, DE: 1, FR: 2 }), time: dimension({ '2026-Q1': 0 }),
  },
}

const read = (cube: unknown) => fetchEurostat('2026-Q1', async () => Response.json(cube))
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime('2026-12-28T00:00:00.000Z') })
afterEach(() => { vi.useRealTimers() })

it('与实际取数样本一致，现行序列按采集时刻可见，保留数据集更新时间与临时值标志', async () => {
  for (const [i, cube] of [price, gdp].entries()) {
    const sample = eurostatSample[i]
    vi.setSystemTime(sample.knownAt)
    const request = vi.fn<typeof fetch>(async () => Response.json(cube))
    expect(await fetchEurostat(sample.period, request)).toEqual([sample])
    expect(request).toHaveBeenCalledExactlyOnceWith(sample.url, expect.objectContaining({ redirect: 'error' }))
    expect(sample).toMatchObject({
      vintage: i === 0 ? 'current.ea' : 'current', timeBasis: 'retrieval', plannedAt: null, releasedAt: null, firstSeenAt: sample.knownAt,
    })
    expect(sample.locator).toContain(cube.updated)
  }
  expect(eurostatSample[0].url).toContain('prc_hicp_minr?lang=en&time=2026-03&geo=EA&unit=RCH_A&coicop18=TOTAL')
  expect(eurostatSample[1].url).toContain('geo=EA21&geo=DE&geo=FR&unit=CLV_PCH_PRE&s_adj=SCA&na_item=B1GQ')
  expect(eurostatSample[1].locator).toContain('DE=p')
})

it('按地域索引读取重排的值与标志，保留零，跳过缺失值和空结果', async () => {
  const reordered = { ...gdp.dimension, geo: dimension({ DE: 2, FR: 0, EA21: 1 }) }
  const [result] = await read({ ...gdp, dimension: reordered, value: [null, 0, -0.1], status: { 2: 'e' } })
  expect(result.locator).toContain('DE=e')
  expect(result.observations).toMatchObject([
    { indicatorId: 'ea.gdp.qoq', value: 0 }, { indicatorId: 'de.gdp.qoq', value: -0.1 },
  ])
  expect((await read({ ...gdp, value: { 2: 0.8 } }))[0].observations)
    .toMatchObject([{ indicatorId: 'fr.gdp.qoq', value: 0.8 }])
  expect(await read({ ...gdp, value: {} })).toEqual([])
})

it('拒收错频、错期、错单位、非季调、错分项、错地理范围或重复索引', async () => {
  const mismatches: Record<string, Record<string, number>> = {
    freq: { M: 0 }, time: { '2026-Q2': 0 }, unit: { CLV_PCH_SM: 0 }, s_adj: { NSA: 0 }, na_item: { P3: 0 },
    geo: { EU27_2020: 0, DE: 1, FR: 2 },
  }
  for (const [key, index] of Object.entries(mismatches)) {
    await expect(read({ ...gdp, dimension: { ...gdp.dimension, [key]: dimension(index) } }))
      .rejects.toThrow('check_manually')
  }
  for (const invalid of [
    { dimension: { ...gdp.dimension, geo: dimension({ EA21: 0, DE: 1, FR: 1 }) } },
    { size: [1, 1, 1, 1, 2, 1] }, { id: [...gdp.id, 'sex'] }, { source: 'unknown' }, { extension: price.extension },
    { value: { 0: '0.1' } }, { value: { 3: 0 } }, { status: { 0: '<html>' } }, { updated: 'unknown' },
  ]) await expect(read({ ...gdp, ...invalid })).rejects.toThrow('check_manually')
  await expect(fetchEurostat('2026-03', async () => Response.json({
    ...price, dimension: { ...price.dimension, coicop18: dimension({ CP01: 0 }) },
  }))).rejects.toThrow('check_manually')
})

it('地区及分类切换前和非法期次不联网，错误响应不重试、不泄露原文', async () => {
  const request = vi.fn<typeof fetch>(async () => new Response('private', { status: 429 }))
  for (const period of ['2025-Q4', '2025-12', '2026-00', '2026-13', '2026-Q5', '2026-01&geo=FR']) {
    await expect(fetchEurostat(period, request)).rejects.toThrow('check_manually')
  }
  await expect(fetchEurostat('2027-Q1', request)).rejects.toThrow('not_due')
  await expect(fetchEurostat('2027-01', request)).rejects.toThrow('not_due')
  expect(request).not.toHaveBeenCalled()
  await expect(fetchEurostat('2026-04', request)).rejects.toEqual(new Error('http_429'))
  expect(request).toHaveBeenCalledTimes(1)
  await expect(fetchEurostat('2026-04', async () => new Response('private'))).rejects.toEqual(new Error('check_manually'))
  await expect(fetchEurostat('2026-04', async () => { throw new Error('private') })).rejects.toEqual(new Error('read_failed'))
})
