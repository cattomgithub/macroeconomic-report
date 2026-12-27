import { expect, it, vi, afterEach } from 'vitest'
import { fetchChinaTrade, fetchJapanTrade, tradeSample } from '../../server/collection/trade.ts'
import { htmlDocument, xmlDocument } from '../../server/collection/documents.ts'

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

it('解析文档脱离浏览环境并移除脚本与模板', () => {
  const doc = htmlDocument('<title>Test</title><p>正文</p><script>throw Error()</script><template>占位</template>')
  expect(doc.defaultView).toBeNull()
  expect(doc.body.textContent).toBe('正文')
  expect(() => xmlDocument('<!DOCTYPE report><report/>')).toThrow('check_manually')
})
