import type { SheetData } from 'read-excel-file/node'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchJapanCpi, fetchTokyoCpi, fetchWages, japanSample } from '../../server/collection/japan.ts'
import { prices, wages } from '../../server/collection/japanTables.ts'
import { fetchSheet } from '../../server/collection/workbook.ts'

vi.mock('../../server/collection/workbook.ts', () => ({ fetchSheet: vi.fn() }))
const sheet = vi.mocked(fetchSheet)
const html = (text: string) => new Response(text, { headers: { 'Content-Type': 'text/html' } })
// ASCII character references work in both the official Shift_JIS and UTF-8 pages.
const page = (text: string) => html(text.replace(/[^\x00-\x7f]/g, c => '&#' + c.charCodeAt(0) + ';'))
const [national, tokyo, initial, final] = japanSample
beforeEach(() => {
  sheet.mockReset()
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(national.knownAt)
})
afterEach(() => { vi.useRealTimers() })

const parts = {
  '1-1': ['中分類指数(全国)', '000040541438', ['0161', '0178', '0167'],
    ['生鮮食品を除く総合', '生鮮食品及びエネルギーを除く総合', 'エネルギー'], [2.2, 2.2, 2.2], [2.6, 2.2, 7.7]],
  '2-1': ['財・サービス分類指数(全国)', '000040541444', ['0220'], ['サービス'], [1.4], [1.4]],
  '1-2': ['中分類指数(東京都区部)', '000040541441', ['0001', '0161'], ['総合', '生鮮食品を除く総合'], [2.8, 2.8], [3.1, 3.1]],
} as const

function cpiSheet(code: keyof typeof parts): SheetData {
  const [title, , ids, names, prior, values] = parts[code]
  const local = code === '1-2'
  const rows: SheetData = Array.from({ length: 16 }, () => [])
  rows[3][8] = '2025年基準消費者物価指数'
  rows[4][8] = '第' + code + '表'
  rows[5][8] = title
  rows[6][7] = '月次，前年同月比(％)'
  if (local) rows[7][7] = '注) 最新月の数値は速報値である。'
  rows[8][11] = '類・品目符号'
  rows[9][11] = '類・品目'
  ids.forEach((id, i) => {
    rows[8][12 + i] = id
    rows[9][12 + i] = names[i]
    rows[12][12 + i] = '前年同月比'
    rows[13][12 + i] = '％'
  })
  for (const index of [14, 15]) {
    const m = index - (local ? 3 : 4)
    rows[index] = ['m0' + code, '2026' + m, '03', '01', null, '1', null, null, '2026年' + m + '月',
      local ? '13100' : '00000', local ? '東京都区部' : '全国', null, ...(index === 14 ? prior : values)]
  }
  return rows
}

const list = Object.values(parts).map(([name, id]) => `<article class="stat-dataset_list-item">${name}
  <a class="js-data" href="/?toukei=00200573&tstat=000001243876&cycle=1&stat_infid=${id}" data-value="${id}">月次</a>
  <a data-file_type="EXCEL" href="/stat-search/file-download?statInfId=${id}&fileKind=0">EXCEL</a></article>`).join('')
const link = `<a href="${national.url}">最新の詳細結果表</a>`
const jp = '<h1>2025年基準 消費者物価指数 全国 2026年（令和8年）11月分（2026年12月18日公表）</h1>' + link
const ward = '<h1>2025年基準 消費者物価指数 東京都区部 2026年（令和8年）12月分（中旬速報値）</h1><p>2026年12月25日公表</p>' + link
const read = (input: string, index = list): typeof fetch => async url => page(url === national.url ? index : input)

it('全国同比按两个表和四项代码定位，取到的是当前发布版本，未公布的月份不填旧数据', async () => {
  sheet.mockResolvedValueOnce(cpiSheet('1-1')).mockResolvedValueOnce(cpiSheet('2-1'))
  expect(await fetchJapanCpi('2026-11', read(jp))).toEqual([national])
  expect(sheet.mock.calls.map(([url, n]) => [new URL(url).searchParams.get('statInfId'), n]))
    .toEqual([['000040541438', 3], ['000040541444', 3]])
  expect(await fetchJapanCpi('2026-12', read(jp))).toEqual([])
  expect(sheet).toHaveBeenCalledTimes(2)
})

