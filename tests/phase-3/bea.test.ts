import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zipSync } from 'fflate'
import type { SheetData } from 'read-excel-file/node'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { beaSample, fetchPce, fetchUsGdp, fetchUsGdpVintage, fetchUsTrade } from '../../server/collection/bea.ts'
import { gdpValues, tradeValues } from '../../server/collection/beaTables.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { collectBatch } from '../../server/collection/pipeline.ts'
import { fetchSheet, readWorkbookSheet } from '../../server/collection/workbook.ts'
import { observationAt } from '../../server/data/store.ts'
import { openWriter } from '../../server/db.ts'

const now = '2026-12-28T00:00:00.000Z'
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(now) })
afterEach(() => { vi.useRealTimers() })

function article(index: number, title: string, body: string, table: string[][]) {
  const path = new URL(beaSample[index].url).pathname
  return '<article about="' + path + '"><h1>' + title + '</h1>' +
    '<div class="field--name-field-release-date">EMBARGOED UNTIL RELEASE AT 8:30 a.m. EDT, Thursday, April 30, 2026</div>' +
    body + '<table>' + table.map(row => '<tr><td>' + row.join('</td><td>') + '</td></tr>').join('') + '</table></article>'
}
const response = (html: string) => new Response(html, { headers: { 'content-type': 'text/html' } })

