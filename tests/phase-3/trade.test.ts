import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi, afterEach, onTestFinished } from 'vitest'
import { fetchChinaTrade, fetchJapanTrade, parseJapanTradeSummary, tradeSample } from '../../server/collection/trade.ts'
import { htmlDocument, xmlDocument } from '../../server/collection/documents.ts'
import { fetchPdfText } from '../../server/collection/pdfText.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { collectBatch } from '../../server/collection/pipeline.ts'
import { observationAt } from '../../server/data/store.ts'
import { openWriter } from '../../server/db.ts'

vi.mock('../../server/collection/pdfText.ts', () => ({ fetchPdfText: vi.fn() }))

const [cn, first, second] = tradeSample
const monthly = { type: '月度统计', trade_date: '202611', export_value: 4297.09, import_value: 3121.87,
  total_value: 7418.97, imexgap_value: 1175.22, export_per: 30.2, import_per: 41.8, export_lj_per: 99 }
const data = (ed: 4 | 5) => {
  const initial = ed === 4
  const caption = initial ? '(Provisional)' : '(Exports:Detailed Data;Imports:Provisional(HS-code Basis))'
  return `<?xml version="1.0"?><hodoxml><sogakutsuki name="pg1">
    <kohyoymd>December ${initial ? '16' : '25'}, 2026</kohyoymd>
    <title>Value of Exports and Imports November 2026 ${caption}</title>
    <taishoymtonen>November 2026</taishoymtonen><taishoymzennen>November 2025</taishoymzennen>
    <export><sogakutonen>${initial ? '10,829,568' : '10,823,562'}</sogakutonen>
    <sogakuzennen>9,708,637</sogakuzennen><nobiritsu>11.5</nobiritsu></export>
    <import><sogakutonen>${initial ? '12,046,158' : '12,045,534'}</sogakutonen>
    <sogakuzennen>9,447,403</sogakuzennen><nobiritsu>27.5</nobiritsu></import>
    <sashihiki><sogakutonen>△${initial ? '1,216,590' : '1,221,972'}</sogakutonen></sashihiki>
  </sogakutsuki></hodoxml>`
}
const directory = '<a href="./trade-st_e/2026/2026112e.xml">20 days</a><a href="./trade-st_e/2026/2026115e.xml">Monthly</a>'
const page = (body: string, mime: string) => new Response(body, { headers: { 'content-type': mime } })
afterEach(() => vi.useRealTimers())

it('商务部月度表只取当月同比并与总额、差额核对，缺值和合并月不能用累计值代替', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(cn.knownAt)
  const request = vi.fn<typeof fetch>(async () => Response.json([[monthly]]))
  expect(await fetchChinaTrade(cn.period, request)).toEqual([cn])
  expect(String(request.mock.calls[0][1]?.body)).toBe('startDate=202611&endDate=202611')
  const read = (change: object) => fetchChinaTrade(cn.period, async () => Response.json([[{ ...monthly, ...change }]]))
  expect(await read({ export_per: null, import_per: null })).toEqual([])
  expect((await read({ export_per: 0 }))[0].observations[0].value).toBe(0)
  for (const bad of [{ import_per: null }, { trade_date: '202610' }, { imexgap_value: -10 },
    { total_value: 7417 }, { type: '累计' }, { export_per: '30.2' }]) {
    await expect(read(bad)).rejects.toThrow('check_manually')
  }
  await expect(fetchChinaTrade('2026-02', request)).rejects.toThrow('combined_period')
  expect(request).toHaveBeenCalledOnce()
})

it('日本海关月表跳过旬报，初版与详报分开，负号及百万日元换算保持不变', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(second.knownAt)
  const request = vi.fn<typeof fetch>(async url => {
    if (String(url).endsWith('.htm')) return page(directory, 'text/html')
    const early = url === first.url
    vi.setSystemTime(early ? first.knownAt : second.knownAt)
    return page(data(early ? 4 : 5), 'application/xml')
  })
  expect(await fetchJapanTrade('2026-11', request)).toEqual([first, second])
  expect(request).toHaveBeenCalledTimes(3)
  expect(second.observations[2].value).toBe(-12219.72)
  expect(await fetchJapanTrade('2026-10', request)).toEqual([])
})

it('拒绝月份、同比、余额及版本错配，不能将错误 HTML 解析为 XML', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(second.knownAt)
  for (const xml of [
    data(4).replace('November 2025', 'November 2024'), data(4).replace('11.5', '15.1'),
    data(4).replace('△', ''), data(4).replace('Provisional', 'Detailed Data'), data(4).slice(0,-10),
  ]) {
    await expect(fetchJapanTrade('2026-11', async url => String(url).endsWith('.htm')
      ? page(directory, 'text/html') : page(xml, 'application/xml'))).rejects.toThrow('check_manually')
  }
})

