import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchSpending, jpHouseholdSample } from '../../server/collection/jpHousehold.ts'

const [sample] = jpHouseholdSample
const periods = Array.from({ length: 322 }, (_, i) => i)
const values = periods.map(i => ({ 311: '-2.6', 312: '-1.1', 320: '-6.8', 321: '-1.4' })[i] ?? '-')
const file = [
  ['二人以上の世帯_実質増減率[％]', '', '', '', '', '', ...periods.map(i => i + 1)],
  ['', '', '', '', '', '', ...periods.map(i => i % 12 ? '' : (2000 + i / 12) + '年')],
  ['', '', '', '', '', '', ...periods.map(() => '')],
  ['表側連番', '階層', '大分類', '中分類', '小分類', '品目分類', ...periods.map(i => (i % 12 + 1) + '月')],
  ['11', '1', '-', '-', '-', '消費支出', ...values],
  ['183', '-', '-', '-', '-', '消費支出(再掲)', ...periods.map(() => '12.3')],
].map(row => row.join(',')).join('\n')
const response = (text: string | Uint8Array<ArrayBuffer>) =>
  new Response(text, { headers: { 'Content-Type': 'text/csv;charset=UTF-8' } })
const read = (text: string, period = sample.period) => fetchSpending(period, async () => response(text))

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(sample.knownAt) })
afterEach(() => { vi.useRealTimers() })

it('按二人以上实质同比总行取值，排除再掲行，并按自然月跨年找前值', async () => {
  const request = vi.fn<typeof fetch>(async () => response(file))
  expect(await fetchSpending(sample.period, request)).toEqual([sample])
  expect(request).toHaveBeenCalledExactlyOnceWith(sample.url, expect.objectContaining({ redirect: 'error' }))
  expect(await read(file, '2026-01')).toMatchObject([{
    period: '2026-01', plannedAt: null, observations: [{ value: -1.1, previous: -2.6 }],
  }])
  expect(await read(file, '2026-11')).toEqual([])
})

it('处理实际文件的 Shift_JIS 字节，即使 HTTP 声称 UTF-8；损坏字节须拒绝', async () => {
  // Encode a single synthetic column in Shift_JIS, including the five Japanese header labels.
  const hex = (s: string) => Buffer.from(s, 'hex')
  const body = Buffer.concat([
    hex('93f1906c88c88fe382cc90a291d15f8ec08ebf919d8cb897a65b81935d'),
    Buffer.from(',,,,,,1\n,,,,,,2000'), hex('944e'), Buffer.from('\n,,,,,,\n'),
    hex('955c91a4984194d42c8a4b91772c91e595aa97de2c928695aa97de2c8fac95aa97de2c956996da95aa97de'),
    Buffer.from(',1'), hex('8c8e'), Buffer.from('\n11,1,-,-,-,'), hex('8fc194ef8e788f6f'), Buffer.from(',0'),
  ])
  const fetch = (bytes: Uint8Array<ArrayBuffer>) => fetchSpending('2000-01', async () => response(bytes))
  expect(await fetch(body)).toMatchObject([{ observations: [{ value: 0, previous: null }] }])
  await expect(fetch(Buffer.concat([body, Buffer.from([0x81])]))).rejects.toThrow('check_manually')
})

it('不补零，不沿用旧值，区分负数、真实零和缺失', async () => {
  expect(await read(file.replace('-1.4', '*'))).toEqual([])
  expect(await read(file.replace('-6.8,-1.4', '-,0.0'))).toMatchObject([{ observations: [{ value: 0, previous: null }] }])
  expect(await read(file.replace('-1.4', '▲1.4'))).toEqual([sample])
})

it('拒绝名目口径、其他家庭范围、重复总行、错位年表以及无效数字', async () => {
  for (const raw of [file.replace('実質', '名目'), file.replace('二人以上の世帯', '総世帯'),
    file.replace('消費支出(再掲)', '消費支出'), file.replace('2026年', '2025年'),
    file.replace('9月,10月', '9月,11月'), file.replace('-1.4', '1.4%')]) {
    await expect(read(raw)).rejects.toThrow('check_manually')
  }
})

it('报告期和已核日程检查先于取数，限流停止，错误页不入库', async () => {
  const denied = vi.fn<typeof fetch>(async () => new Response('private', { status: 429 }))
  await expect(fetchSpending('1999-12', denied)).rejects.toThrow('check_manually')
  await expect(fetchSpending('2026-13', denied)).rejects.toThrow('check_manually')
  await expect(fetchSpending('2026-12', denied)).rejects.toThrow('not_due')
  vi.setSystemTime(Date.parse(sample.plannedAt!) - 1)
  await expect(fetchSpending(sample.period, denied)).rejects.toThrow('not_due')
  expect(denied).not.toHaveBeenCalled()
  vi.setSystemTime(sample.plannedAt!)
  await expect(fetchSpending(sample.period, denied)).rejects.toEqual(new Error('http_429'))
  expect(denied).toHaveBeenCalledOnce()
  await expect(fetchSpending(sample.period, async () => new Response('private'))).rejects.toThrow('check_manually')
})