it('区部仅最新月标为速報，历史月取表中确报，不把全国更新日代作东京发布时间', async () => {
  vi.setSystemTime(tokyo.knownAt)
  sheet.mockResolvedValue(cpiSheet('1-2'))
  expect(await fetchTokyoCpi('2026-12', read(ward))).toEqual([tokyo])
  expect(await fetchTokyoCpi('2026-11', read(ward))).toMatchObject([{
    vintage: 'full', plannedAt: null, releasedAt: null, observations: [{ value: 2.8 }, { value: 2.8 }],
  }])
  await expect(fetchTokyoCpi('2026-11', read(jp))).rejects.toThrow('check_manually')
})

it('空值只省略对应项目，负值和零保留，地区、日期、单位或分类冲突转人工', () => {
  const parse = (rows: SheetData) => prices(rows, '1-1', '2026-11', '2026-11')
  const partial = cpiSheet('1-1')
  partial[15].splice(12, 3, 0, '＊', -4)
  expect(parse(partial).map(o => o.value)).toEqual([0, -4])
  for (const [r, c, text] of [[3, 8, '基准变化'], [6, 7, '月次，前月比(％)'], [8, 12, '0001'], [9, 12, '総合'],
    [13, 12, '円'], [15, 1, '202610'], [15, 9, '13100'], [15, 10, '東京都区部']] as const) {
    const rows = cpiSheet('1-1')
    rows[r][c] = text
    expect(() => parse(rows)).toThrow('check_manually')
  }
})

function wageSheet(isFirst: boolean): SheetData {
  return [
    ['時系列表第１表　賃金指数'], [], ['（事業所規模５人以上）'], [null, null, '調　査　産　業　計'], [],
    [null, null, null, '前年比', '実質前年比'], [null, null, null, '％', '％'], ['現　金　給　与　総　額'],
    ['2025年'], ['2025年10月', null, 94.2, 2.5, -0.8], ['2026年９月', null, 97.6, 4.4, 2],
    isFirst ? ['10月(速報)', null, 97.6, 3.6, 0.9] : ['10月', null, 97.5, 3.5, 0.7],
    ['きまって支給する給与'], ['10月', null, 114.5, 3.4, '－'], ['注：消費者物価指数（持家の帰属家賃を除く総合）'],
  ]
}

const labor: typeof fetch = async url => {
  const first = url === initial.url
  const type = first ? 'p' : 'r'
  return page(`<h1>毎月勤労統計調査 2026（令和8）年10月分結果${first ? '速報' : '確報'}</h1>
    <div>2026（令和8）年12月${first ? 8 : 23}日</div><a href="xls/2610t01${type}.xlsx">時系列第1表　賃金指数</a>`)
}

it('工资按同一范围保留初报和确报，上月同比与同月修订前值分开', async () => {
  sheet.mockImplementation(async url => {
    const first = url.endsWith('p.xlsx')
    vi.setSystemTime(first ? initial.knownAt : final.knownAt)
    return wageSheet(first)
  })
  expect(await fetchWages('2026-10', labor)).toEqual([initial, final])
  expect(await fetchWages('2026-10', async (url, options) =>
    url === final.url ? new Response(null, { status: 404 }) : labor(url, options))).toEqual([initial])
})

it('工资拒绝企业规模、平减口径、初报标志或统计期错误', () => {
  for (const [r, value] of [[2, '（事業所規模30人以上）'], [7, '定期給与'], [11, '10月'], [14, '総合']] as const) {
    const data = wageSheet(true)
    data[r][0] = value
    expect(() => wages(data, '2026-10', true)).toThrow('check_manually')
  }
  expect(() => wages(wageSheet(false), '2026-09', false)).toThrow('check_manually')
})

