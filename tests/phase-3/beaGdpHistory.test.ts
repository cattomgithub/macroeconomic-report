import type { SheetData } from 'read-excel-file/node'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchUsGdp, fetchUsGdpVintage } from '../../server/collection/bea.ts'
import { gdpReleaseValues } from '../../server/collection/beaTables.ts'
import { readWorkbookSheet } from '../../server/collection/workbook.ts'

vi.mock('../../server/collection/workbook.ts', async importOriginal => ({
  ...await importOriginal<typeof import('../../server/collection/workbook.ts')>(),
  readWorkbookSheet: vi.fn(),
}))

const now = '2026-12-28T10:00:00.000Z'
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(now) })
afterEach(() => { vi.useRealTimers(); vi.resetAllMocks() })

const sa = 'Seasonally adjusted at annual rates'
const content = (date: string): SheetData => [['Release Date', null, date]]
function table(value: number): SheetData {
  return [
    ['Table 2. Contributions to Percent Change in Real Gross Domestic Product'],
    ['Line', null, 2024, sa, sa], ['Line', null, 2024, 2025, 2025],
    ['Line', null, 2024, 'Q2', value === 4.3 ? 'Q3' : 'Q3 r'],
    [null, 'Percent change at annual rate:'], [1, 'Gross domestic product', 2.8, 3.8, value],
    [null, 'Percentage points at annual rates:'], [2, 'Personal consumption expenditures', 2, 1.68, 2.34],
    [30, 'Equipment', 0.01, 0.44, 0.28], [43, 'Net exports of goods and services', 0.1, 4.83, 1.62],
  ]
}

const initial = '/news/2025/gross-domestic-product-3rd-quarter-2025-initial-estimate-and-corporate-profits'
const updated = '/news/2026/gross-domestic-product-3rd-quarter-2025-updated-estimate-gdp-industry-and-corporate'
const initialFile = '/sites/default/files/2025-12/gdp3q25-ini.xlsx'
const updatedFile = '/sites/default/files/2026-01/gdp3q25-updated.xlsx'
function article(isUpdate = false) {
  const label = isUpdate ? 'Updated' : 'Initial'
  return '<article about="' + (isUpdate ? updated : initial) + '"><h1>Gross Domestic Product, 3rd Quarter 2025 (' + label +
    ' Estimate)</h1><div class="field--name-field-release-date">EMBARGOED UNTIL RELEASE AT 8:30 a.m. EST, ' +
    (isUpdate ? 'Thursday, January 22, 2026' : 'Tuesday, December 23, 2025') + '</div><p>' +
    'Real gross domestic product (GDP) increased at an annual rate of ' + (isUpdate ? '4.4' : '4.3') +
    ' percent in the third quarter of 2025 (July, August, and September), according to the ' +
    label.toLowerCase() + ' estimate released by the U.S. Bureau of Economic Analysis.</p>' +
    '<table><tr><td></td><td>Initial Estimate</td>' + (isUpdate ? '<td>Updated Estimate</td>' : '') +
    '</tr><tr><td>Real GDP</td><td>4.3</td>' + (isUpdate ? '<td>4.4</td>' : '') +
    '</tr></table><a href="' + (isUpdate ? updatedFile : initialFile) + '">Tables</a></article>'
}
const response = (body: string) => new Response(body, { headers: { 'content-type': 'text/html' } })
const workbook = () => new Response('mock', { headers: { 'content-type': 'application/octet-stream' } })

it('美国 2025 年三季度只发两版，逐版核对原稿、同一文件的 Contents 与 Table 2', async () => {
  vi.mocked(readWorkbookSheet)
    .mockResolvedValueOnce(content('December 23, 2025')).mockResolvedValueOnce(table(4.3))
    .mockResolvedValueOnce(content('January 22, 2026')).mockResolvedValueOnce(table(4.4))
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(response(article())).mockResolvedValueOnce(workbook())
    .mockResolvedValueOnce(response(article(true))).mockResolvedValueOnce(workbook())
  const rows = await fetchUsGdp('2025-Q3', request)
  expect(request.mock.calls.map(([url]) => new URL(String(url)).pathname)).toEqual([initial, initialFile, updated, updatedFile])
  expect(vi.mocked(readWorkbookSheet).mock.calls.map(([, sheet]) => sheet)).toEqual(['Contents', 'Table 2', 'Contents', 'Table 2'])
  expect(rows.map(r => [r.vintage, r.releasedAt, r.knownAt])).toEqual([
    ['initial', '2025-12-23T13:30:00.000Z', now], ['updated', '2026-01-22T13:30:00.000Z', now],
  ])
  expect(rows[1].observations).toMatchObject([
    { indicatorId: 'us.gdp.annualized', value: 4.4, previous: 3.8, before: 4.3 },
    { indicatorId: 'us.gdp.pce', value: 2.34, previous: 1.68 },
    { indicatorId: 'us.gdp.equipment', value: 0.28, previous: 0.44 },
    { indicatorId: 'us.gdp.net_exports', value: 1.62, previous: 4.83 },
  ])
  expect(await fetchUsGdpVintage('2025-Q3', 'second', request)).toEqual([])
  expect(await fetchUsGdpVintage('2025-Q3', 'third', request)).toEqual([])
  expect(await fetchUsGdpVintage('2025-Q4', 'updated', request)).toEqual([])
  expect(request).toHaveBeenCalledTimes(4)
})