const summary = '令和6年2月21日 財 務 省 報 道 発 表 令和６年１月分貿易統計（速報）の概要\n' +
  '●総額\n輸 出 金 額 7兆 3,327億円 +11.9%\n輸 入 金 額 9兆 910億円 ▲ 9.6%\n差 引 金 額 ▲1兆 7,583億円\n' +
  '(注)伸率及び増加・減少は、断りなき場合は、対前年同月比による。季節調整値(伸率は対前月比)\n輸出額 5兆 100億円 + 9.9%'

it('过期的初报 XML 可核对日本海关同月日语初报，保留整数亿日元并排除季调段', async () => {
  const pdf = vi.mocked(fetchPdfText).mockResolvedValue(summary)
  const reader: typeof fetch = async input => {
    const url = String(input)
    if (url.endsWith('happyou_e.htm')) return page('<a href="./trade-st_e/2024/2024014e.xml">Report</a>', 'text/html')
    if (url.endsWith('happyou.htm')) return page('<a href="./trade-st/gaiyo2024_01.pdf">PDF</a>', 'text/html')
    return new Response(null, { status: 404 })
  }
  const [row] = await fetchJapanTrade('2024-01', reader)
  expect(row.vintage).toBe('initial')
  expect(row.locator).toContain('2024-02-21')
  expect(row.observations.map(o => o.value)).toEqual([11.9, -9.6, -17583])
  expect(pdf).toHaveBeenCalledWith('https://www.customs.go.jp/toukei/shinbun/trade-st/gaiyo2024_01.pdf', 1, reader)
  for (const invalid of ['速報', '令和６年１月', '2月21日', '対前年同月比', '7,583', '輸 出 金 額']) {
    expect(() => parseJapanTradeSummary('2024-01', summary.replace(invalid, 'X'), first.knownAt)).toThrow('check_manually')
  }
  expect(() => parseJapanTradeSummary('2024-01', summary, '2024-02-19T12:00:00.000Z')).toThrow('check_manually')
})

it('海关年度确定版与初报、进出口分阶段稿和详报分别选版，晚到详报不能覆盖确定版', async () => {
  const target = '2025-11'
  const archive = '<a href="./trade-st_e/2025/2025117e.xml">Fixed</a>'
  const read = (date = 'November 12, 2026'): typeof fetch => async input => {
    const url = String(input)
    if (url.endsWith('.htm')) return page(archive, 'text/html')
    const stage = Number(url.at(-6))
    const raw = data(stage === 4 ? 4 : 5).replace('November 2025', 'November 2024')
      .replaceAll('November 2026', 'November 2025')
      .replace(/December \d+, 2026/, ['December 17, 2025', 'December 25, 2025', 'January 29, 2026', date][stage - 4])
    return page(stage < 6 ? raw : raw.replace('(Exports:Detailed Data;Imports:Provisional(HS-code Basis))',
      stage === 6 ? '(Detailed Data)' : '(Fixed Annual)'), 'application/xml')
  }
  const rows = await fetchJapanTrade(target, read())
  expect(rows.map(r => r.vintage)).toEqual(['initial', 'second', 'full', 'fixed'])
  const dir = mkdtempSync(join(tmpdir(), 'jp-trade-'))
  const db = openWriter(join(dir, 'trade.sqlite'), 'replay')
  onTestFinished(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  initializeCatalog(db)
  const later = new Date(Date.parse(rows[3].knownAt) + 1000).toISOString()
  const delayed = { ...rows[2], firstSeenAt: later, knownAt: later }
  const run = await collectBatch(db, 'jp-trade', target, 'backfill', async () => [rows[3], delayed])
  expect(run.status).toBe('ok')
  expect(observationAt(db, 'jp.trade.balance', target, later)?.release.vintage).toBe('fixed')
  for (const bad of ['January 28, 2026', 'February 30, 2026']) {
    await expect(fetchJapanTrade(target, read(bad))).rejects.toThrow('check_manually')
  }
})

it('海关最新月表若已列出但缺失，不以旧版标记历史任务完成', async () => {
  const read: typeof fetch = async input => {
    if (String(input).endsWith('.htm')) return page(directory, 'text/html')
    if (String(input) === first.url) return page(data(4), 'application/xml')
    return new Response(null, { status: 404 })
  }
  await expect(fetchJapanTrade('2026-11', read)).rejects.toThrow('http_404')
})

it('海关归档读取遇到 403 或 429 不得触发其他版本请求', async () => {
  for (const status of [403, 429]) {
    const read = vi.fn<typeof fetch>(async input => String(input).endsWith('.htm')
      ? page(directory, 'text/html') : new Response(null, { status }))
    await expect(fetchJapanTrade('2026-11', read)).rejects.toThrow('http_' + status)
    expect(read).toHaveBeenCalledTimes(2)
  }
})

it('解析文档脱离浏览环境并移除脚本与模板', () => {
  const doc = htmlDocument('<title>Test</title><p>正文</p><script>throw Error()</script><template>占位</template>')
  expect(doc.defaultView).toBeNull()
  expect(doc.body.textContent).toBe('正文')
  expect(() => xmlDocument('<!DOCTYPE report><report/>')).toThrow('check_manually')
})
