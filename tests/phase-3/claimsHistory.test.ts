import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { openWriter } from '../../server/db.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { historySeries } from '../../server/collection/history.ts'
import { fillHistory, historyPlan } from '../../server/collection/historyFill.ts'
import { observationAt } from '../../server/data/store.ts'
import { fetchPdfText } from '../../server/collection/pdfText.ts'
import {
  claimsDates, createClaimsHistoryReader, fetchClaims, isClaimsSuspended, parseClaims,
} from '../../server/collection/claims.ts'

vi.mock('../../server/collection/pdfText.ts', () => ({ fetchPdfText: vi.fn() }))
const pdf = vi.mocked(fetchPdfText)
const now = '2026-12-28T10:00:00.000Z'
const restart = 'https://oui.doleta.gov/press/2025/112025.pdf'
const title = 'UNEMPLOYMENT INSURANCE WEEKLY CLAIMS SEASONALLY ADJUSTED DATA'
const first = 'the advance figure for seasonally adjusted initial claims was '
const second = 'The advance number for seasonally adjusted insured unemployment during the week ending '
const weekly = [
  'EMBARGOED UNTIL 8:30 A.M. (Eastern) Wednesday, July 03, 2024',
  title,
  'In the week ending June 29, ' + first + "238,000, an increase of 4,000 from the previous week's revised level.",
  "The previous week's level was revised up 1,000 from 233,000 to 234,000.",
  second + "June 22 was 1,858,000, an increase of 26,000 from the previous week's unrevised level of 1,832,000.",
].join('\n')
const resumed = [
  'EMBARGOED UNTIL 8:30 A.M. (Eastern) Thursday, November 20, 2025',
  'Note: there will be no publication of the Unemployment Insurance Claims news releases that would have been published',
  'from October 2, 2025, through November 13, 2025.',
  title,
  'In the week ending November 15, ' + first + "220,000, a decrease of 8,000 from the previous week's level.",
  second + "November 8 was 1,974,000, an increase of 28,000 from the previous week's level.",
  'WEEK ENDING November 15 November 8 Change November 1 Prior Year1 Initial Claims (SA) 220,000 228,000 -8,000 229,000',
  'WEEK ENDING November 8 November 1 Change October 25 Prior Year1 Insured Unemployment (SA) 1,974,000 1,946,000 +28,000 1,964,000',
  'Seasonally Adjusted US Weekly UI Claims (in thousands) Change Change from from Initial Prior 4-Week Insured Prior 4-Week',
  'Week Ending Claims Week Average Unemployment Week Average IUR',
  'September 13, 2025 232 -32 240.25 1,916 -12 1,927.50 1.3',
  'September 20, 2025 219 -13 237.75 1,921 5 1,923.00 1.3',
  'September 27, 2025 224 5 234.75 1,929 8 1,923.50 1.3',
  'October 4, 2025 235 11 227.50 1,928 -1 1,923.50 1.3',
  'October 11, 2025 220 -15 224.50 1,947 19 1,931.25 1.3',
  'October 18, 2025 232 12 227.75 1,957 10 1,940.25 1.3',
  'October 25, 2025 220 -12 226.75 1,964 7 1,949.00 1.3',
  'November 1, 2025 229 9 225.25 1,946 -18 1,953.50 1.3',
  'November 8, 2025 228 -1 227.25 1,974 28 1,960.25 1.3',
  'November 15, 2025 220 -8 224.25',
].join('\n')

function national() {
  const rows = ['09/20', '09/27', '10/04', '10/11', '10/18', '10/25', '11/01', '11/08'].map((d, i) => {
    const day = d + '/2025'
    return '<tr><th>' + day + '</th><td headers="' + day + ' sa_initial_claims">23' + i +
      ',000</td><td headers="' + day + ' sa_continued_claims">1,90' + i + ',000</td></tr>'
  })
  return '<h1>Report r539cy</h1><table><tr><th id="sa_initial_claims">S.A.</th><th id="sa_continued_claims">S.A.</th></tr>' +
    rows.join('') + '</table>'
}

const html = (body: string) => new Response(body, { headers: { 'content-type': 'text/html' } })
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(now)
  pdf.mockImplementation(async url => url === restart ? resumed : null)
})
afterEach(() => { vi.useRealTimers(); vi.resetAllMocks() })

it('已核实的周三用实际解禁时间和归档地址，周六跨月不平移', () => {
  const period = '2024-06-29'
  expect(claimsDates('2024-06', '2024-07-03T12:29:59.999Z')).not.toContain(period)
  expect(parseClaims(period, weekly, '2024-07-03T12:30:00.000Z')).toMatchObject({
    period, url: 'https://oui.doleta.gov/press/2024/070324.pdf', releasedAt: '2024-07-03T12:30:00.000Z',
  })
  for (const bad of ['Wednesday', 'July 03', 'June 29', 'June 22', '1,000 from']) {
    expect(() => parseClaims(period, weekly.replace(bad, 'other'))).toThrow('check_manually')
  }
  const seasonal = 'REVISION TO SEASONAL ADJUSTMENT FACTORS Note: Calendar Year (CY) 2024 seasonal factors are available. '
  expect(parseClaims(period, weekly.replace(title, seasonal + title)).observations).toHaveLength(4)
  expect(() => parseClaims(period, weekly.replace(title, 'unknown ' + title))).toThrow('check_manually')
})

