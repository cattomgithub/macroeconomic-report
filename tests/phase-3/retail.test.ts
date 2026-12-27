import type { SheetData } from 'read-excel-file/node'
import { expect, it, vi } from 'vitest'
import { fetchRetail, retailSample, retailValues } from '../../server/collection/retail.ts'

// Synthetic rows in the Census MARTS template. Each of the 13 categories has a different amount.
function example(): SheetData {
  const rows: SheetData = Array.from({ length: 17 }, () => Array(11).fill(null))
  rows[0][0] = 'Table 1. Estimated Monthly Sales for Retail and Food Services, by Kind of Business'
  rows[3][0] = 'Sales in millions of dollars'
  rows[5][9] = 'Adjusted2'
  rows[6][0] = 'NAICS1'
  rows[6][1] = 'Kind of Business'
  rows[6][9] = 2026
  rows[7][9] = 'Mar.3'
  rows[7][10] = 'Feb.'
  rows[8][9] = '(a)'
  rows[8][10] = '(p)'
  rows[10][1] = 'Retail & food services'
  rows[11][1] = 'total'
  rows[11][9] = 104
  rows[11][10] = 91
  rows[16][1] = 'Retail'
  rows[16][9] = 90
  rows[16][10] = 78
  for (const [i, code] of [441,442,443,444,445,446,447,448,451,452,453,454,722].entries()) {
    const row = Array(11).fill(null)
    if (code === 444) rows.push([code, 'Building material', ...Array(9).fill(null)])
    else row[0] = code
    row[1] = 'Category'
    row[9] = i + 2
    row[10] = i + 1
    rows.push(row)
  }
  rows.push(['Source: U.S. Census Bureau, Advance Monthly Retail Trade Survey, April 21, 2026.'])
  return rows
}

it('控制组的四项剔除和九项加总一致，使用同版当月及前月季调金额', () => {
  expect(retailValues('2026-03', example(), 'April 21, 2026')).toEqual([
    { total: 104, retained: 75 }, { total: 91, retained: 66 },
  ])
  const [row] = retailSample
  expect(row.releasedAt).toBe('2026-04-21T12:30:00.000Z')
  expect(row.observations[0].value).toBe(0.8)
  expect(row.locator).toMatch(/410030.*406929/)
})

it('错版、非季调、月份错位、子项抑制、重复行业和两种汇总冲突时停止', () => {
  const read = (rows: SheetData) => retailValues('2026-03', rows, 'April 21, 2026')
  for (const [r, c] of [[5, 9], [6, 9], [7, 10], [8, 9], [19, 9]]) {
    const rows = example()
    rows[r][c] = '(S)'
    expect(() => read(rows)).toThrow('check_manually')
  }
  const rows = example()
  expect(() => read([...rows, rows[17]])).toThrow('check_manually')
  rows[19][9] = 50
  expect(() => read(rows)).toThrow('check_manually')
  expect(() => retailValues('2026-03', example(), 'May 21, 2026')).toThrow('check_manually')
})

it('未到发布月、无归档和访问被拒时不猜值', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('', { status: 404 }))
    .mockResolvedValueOnce(new Response('', { status: 403 }))
  await expect(fetchRetail('2099-01', request)).rejects.toThrow('not_due')
  expect(await fetchRetail('2026-03', request)).toEqual([])
  await expect(fetchRetail('2026-03', request)).rejects.toThrow('http_403')
  expect(request).toHaveBeenCalledTimes(2)
})