function splitWages(first: boolean): [SheetData, SheetData] {
  const months: SheetData = [
    ['令和５年'], ['令和５年12月', null, 90, 1.5], [first ? '６年１月(速報)' : '６年１月', null, 94, first ? 2 : 1.5],
  ]
  const nominal: SheetData = [
    ['時系列表第１表　賃金指数'], [], ['（事業所規模５人以上）'], [null, null, '調査産業計'],
    ['年月', null, null, null, '一般労働者'], [null, null, null, '前年比'], [null, null, null, '％'],
    ['現金給与総額'], ...months, ['きまって支給する給与'],
  ]
  const real: SheetData = [
    ['時系列表第６表'], ['実質賃金指数'], [], ['（事業所規模５人以上）'], [null, null, '現金給与総額'],
    ['年月'], [null, null, null, '前年比'], [null, null, null, '％'], ...structuredClone(months),
    ['注：実質賃金は、名目賃金指数を消費者物価指数（持家の'], ['帰属家賃を除く総合）で除して算出している。'],
  ]
  real[9][3] = -1
  real[10][3] = first ? -0.6 : -1.1
  return [nominal, real]
}

it('早期工资按令和年月识别原稿，分开读时序表 1 与 6，保留上月与同月初报值', async () => {
  const historical = (label: string): typeof fetch => async url => {
    const first = String(url).endsWith('p.html')
    const suffix = first ? 'p' : 'r'
    return page('<h1>毎月勤労統計調査　令和6年1月分結果' + (first ? '速報' : '確報') + '</h1>' +
      '<p>令和6年' + (first ? '3月7日' : '4月8日') + '</p>' +
      '<a href="xls/2401t01' + suffix + '.xlsx">時系列第1表　賃金指数</a>' +
      '<a href="xls/2401t06' + suffix + '.xlsx">時系列第6表　' + label + '</a>')
  }
  sheet.mockImplementation(async url => splitWages(url.endsWith('p.xlsx'))[url.includes('t06') ? 1 : 0])
  const rows = await fetchWages('2024-01', historical('実質賃金指数'))
  expect(sheet).toHaveBeenCalledTimes(4)
  expect(rows.map(r => r.vintage)).toEqual(['initial', 'full'])
  expect(rows[0].locator).toContain('2024-04-02 更正前原稿')
  expect(rows[1].observations).toMatchObject([
    { value: 1.5, previous: 1.5, before: 2 }, { value: -1.1, previous: -1, before: -0.6 },
  ])
  await expect(fetchWages('2024-01', historical('各国公表による主要国の実質賃金'))).rejects.toThrow('check_manually')
})

it('早期工资第 6 表需对齐报告月、初报状态、单位规模和平减口径，排除 30 人以上列', () => {
  const [nominal, real] = splitWages(true)
  const parse = (table: SheetData) => wages(nominal, '2024-01', true, table)
  real[3] = []
  real[4] = [null, null, '事業所規模５人以上', null, null, null, '事業所規模30人以上']
  real[5] = ['年月', null, '現金給与総額']
  real[10][7] = 10
  expect(parse(real)[1].value).toBe(-0.6)
  for (const [r, c, value] of [[4, 2, '事業所規模30人以上'], [5, 2, 'きまって支給する給与'], [7, 3, '円'],
    [9, 0, '令和5年11月'], [10, 0, '6年1月'], [12, 0, '帰属家賃を含む総合)']] as const) {
    const copy = structuredClone(real)
    copy[r][c] = value
    expect(() => parse(copy)).toThrow('check_manually')
  }
  expect(() => wages(nominal, '2024-01', true)).toThrow('check_manually')
})

it('拒绝未到月份、非官方链接、标识不一致及限流，不下载工作簿', async () => {
  const denied = vi.fn<typeof fetch>(async () => new Response('private', { status: 429 }))
  await expect(fetchWages('2027-01', denied)).rejects.toThrow('not_due')
  await expect(fetchWages('2026-10', denied)).rejects.toEqual(new Error('http_429'))
  expect(denied).toHaveBeenCalledOnce()
  await expect(fetchJapanCpi('2026-11', read(jp.replace('www.e-stat.go.jp', 'example.org')))).rejects.toThrow('check_manually')
  await expect(fetchJapanCpi('2026-11', read(jp, list.replace('00200573', '00000000')))).rejects.toThrow('check_manually')
  expect(sheet).not.toHaveBeenCalled()
})
