import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openWriter } from '../../server/db.ts'
import { observationAt } from '../../server/data/store.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { calculate, combine } from '../../server/collection/derived.ts'
import { collectBatch } from '../../server/collection/pipeline.ts'
import {
  fetchBojRates, fetchEcbRates, fetchFedRates, parseBojRate, policyRateSample,
} from '../../server/collection/policyRates.ts'
import { fetchPdfText } from '../../server/collection/pdfText.ts'

vi.mock('../../server/collection/pdfText.ts', () => ({ fetchPdfText: vi.fn() }))

const [fed, ecb, boj] = policyRateSample
const page = (html: string) => new Response(html, { headers: { 'content-type': 'text/html' } })
const replies = (...pages: string[]) => vi.fn<typeof fetch>(async (_, opts) => {
  expect(opts?.redirect).toBe('error')
  if (!pages.length) throw Error('unplanned_request')
  return page(pages.shift()!)
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime('2026-12-28T09:00:00.000Z')
  vi.stubGlobal('fetch', vi.fn(async () => { throw Error('no_network') }))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const path = new URL(fed.url).pathname
const notePath = path.replace('a.htm', 'a1.htm')
const fedDirectory = '<a href="' + path + '">HTML</a><a href="' + notePath + '">Implementation Note</a>'
const head = '<p class="article__time">December 09, 2026</p>'
const statement = head + '<h3 class="title">Federal Reserve issues FOMC statement</h3>' +
  '<p class="releaseTime">For release at 2:00 p.m. EST</p><a href="' + notePath + '">Note</a>' +
  '<p>The Committee decided to raise the target range for the federal funds rate by 1/4&nbsp;percentage point to 4 to 4‑1/4 percent.</p>' +
  '<p>A dissenter preferred a lower target range for the federal funds rate of 3 to 3-1/4 percent.</p>'
const note = head + '<h3>Implementation Note issued December 9, 2026</h3><a href="' + path + '">Statement</a>' +
  '<p>Reserve balances at 4.15 percent.</p><p>Effective December 10, 2026, the Federal Open Market Committee directs the Desk to:</p>' +
  '<ul><li>Undertake open market operations as necessary to maintain the federal funds rate in a target range of 4 to 4-1/4 percent.</li></ul>'

it('美联储按决议日发现定日声明，区分实施日、准备金利率和异议，允许分数使用不换行连字符', async () => {
  const request = replies(fedDirectory + fedDirectory, statement, note)
  const [row] = await fetchFedRates('2026-12', request)
  expect(request).toHaveBeenCalledTimes(3)
  expect(row).toEqual({ ...fed, firstSeenAt: new Date().toISOString(), knownAt: new Date().toISOString() })
  expect(row.releasedAt).toBe('2026-12-09T19:00:00.000Z')
  expect(row.locator).toContain('2026-12-10')
})

it('夏令时未变的目标区间仍有独立声明和执行日', async () => {
  const [row] = await fetchFedRates('2026-07', replies(...[fedDirectory, statement, note].map(s =>
    s.replaceAll('20261209', '20260729').replaceAll('December 10', 'July 30').replaceAll(/December 0?9/g, 'July 29')
      .replace('EST', 'EDT').replace('raise the', 'maintain the').replace('by 1/4&nbsp;percentage point to', 'at')
      .replace('4 to 4-1/4', '3-1/2 to 3‑3/4').replace('4 to 4‑1/4', '3-1/2 to 3-3/4'))))
  expect(row.releasedAt).toBe('2026-07-29T18:00:00.000Z')
  expect(row.observations.map(o => o.value)).toEqual([3.5, 3.75])
})

it('声明和实施说明日期、数值、时区或交叉链接冲突均中止，提前可见的声明不入库', async () => {
  for (const bad of [note.replace('4-1/4', '4-1/2'), note.replace('December 10', 'December 8'),
    note.replace('December 09', 'December 11'), note.replace(path, '/other.htm')]) {
    await expect(fetchFedRates('2026-12', replies(fedDirectory, statement, bad))).rejects.toThrow('check_manually')
  }
  await expect(fetchFedRates('2026-12', replies(fedDirectory, statement.replace('EST', 'EDT'), note))).rejects.toThrow()
  vi.setSystemTime(Date.parse(fed.releasedAt!) - 1)
  await expect(fetchFedRates('2026-12', replies(fedDirectory, statement, note))).rejects.toThrow('check_manually')
})

const ecbDirectory = '<dt isoDate="2026-12-17">17 December 2026</dt><dd><div class="title"><a href="' +
  new URL(ecb.url).pathname + '">Monetary policy decisions</a></div></dd>'
const decision = '<link rel="canonical" href="' + ecb.url + '"><main><h1>Monetary policy decisions</h1>' +
  '<p class="ecb-publicationDate">17 December 2026</p><h2>Key ECB interest rates</h2>' +
  '<p>The interest rates on the deposit facility, the main refinancing operations and the marginal lending facility ' +
  'will be increased to 2.75%, 2.90% and 3.15% respectively, with effect from 23 December 2026.</p></main>'

it('欧央行同一原稿利率按顺序读取，保留共同生效日，缺具体发布时间不猜测', async () => {
  const [row] = await fetchEcbRates('2026-12', replies(ecbDirectory, decision))
  expect(row).toEqual({ ...ecb, firstSeenAt: new Date().toISOString(), knownAt: new Date().toISOString() })
  expect(row.releasedAt).toBeNull()
  for (const bad of [decision.replace('2.90%', '2.90 bp'), decision.replace('deposit facility', 'lending facility'),
    decision.replace('2.90%', '2.20%'), decision.replace('23 December', '15 December'),
    decision.replace(', with effect from 23 December 2026', ''), decision.replace('17 December', '17 October')]) {
    await expect(fetchEcbRates('2026-12', replies(ecbDirectory, bad))).rejects.toThrow('check_manually')
  }
})

it('欧央行维持不变时查会议当时已生效的历史行，跳过未来行并核对三个利率', async () => {
  const unchanged = decision.replace('be increased to', 'remain unchanged at').replace(', with effect from 23 December 2026', '')
  const history = '<main><table><thead><tr><th>Date (with effect from)</th><th>Deposit facility</th>' +
    '<th>Main refinancing operations</th><th>Marginal lending facility</th></tr>' +
    '<tr><th></th><th></th><th>Fixed rate tenders</th><th></th><th></th></tr></thead><tbody>' +
    '<tr><td>2026</td><td>23 Dec.</td><td>3.00</td><td>3.15</td><td>-</td><td>3.40</td></tr>' +
    '<tr><td>2026</td><td>16 Sep.</td><td>2.75</td><td>2.90</td><td>-</td><td>3.15</td></tr></tbody></table></main>'
  const [row] = await fetchEcbRates('2026-12', replies(ecbDirectory, unchanged, history))
  expect(row.locator).toContain('2026-09-16')
  await expect(fetchEcbRates('2026-12', replies(ecbDirectory, unchanged, history.replace('2.90', '2.80')))).rejects.toThrow()
})

it('目录中外站或错期链接不请求，未来月份和来源限流不会重试', async () => {
  for (const link of [ecbDirectory.replace('href="/', 'href="https://example.org/'), ecbDirectory.replace('261217', '261216')]) {
    const request = replies(link)
    await expect(fetchEcbRates('2026-12', request)).rejects.toThrow('check_manually')
    expect(request).toHaveBeenCalledOnce()
  }
  for (const read of [fetchFedRates, fetchEcbRates, fetchBojRates]) {
    const request = vi.fn<typeof fetch>(async () => new Response(null, { status: 429 }))
    await expect(read('2027-01', request)).rejects.toThrow('not_due')
    await expect(read('2026-12', request)).rejects.toThrow('http_429')
    expect(request).toHaveBeenCalledOnce()
  }
})

const title = 'Change in the Guideline for Money Market Operations'
const bojHead = 'December 18, 2026\nBank of Japan\n' + title
const vote = 'At the Monetary Policy Meeting held today, the Policy Board of the Bank of Japan decided, by a 7-2 majority vote, ' +
  'to set the following guideline for money market operations for the intermeeting period: [Note]\n' +
  'The Bank will encourage the uncollateralized overnight call rate to remain at around 1.5\npercent.'
const text = bojHead + ' 1. ' + vote + '1 2. Basic loan rate at 1.75 percent.\n' +
  '1 The new guideline for money market operations will be effective from December 21, 2026.'
const dir = (file: string, caption: string) => '<table><tr><td>Dec.&nbsp;18, 2026</td><td><a href="' +
  file + '">' + caption + '&nbsp;[PDF&nbsp;218KB]</a></td></tr></table>'

it('日银只取决议首页的无担保隔夜目标，跳过参考图表和其他贷款利率', async () => {
  const pdf = new URL(boj.url).pathname
  const directory = dir(pdf.replace('a.pdf', 'b.pdf'), '(Reference) ' + title) + dir(pdf, title)
  vi.mocked(fetchPdfText).mockResolvedValueOnce(text)
  const request = replies(directory)
  const [row] = await fetchBojRates('2026-12', request)
  expect(fetchPdfText).toHaveBeenCalledExactlyOnceWith(boj.url, 1, request)
  expect(row).toEqual({ ...boj, firstSeenAt: new Date().toISOString(), knownAt: new Date().toISOString() })
  expect(row.locator).toContain('2026-12-21')
})

it('日银旧目录中的 HTML 入口必须链接到同日决议 PDF', async () => {
  const pdf = '/en/mopo/mpmdeci/mpr_2026/k260319a.pdf'
  const directory = dir(pdf.replace('mpr_', 'state_').replace('.pdf', '.htm'), 'Statement on Monetary Policy')
    .replace('Dec.&nbsp;18', 'Mar.&nbsp;19')
  const notice = '<main><a href="' + pdf + '">PDF Version</a></main>'
  const old = 'March 19, 2026 Bank of Japan Statement on Monetary Policy ' + vote.replace('[Note]', '[Note 1]')
  vi.mocked(fetchPdfText).mockResolvedValueOnce(old)
  const [row] = await fetchBojRates('2026-03', replies(directory, notice))
  expect(row.url).toBe('https://www.boj.or.jp' + pdf)
  await expect(fetchBojRates('2026-03', replies(directory, notice.replace('260319', '260123')))).rejects.toThrow()
  expect(fetchPdfText).toHaveBeenCalledOnce()
})

it('日银声明不会把异议当作目标，也不会把其他政策调整日当作利率生效日', () => {
  const other = bojHead.replace(title, 'Statement on Monetary Policy') + ' ' + vote +
    ' An alternative proposal sought 2 percent. ETF adjustments will be effective from January 1, 2027.'
  expect(parseBojRate(boj.period, other, boj.knownAt).locator).toContain('未另列生效日')
  for (const bad of [text.replace('uncollateralized', 'secured'), text.replace('December 18', 'December 17'),
    text.replace('December 21', 'December 17'), text.split('1 The new')[0], text + ' ' + vote]) {
    expect(() => parseBojRate(boj.period, bad, boj.knownAt)).toThrow('check_manually')
  }
})

it('三家央行按决议日重复入库，利差要求同版，回填前的截点不见事后数据', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'macro-meeting-rates-'))
  const db = openWriter(join(dir, 'test.sqlite'), 'replay')
  try {
    initializeCatalog(db)
    for (const [feed, row] of [['fed-rates', fed], ['ecb-rates', ecb], ['boj-rates', boj]] as const) {
      const run = (slot: string) => collectBatch(db, feed, '2026-12', slot, async () => [row])
      expect(await run('once')).toMatchObject({ status: 'ok', inserted: 1 })
      expect(await run('again')).toMatchObject({ status: 'ok', unchanged: 1 })
    }
    const key = 'ea.mro_dfr'
    expect(calculate(db, key, ecb.period, fed.knownAt)).toEqual({ value: null, reason: 'missing_input' })
    expect(calculate(db, key, ecb.period, ecb.knownAt)).toMatchObject({ value: 15, unit: '基点' })
    const dfr = observationAt(db, 'ea.dfr', ecb.period, ecb.knownAt)!
    const mro = observationAt(db, 'ea.mro', ecb.period, ecb.knownAt)!
    expect(combine(key, ecb.period, [mro, { ...dfr, release: { ...dfr.release, id: dfr.release.id + 1 } }]))
      .toEqual({ value: null, reason: 'edition_mismatch' })
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