it('历史文件按发布日期和季调季度验列，拒绝年表、错位季度及误套 NIPA 行号', () => {
  const date = 'January 22, 2026', data = table(4.4)
  const read = () => gdpReleaseValues(content(date), data, '2025-Q3', date)
  expect(read().map(o => o.value)).toEqual([4.4, 2.34, 0.28, 1.62])
  expect(() => gdpReleaseValues(content('December 23, 2025'), data, '2025-Q3', date)).toThrow('check_manually')
  for (const [r, c] of [[0, 0], [1, 3], [1, 4], [2, 3], [3, 3], [3, 4], [4, 1], [6, 1], [8, 0], [9, 1], [9, 4]]) {
    const value = data[r][c]
    data[r][c] = r === 8 ? 11 : null
    expect(read).toThrow('check_manually')
    data[r][c] = value
  }
  data[2][3] = 2024
  data[3][3] = 'Q4'
  data[3][4] = 'Q1 r'
  expect(gdpReleaseValues(content(date), data, '2025-Q1', date)[0].previous).toBe(3.8)
})

it('2024 年首季初值跳过修订均值表，从定日正文和同版季表取值', async () => {
  const article = '<article about="/news/2024/gross-domestic-product-first-quarter-2024-advance-estimate">' +
    '<h1>Gross Domestic Product, First Quarter 2024 (Advance Estimate)</h1>' +
    '<div class="field--name-field-release-date">EMBARGOED UNTIL RELEASE AT 8:30 a.m. EDT, Thursday, April 25, 2024</div>' +
    '<p>Real gross domestic product (GDP) increased at an annual rate of 1.6 percent in the first quarter of 2024 ' +
    '(table 1), according to the "advance" estimate released by the Bureau of Economic Analysis.</p>' +
    '<table><tr><td>Advance to second</td><td>0.5</td></tr></table>' +
    '<a href="/sites/default/files/2024-04/gdp1q24-adv.xlsx">Tables</a></article>'
  const data = table(1.6)
  data[2] = ['Line', null, 2023, 2023, 2024]
  data[3] = ['Line', null, 2023, 'Q4', 'Q1']
  vi.mocked(readWorkbookSheet).mockResolvedValueOnce(content('April 25, 2024')).mockResolvedValueOnce(data)
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(response(article)).mockResolvedValueOnce(workbook())
  const [row] = await fetchUsGdpVintage('2024-Q1', 'initial', request)
  expect(row.releasedAt).toBe('2024-04-25T12:30:00.000Z')
  expect(row.observations[0]).toMatchObject({ value: 1.6, before: null })
})

it('旧版稿件先验年份、版次、定日、正文和链接，交叉核对工作簿增速；403、404 均不补造', async () => {
  for (const bad of ['2025-12/gdp3q25-ini.xlsx', '3rd Quarter', 'December 23', 'third quarter', '4.3 percent', 'Initial Estimate']) {
    const request = vi.fn<typeof fetch>(async () => response(article().replace(bad, 'invalid')))
    await expect(fetchUsGdp('2025-Q3', request)).rejects.toThrow('check_manually')
    expect(request).toHaveBeenCalledOnce()
  }
  vi.mocked(readWorkbookSheet).mockResolvedValueOnce(content('December 23, 2025')).mockResolvedValueOnce(table(4.4))
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(response(article())).mockResolvedValueOnce(workbook())
  await expect(fetchUsGdp('2025-Q3', request)).rejects.toThrow('check_manually')
  for (const status of [403, 404, 429]) {
    const denied = vi.fn<typeof fetch>(async () => new Response(null, { status }))
    await expect(fetchUsGdp('2024-Q1', denied)).rejects.toThrow('http_' + status)
    expect(denied).toHaveBeenCalledOnce()
  }
})
