import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchJgb, jgbSample } from '../../server/collection/jgb.ts'

const history = 'Interest Rate,,(Unit : %)\nDate,10Y,30Y\n'
const current = history.replace('Interest Rate', 'Interest Rate (December 2026)')
const response = (text: string | Uint8Array<ArrayBuffer>) => new Response(text, { headers: { 'Content-Type': 'text/csv' } })
const read = (body: string) => fetchJgb('2026-04', async () => response(body))
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime('2026-12-27T18:36:19.417Z') })
afterEach(() => { vi.useRealTimers() })

it('历史文件只取指定月份，按列名核对 10 年和 30 年，保留采集时刻', async () => {
  const csv = `Interest Rate,,,(Unit : %)
Date,30Y,20Y,10Y
2026/3/31,3.2,3.0,2.3
2026/4/13,3.698,3.377,2.467
2026/4/9,3.619,3.289,2.397
2026/4/10,3.638,3.326,2.439`
  const request = vi.fn<typeof fetch>(async () => response(csv))
  const rows = await fetchJgb('2026-04', request)
  expect(rows).toEqual(jgbSample)
  expect(request).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/historical\/jgbcme_all\.csv$/),
    expect.objectContaining({ redirect: 'error' }))
  expect(rows[0]).toMatchObject({
    family: 'JP-JGB', sourceId: 'mof-jp', period: '2026-04-09', timeBasis: 'retrieval',
    releasedAt: null, firstSeenAt: '2026-12-27T18:36:19.417Z', knownAt: '2026-12-27T18:36:19.417Z',
    observations: [{ indicatorId: 'jp.jgb.10y', value: 2.397 }, { indicatorId: 'jp.jgb.30y', value: 3.619 }],
  })
})

it('解码当月的 Shift_JIS 注脚，拒收无效字节、陈旧月份和混入的其他月份', async () => {
  const encoder = new TextEncoder()
  const csv = current + '2026/12/1,2.724,3.937\r\n,,\r\n"  '
  const data = new Uint8Array([...encoder.encode(csv), 0x81, 0xa6,
    ...encoder.encode('If you cannot download the latest csv data, ...",,\r\n')])
  const request = vi.fn<typeof fetch>(async () => response(data))
  expect(await fetchJgb('2026-12', request)).toMatchObject([{ period: '2026-12-01' }])
  expect(request).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/interest_rate\/jgbcme\.csv$/),
    expect.objectContaining({ redirect: 'error' }))
  for (const bad of [new Uint8Array([...data, 0x81]), current.replace('December', 'November'),
    current + '2026/11/30,2.710,3.944']) {
    await expect(fetchJgb('2026-12', async () => response(bad))).rejects.toThrow('check_manually')
  }
})

it('负值和零值可用，缺项保留其余期限，两列都缺失则跳过整日', async () => {
  const rows = await read(history + '2026/4/9,-0.01,-\n2026/4/10,,0\n2026/4/13,-,-')
  expect(rows.map(row => row.observations)).toMatchObject([
    [{ indicatorId: 'jp.jgb.10y', value: -0.01 }], [{ indicatorId: 'jp.jgb.30y', value: 0 }],
  ])
  expect(await read(history + '2026/3/31,1,2')).toEqual([])
})

it('拒绝重复交易日、无效日、周末、错单位、错期限及非数值', async () => {
  for (const csv of [
    history + '2026/4/9,1,2\n2026/04/09,1,2', history + '2026/4/31,1,2', history + '2026/4/11,1,2',
    history.replace('%', 'bp'), history.replace('30Y', '20Y'), history.replace('10Y', '30Y'),
    history + '2026/4/10,NaN,2', history + '2026/4/10,1%,2',
  ]) await expect(read(csv)).rejects.toThrow('check_manually')
})

it('周五收盘值最早下周一东京 09:30 可见，之前不采纳', async () => {
  const request = async () => response(current + '2026/12/4,2.8,4.1')
  vi.setSystemTime('2026-12-07T00:29:59.999Z')
  await expect(fetchJgb('2026-12', request)).rejects.toThrow('check_manually')
  vi.setSystemTime('2026-12-07T00:30:00.000Z')
  expect(await fetchJgb('2026-12', request)).toMatchObject([{ period: '2026-12-04' }])
})

it('无效月份和未来月份不发请求，限流与非 CSV 响应停止处理', async () => {
  const request = vi.fn<typeof fetch>(async () => new Response('private', { status: 429 }))
  await expect(fetchJgb('2026-13', request)).rejects.toThrow('check_manually')
  await expect(fetchJgb('2027-01', request)).rejects.toThrow('not_due')
  expect(request).not.toHaveBeenCalled()
  await expect(fetchJgb('2026-04', request)).rejects.toEqual(new Error('http_429'))
  expect(request).toHaveBeenCalledTimes(1)
  await expect(fetchJgb('2026-04', async () => new Response('private'))).rejects.toEqual(new Error('check_manually'))
})
