import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { blsSample, checkNfpPdfText, fetchNfp, parseNfp } from '../../server/collection/bls.ts'
import { blsCalendar } from '../../server/collection/blsCalendar.ts'
import { fetchJecJobs, jecSample, parseJecJobs } from '../../server/collection/blsJec.ts'

// Reconstructed cells for testing. These strings are not archived official releases.
const day = '2026-11-06'
const month = '2026-10'
const lead = `embargoed until USDL-26-1632 8:30 a.m. (ET) Friday, November 6, 2026
THE EMPLOYMENT SITUATION -- October 2026
Total nonfarm payroll employment rose by 165,000 in October.
The change in total nonfarm payroll employment for August was revised up by 53,000, from +133,000 to +186,000,
and the change for September was revised up by 31,000, from +29,000 to +60,000.`
const table = (title: string, rows: string[]) => '<table><caption>' + title + '</caption>' +
  rows.map(row => '<tr><td>' + row.replaceAll('|', '</td><td>') + '</td></tr>').join('') + '</table>'
const a = table('Summary table A. Household data, seasonally adjusted', [
  'Category|Oct. 2025|Aug. 2026|Sept. 2026|Oct. 2026|Change',
  'Participation rate|-|61.6|61.8|61.9|0.1', 'Unemployment rate|-|4.1|4.2|4.1|-0.1',
])
const b = table('Summary table B. Establishment data, seasonally adjusted', [
  'Category|Oct. 2025|Aug. 2026|Sept. 2026(p)|Oct.<br>2026(p)',
  'EMPLOYMENT BY SELECTED INDUSTRY<br>(Over-the-month change, in thousands)',
  'Total nonfarm|-140|186|60|165', 'Total private|13|142|78|159',
  'HOURS AND EARNINGS<br>ALL EMPLOYEES', 'Total private', 'Average weekly hours|34.2|34.4|34.4|34.4',
  'Average hourly earnings|$36.85|$37.76|$37.86|$38.00',
])
const input = lead + a + b
const now = '2026-12-27T12:00:00.000Z'
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(now) })
afterEach(() => { vi.useRealTimers() })

it('一份非农发布保留四个分项及前值和两期修订，历史索引与正式原稿分开', () => {
  const result = parseNfp(day, month, input)
  expect(result).toMatchObject({ vintage: 'initial', timeBasis: 'embargo', releasedAt: '2026-11-06T13:30:00.000Z',
    firstSeenAt: now, knownAt: now, sourceId: 'bls', locator: expect.stringContaining('提供的原稿文本') })
  expect(blsSample[0]).toMatchObject({ vintage: 'indexed', firstSeenAt: null })
  expect(result.observations).toEqual(blsSample[0].observations)
  expect(parseNfp(day, month, lead).observations).toHaveLength(3)
  expect(parseNfp(day, month, input.replace('ALL EMPLOYEES', 'PRODUCTION WORKERS')).observations)
    .not.toContainEqual(expect.objectContaining({ indicatorId: 'us.hourly_earnings' }))
})

it('明确的负增量不因正文描述变化很小而归零，过去两次修订按各自月份核对', () => {
  const raw = `embargoed until USDL-26-1747 8:30 a.m. (ET) Friday, December 4, 2026
    THE EMPLOYMENT SITUATION -- November 2026
    Total nonfarm payroll employment was essentially unchanged in November (−6,000).
    The change for September was revised down by 57,000, from +60,000 to +3,000,
    and the change for October was revised down by 21,000, from +165,000 to +144,000.`
  expect(parseNfp('2026-12-04', '2026-11', raw).observations).toMatchObject([
    { period: '2026-11', value: -6000, previous: 144000 }, { period: '2026-09', value: 3000, before: 60000 },
    { period: '2026-10', value: 144000, before: 165000 },
  ])
  expect(() => parseNfp('2026-12-04', '2026-11', raw.replace('(−6,000)', ''))).toThrow('check_manually')
})

it('截断、错期、修订不一致、重复表、缺少单位或总量冲突均拒绝', () => {
  for (const raw of [
    lead.split('and the change')[0], lead.replace('August', 'June'), lead.replace('53,000', '52,000'),
    lead.replace('up by', 'down by'), input + a, input.replace('Sept. 2026', 'Sept. 2025'),
    input.replace('>186<', '>185<'), input.replace('>61.9<', '>61.0<'), input.replace('$38.00', '38.00'),
  ]) expect(() => parseNfp(day, month, raw)).toThrow('check_manually')
})