it('七个停发周不访问不存在的周报，复发稿同时核对首页、前周值与千人历史表', async () => {
  const dates = ['2025-09', '2025-10', '2025-11'].flatMap(m => claimsDates(m)).filter(isClaimsSuspended)
  expect(dates).toHaveLength(7)
  expect(dates[0]).toBe('2025-09-27')
  expect(dates.at(-1)).toBe('2025-11-08')
  expect(await fetchClaims('2025-10')).toEqual([])
  expect(pdf).not.toHaveBeenCalled()
  const [row] = await fetchClaims('2025-11')
  expect(pdf).toHaveBeenCalledTimes(3)
  expect(pdf).toHaveBeenCalledWith(restart, 6, expect.any(Function))
  expect(row.observations.map(o => o.value)).toEqual([220000, 228000, 1974000, 1946000])
  expect(row.observations.every(o => o.before === null)).toBe(true)
  expect(() => parseClaims('2025-11-08', resumed)).toThrow('check_manually')
  for (const bad of ['October 2, 2025', 'thousands', 'October 4, 2025', '1,974 28', 'Initial Claims (SA)', '-8,000', '11 227.50']) {
    expect(() => parseClaims('2025-11-15', resumed.replace(bad, 'invalid'))).toThrow('check_manually')
  }
})

it('一次回填只读一份复发稿和一份全国表，七周各自保留两版及真实统计周', async () => {
  const read = createClaimsHistoryReader()
  const request = vi.fn<typeof fetch>(async () => html(national()))
  const rows = []
  for (const m of ['2025-09', '2025-10', '2025-11']) rows.push(...await read(m, request))
  expect(pdf.mock.calls.filter(call => call[0] === restart)).toHaveLength(1)
  expect(request).toHaveBeenCalledOnce()
  expect(String(request.mock.calls[0][1]?.body)).toContain('level=us&strtdate=2025&enddate=2025')
  const table = rows.filter(r => r.vintage === 'historical.2025-11-20')
  const current = rows.filter(r => r.vintage === 'current')
  expect(table).toHaveLength(7)
  expect(current).toHaveLength(7)
  expect(rows).toHaveLength(15)
  expect(table[1]).toMatchObject({ period: '2025-10-04', releasedAt: '2025-11-20T13:30:00.000Z', knownAt: now,
    observations: [{ period: '2025-10-04', value: 235000 }, { period: '2025-09-27', value: 1929000 }] })
  expect(current[1]).toMatchObject({ period: '2025-10-04', releasedAt: null, timeBasis: 'retrieval', knownAt: now,
    observations: [{ period: '2025-10-04', value: 232000 }, { period: '2025-09-27', value: 1901000 }] })
  expect([...table,...current].every(r => r.locator.includes('停发') &&
    r.observations.every(o => o.before === null && o.previous === null))).toBe(true)
})

it('全国表缺格不补零，其他周报 404 不触发全国表补录，403、429 后不重试', async () => {
  const missing = vi.fn<typeof fetch>(async () => html(national().replace('232,000', '')))
  const read = createClaimsHistoryReader()
  expect(await read('2025-08', missing)).toEqual([])
  expect(missing).not.toHaveBeenCalled()
  const rows = await read('2025-10', missing)
  expect(rows.filter(r => r.period === '2025-10-04').map(r => r.vintage)).toEqual(['historical.2025-11-20'])
  for (const status of [403, 429]) {
    const request = vi.fn<typeof fetch>(async () => new Response(null, { status }))
    const attempt = createClaimsHistoryReader()
    await expect(attempt('2025-10', request)).rejects.toThrow('http_' + status)
    await expect(attempt('2025-10', request)).rejects.toThrow('http_' + status)
    expect(request).toHaveBeenCalledOnce()
  }
})

it('历史回填优先复发附表，复发稿的前周比较值和后来现行表都不会变成停发周首报', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'claims-history-'))
  const db = openWriter(join(dir, 'test.sqlite'), 'live')
  onTestFinished(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  initializeCatalog(db)
  const request = vi.fn<typeof fetch>(async () => html(national()))
  const report = await fillHistory(db, 'claims', '2025-09', '2025-11', false, request)
  // Ordinary weekly PDFs other than the November 20 restart were mocked as absent.
  expect(report.runs.map(run => run.status)).toEqual(['partial', 'ok', 'partial'])
  expect(historyPlan(db, 'claims', '2025-09', '2025-11').completed).toEqual(['2025-10'])
  expect(request).toHaveBeenCalledOnce()
  expect(observationAt(db, 'us.claims.initial', '2025-10-04', '2025-11-20T13:30:00.000Z')).toBeUndefined()
  for (const [id, period, value] of [
    ['us.claims.initial', '2025-11-08', 228000],
    ['us.claims.continuing', '2025-11-01', 1946000],
  ] as const) {
    const result = historySeries(db, id, '2025-09', '2025-11', now)!
    expect(result.summary.firstReleasePeriods).toBe(1)
    expect(result.summary.suspendedBulletinPeriods).toHaveLength(7)
    const point = result.periods.find(p => p.period === period)!
    expect(point.availability.original).toBeNull()
    expect(point.versions).toHaveLength(3)
    expect(point.versions.filter(v => v.selected)).toMatchObject([{ vintage: 'historical.2025-11-20', value }])
    expect(observationAt(db, id, period, now)?.release.vintage).toBe('historical.2025-11-20')
  }
})