it('三次实际 GDP 定日发布共存，同一季度按核验截点返回各版及对应分项', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'macro-bea-'))
  const db = openWriter(join(dir, 'test.sqlite'), 'replay')
  try {
    initializeCatalog(db)
    const rows = beaSample.filter(r => r.family === 'US-GDP')
    expect(await collectBatch(db, 'us-gdp', '2026-Q1', 'a', async () => rows)).toMatchObject({ status: 'ok', inserted: 3 })
    expect(await collectBatch(db, 'us-gdp', '2026-Q1', 'b', async () => rows)).toMatchObject({ unchanged: 3 })
    const at = (id: string, time: string) => observationAt(db, 'us.gdp.' + id, '2026-Q1', time)?.observation
    expect(at('annualized', rows[0].releasedAt!)).toBeUndefined()
    expect(rows.map(r => at('annualized', r.knownAt)?.value)).toEqual([2, 1.6, 2.1])
    expect(rows.map(r => at('annualized', r.knownAt)?.before)).toEqual([null, 2, 1.6])
    expect(rows.map(r => at('net_exports', r.knownAt)?.value)).toEqual([-1.3, -1.25, -0.37])
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('先验原稿时区、报告季与折年口径，分项归档未到不借用现行序列', async () => {
  const html = article(0, 'GDP (Advance Estimate), 1st Quarter 2026',
    '<p>Real gross domestic product (GDP) increased at an annual rate of 2.0 percent.</p>',
    [['Real GDP (SAAR) from 2025:Q4 to 2026:Q1'], ['', 'Advance Estimate'], ['Real GDP', '2.0']])
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(response(html)).mockResolvedValueOnce(new Response('', { status: 404 }))
  const [row] = await fetchUsGdpVintage('2026-Q1', 'initial', request)
  expect(row).toMatchObject({ releasedAt: '2026-04-30T12:30:00.000Z', knownAt: now,
    observations: [{ indicatorId: 'us.gdp.annualized', value: 2, previous: null }] })
  expect(request.mock.calls[1][0]).toBe(beaSample[0].locator.split('，').at(-1))
  for (const invalid of ['EDT', 'SAAR', '2026:Q1', '2.0 percent', 'Thursday']) {
    await expect(fetchUsGdpVintage('2026-Q1', 'initial', async () => response(html.replace(invalid, 'bad'))))
      .rejects.toThrow('check_manually')
  }
})

it('季度归档工作表核对发布日期、季度、行码和单位，防止错取年表或相邻季度', () => {
  const rows: SheetData = [
    ['Table 1.1.2. Contributions to Percent Change in Real Gross Domestic Product'],
    ['Seasonally adjusted at annual rates'], ['Quarterly data from 2025Q4 to 2026Q1'], ['Bureau of Economic Analysis'],
    ['Data published April 30, 2026'], [], [], ['Line', null, null, '2025Q4', '2026Q1'],
    [null, 'Percent change at annual rate:'], ['1', 'Gross domestic product', 'A191RL', 0.5, 2],
    [null, 'Percentage points at annual rates:'], ['2', 'Personal consumption expenditures', 'DPCERY', 1.3, 1.08],
    ['11', 'Equipment', 'Y033RY', 0.23, 0.88], ['15', 'Net exports of goods and services', 'A019RY', -0.22, -1.30],
  ]
  const read = () => gdpValues(rows, '2026-Q1', 'April 30, 2026')
  expect(read().map(r => r.value)).toEqual([2, 1.08, 0.88, -1.3])
  for (const [r, c] of [[1, 0], [4, 0], [7, 4], [10, 1], [12, 2]]) {
    const saved = rows[r][c]
    rows[r][c] = 'different'
    expect(read).toThrow('check_manually')
    rows[r][c] = saved
  }
})

it('PCE 区分同比、季调环比和前月，正文与表格冲突即停止', async () => {
  const core = '. Excluding food and energy, the PCE price index increased '
  const html = article(3, 'Personal Income and Outlays, March 2026',
    '<p>From the preceding month, the PCE price index for March increased 0.7 percent' + core + '0.3 percent.</p>' +
    '<p>From the same month one year ago, the PCE price index for March increased 3.5 percent' + core + '3.2 percent.</p>',
    [['Percent change from preceding month'], ['', 'February', 'March'], ['PCE price index', '0.4', '0.7'],
      ['PCE price index, excluding food and energy', '0.4', '0.3']])
  const [row] = await fetchPce('2026-03', async () => response(html))
  expect(row.observations).toEqual(beaSample[3].observations)
  await expect(fetchPce('2026-03', async () => response(html.replace('0.7 percent', '0.8 percent'))))
    .rejects.toThrow('check_manually')
})

it('贸易表只取本年月行和 Total 列，允许 1 百万美元舍入差，不自行替换差额', () => {
  const rows: SheetData = [
    [], ['Part A: Seasonally Adjusted (by Commodity/Service)'], ['Exhibit 1. U.S. International Trade in Goods and Services'],
    ['In millions of dollars.'], ['Period', 'Balance', null, null, 'Exports', null, null, 'Imports'],
    [null, 'Total', null, null, 'Total', null, null, 'Total'], ['2025'], ['March', 10], ['2026'],
    ['Jan. - Mar.', -172760], ['February (R)', -57777, null, null, 314673, null, null, 372449],
    ['March', -60307, null, null, 320859, null, null, 381165], ['(1) Data are presented on a balance of payments (BOP) basis.'],
  ]
  const read = () => tradeValues(rows, '2026', 'March')
  expect(read().map(r => r.value)).toEqual([320859, 381165, -60307])
  rows[11][1] = -60308
  expect(read).toThrow('check_manually')
})

it('错误期间不发请求，403 立即停止，归档大小、类型和结构受限', async () => {
  const request = vi.fn<typeof fetch>(async () => new Response('private', { status: 403 }))
  await expect(fetchUsGdp('2026-04', request)).rejects.toThrow('check_manually')
  await expect(fetchUsTrade('2026-13', request)).rejects.toThrow('check_manually')
  await expect(fetchPce('2027-04', request)).rejects.toThrow('not_due')
  await expect(fetchUsGdp('2026-Q1', request)).rejects.toEqual(new Error('http_403'))
  expect(request).toHaveBeenCalledOnce()
  const file = beaSample[0].locator.split('，').at(-1)!
  await expect(fetchSheet(file, 'T10102-Q', async () => response('<html>error</html>'))).rejects.toThrow('check_manually')
  await expect(fetchSheet(file, 'T10102-Q', async () => new Response('test', {
    headers: { 'content-type': 'application/octet-stream', 'content-length': '9000000' },
  }))).rejects.toThrow('check_manually')
  const archive = zipSync({ 'xl/workbook.xml': new Uint8Array(), '[Content_Types].xml': new Uint8Array(),
    'xl/vbaProject.bin': new Uint8Array() })
  await expect(readWorkbookSheet(Buffer.from(archive), 1)).rejects.toThrow('check_manually')
})