it('官方年历仅在已有时刻证据时给出 UTC，跨年区分统计月与发布日期', () => {
  expect(blsCalendar).toHaveLength(48)
  expect(blsCalendar.filter(r => r.plannedAt && r.timeSource)).toHaveLength(48)
  expect(blsCalendar.filter(r => r.date !== r.originalDate)).toMatchObject([
    { family: 'US-NFP', originalDate: '2026-02-06', date: '2026-02-11', period: '2026-01' },
    { family: 'US-CPI', originalDate: '2026-02-11', date: '2026-02-13', period: '2026-01' },
  ])
  expect(blsCalendar.filter(r => r.period === '2026-12')).toMatchObject([
    { family: 'US-NFP', date: '2027-01-08', period: '2026-12', plannedAt: '2027-01-08T13:30:00.000Z' },
    { family: 'US-CPI', date: '2027-01-13', period: '2026-12', plannedAt: '2027-01-13T13:30:00.000Z' },
  ])
  expect(blsCalendar.find(r => r.family === 'US-CPI' && r.period === '2026-03')).toMatchObject({
    date: '2026-04-10', plannedAt: '2026-04-10T12:30:00.000Z', status: 'scheduled', zone: 'America/New_York',
  })
})

it('美东 08:30 前不访问，解禁后仅请求一次固定归档，拒绝或限流不重试', async () => {
  const request = vi.fn<typeof fetch>(async () => new Response(input))
  vi.setSystemTime('2026-11-06T13:29:59.999Z')
  await expect(fetchNfp(day, month, request)).rejects.toThrow('not_due')
  expect(request).not.toHaveBeenCalled()
  vi.setSystemTime('2026-11-06T13:30:00Z')
  expect((await fetchNfp(day, month, request)).observations).toEqual(blsSample[0].observations)
  expect(request).toHaveBeenCalledExactlyOnceWith(blsSample[0].url, expect.objectContaining({ redirect: 'error' }))
  for (const status of [403, 429]) {
    const denied = vi.fn<typeof fetch>(async () => new Response('private', { status }))
    await expect(fetchNfp(day, month, denied)).rejects.toEqual(new Error('http_' + status))
    expect(denied).toHaveBeenCalledOnce()
  }
})

it('JEC 月表按列和用途隔离，限定当期并交叉检查分项合计、月差与修订', async () => {
  const header = '|Oct 2026|Sep 2026|M/M change'
  const jec = 'October 2026 | Released November 06, 2026 Bureau of Labor Statistics monthly figures are seasonally adjusted' +
    table('Labor', [header, 'Payroll jobs', 'Nonfarm|159.293M|159.128M|165K', 'Private|135.961M|135.802M|159K',
      'Government|23.332M|23.326M|6K', 'Unemployment', 'Official rate (U-3)|4.1%|4.2%|-0.1pp',
      'Labor force participation rate', '16 years and over|61.9%|61.8%|0.1pp']) +
    table('Earnings', [header, 'Hourly earnings|$32.75|$32.63', 'All employees', 'Hourly earnings|$38.00|$37.86']) +
    table('Revisions', ['|1st|2nd|3rd', 'Nonfarm jobs added', 'October 2026|165K', 'September 2026|29K|60K',
      'August 2026|162K|133K|186K'])
  const result = parseJecJobs(month, jec)
  expect(result).toMatchObject({ vintage: 'jec', sourceId: 'jec', timeBasis: 'retrieval', releasedAt: null })
  expect(result.observations).toEqual(jecSample[0].observations)
  for (const raw of [jec.replace('165K', '164K'), jec.replace('Oct 2026', 'Nov 2026'), jec.replace('U-3', 'U-6')]) {
    expect(() => parseJecJobs(month, raw)).toThrow('check_manually')
  }
  await expect(fetchJecJobs(month, async () => new Response('blocked', { status: 403 }))).rejects.toThrow('http_403')
})

it('本地就业报告 PDF 只校验，摘要表月份、总量、修订和工时分组必须一致', () => {
  const pdf = lead + `
Summary table A. Household data, seasonally adjusted
[Numbersinthousands]
Changefrom:
Oct. Aug. Sept. Oct.
Category Sept.2026-
2025 2026 2026 2026
Oct.2026
Participationrate.... 62.0 61.8 61.8 61.9 0.1
Unemploymentrate.... 4.1 4.1 4.2 4.1 -0.1
Summary table B. Establishment data, seasonally adjusted
Oct. Aug. Sept. Oct.
Category 2025 2026 2026p 2026p
EMPLOYMENTBYSELECTEDINDUSTRY
(Over-the-monthchange,inthousands)
Totalnonfarm.... -140 186 60 165
Totalprivate.... 13 142 78 159
HOURSANDEARNINGS
ALLEMPLOYEES
Totalprivate
Averageweeklyhours.... 34.2 34.4 34.4 34.4
Averagehourlyearnings.... $36.85 $37.76 $37.86 $38.00`
  expect(checkNfpPdfText(day, month, pdf)).toMatchObject({
    observations: blsSample[0].observations, confirmsRelease: false,
  })
  for (const bad of [pdf.replace('186 60', '180 60'), pdf.replace('Sept.', 'Oct.'), pdf + pdf,
    pdf.replace('Totalprivate....', 'Government....'), pdf.replace('ALLEMPLOYEES', 'PRODUCTION'),
    pdf.replace('$38.00', '38.00'), pdf.replace('2026p', '2025p'), pdf.replace('4.1 -0.1', '4.1 -0.2')]) {
    expect(() => checkNfpPdfText(day, month, bad)).toThrow('check_manually')
  }
})
