import { expect, it, onTestFinished, vi } from 'vitest'
import { fetchPbc, fetchPbcLoans, parsePbcReport, parsePbcTable, pbcSample } from '../../server/collection/pbc.ts'
import { pbcIndicators } from '../../server/collection/pbcCatalog.ts'

const [money, stock, flow, balance, loans] = pbcSample
const period = money.period
const reply = (html: string) => new Response(html, { headers: { 'content-type': 'text/html' } })
function page(title: string, stamp: string, ...lines: string[]) {
  return '<title>' + title + '</title><meta name="ArticleTitle" content="' + title + '">' +
    '<meta name="PubDate" content="' + stamp.slice(0, 10) + '"><h2>' + title + '</h2>' + stamp +
    '<div id="zoom">' + lines.map(s => '<p>' + s + '</p>').join('') + '</div>'
}
const report = page('2026年11月金融统计数据报告', '2026-12-14 17:00:01',
  '初步统计，2026年11月末社会融资规模存量为470.67万亿元，同比增长7%。',
  '初步统计，2026年前十一个月社会融资规模增量累计为30.21万亿元。',
  '11月末，广义货币(M2)余额361.04万亿元，同比增长7.1%。狭义货币(M1)余额117.67万亿元，同比增长4.2%。',
  '前十一个月人民币贷款增加11.64万亿元。分部门看，住户贷款减少1.8万亿元。',
  '自统计2025年1月份数据起，M1包括个人活期存款、非银行支付机构客户备付金。')
const january = page('2026年1月金融统计数据报告', '2026-02-13 17:00:04',
  '1月份人民币贷款增加4.71万亿元。分部门看，住户贷款增加4565亿元，其中，短期贷款增加1097亿元，中长期贷款增加3469亿元；' +
  '企（事）业单位贷款增加4.45万亿元，其中，短期贷款增加2.05万亿元，中长期贷款增加3.18万亿元，票据融资减少8739亿元。')

function table(...rows: string[][]) {
  return '<table>' + rows.map(r => '<tr><td>' + r.join('</td><td>') + '</td></tr>').join('') + '</table>'
}
const empty = Array(6).fill('')
const flowTable = table(['社会融资规模增量统计表'], ['AFRE'], ['单位：亿元人民币'], ['Unit'], ['项目 Items 月份 Month'],
  ['社会融资规模增量', ...empty, '政府债券'], ['AFRE(flow)', ...empty, 'Government bonds'],
  ['2026.10', '11487', ...empty, '11835'], ['2026.11', '15998', ...empty, '12977'], ['2026.12', '', ...empty, ''])
const months = Array.from({ length: 12 }, (_, i) => '2026.' + String(i + 1).padStart(2, '0'))
const row = (name: string, previous: string, current: string) => [name, ...Array(9).fill(''), previous, current, '']
const creditTable = table(['金融机构人民币信贷收支表'], ['RMB'], ['单位：亿元'], ['Unit'], [''],
  ['项目 Item', ...months], row('一、各项贷款 Total Loans', '2833303.57', '2835502.27'),
  ['1.住户贷款'], row('（2）中长期贷款', '628249.13', '627091.85'),
  ['2.企（事）业单位贷款'], row('（2）中长期贷款', '1247640.13', '1252242.74'), ['3.非银行业金融机构贷款'])

it('只读报告期当月末 M1、M2、社融存量及同比，核对标题、时刻和可比口径', () => {
  const parse = (body: string) => parsePbcReport(period, money.url, body, money.knownAt)
  expect(parse(report)).toEqual([money, stock])
  for (const bad of [
    report.replace('11月', '10月'), report.replace('2026-12-14 ', '2026-12-15 '),
    report.replace('11月末社会', '10月末社会'), report.replace('万亿元，同比增长7%', '亿元，同比增长7%'),
    report.replace('2025年1月份数据起', ''), report.replace('(M1)', '(M0)'),
    report.replace('增长4.2%', '增长--'),
  ]) expect(() => parse(bad)).toThrow('check_manually')
  expect(() => parsePbcReport(period, money.url, report, '2026-12-14T09:00:00.999Z')).toThrow()
})

it('单月新增必须由当月原稿直接列示，不能拿累计数、余额或社融贷款分项代填', async () => {
  const current = await fetchPbcLoans(period, async () => reply(report))
  expect(current).toEqual([])
  const parse = (body: string) => parsePbcReport(loans.period, loans.url, body, loans.knownAt, true)
  expect(parse(january)).toEqual([loans])
  expect(parse(january.replace('增加3469', '减少3469'))[0].observations[1].value).toBe(-3469)
  expect(parse(january.replace('1月份人民币贷款', '11月份人民币贷款'))).toEqual([])
  expect(() => parse(january.replace('中长期贷款', '短期贷款'))).toThrow()
  expect(() => parse(january.replace('3.18万亿元', '3.18万元'))).toThrow()
})

it('社融月表按月份和中英文列名定位，允许负数和零，未来空白行保留缺口', () => {
  const parse = (body: string, p = period) => parsePbcTable('CN-AFRE-FLOW', p, flow.url, body, flow.knownAt)
  expect(parse(flowTable)).toEqual([flow])
  expect(parse(flowTable.replace('15998', '0').replace('12977', '-70'))[0].observations.map(o => o.value)).toEqual([0, -70])
  expect(parse(flowTable.replaceAll('2026.11', '2026.09').replaceAll('2026.12', '2026.11'))).toEqual([])
  for (const bad of ['单位：亿元人民币', '政府债券', '2026.11', 'AFRE(flow)', '12977']) {
    expect(() => parse(flowTable.replace(bad, ''))).toThrow('check_manually')
  }
})

it('人民币贷款余额只读当月列，严格在各部门下定位中长期，拒绝混币种及错列', () => {
  const parse = (body: string) => parsePbcTable('CN-LOAN-STOCK', period, balance.url, body, balance.knownAt)
  expect(parse(creditTable)).toEqual([balance])
  for (const bad of ['金融机构人民币', '2026.11', '2.企（事）业单位', '628249.13</td><td>627091.85', '中长期贷款']) {
    expect(() => parse(creditTable.replace(bad, ''))).toThrow('check_manually')
  }
})

it('只跟随官方年目录和指定人民币表，历史公告和月表保留独立的可知时刻', async () => {
  const root = '/diaochatongjisi/116219/116319/2026ntjsj/'
  const link = (path: string, text: string) => '<a href="' + path + '">' + text + '</a>'
  const index = link(root + 'index.html', '2026年统计数据') + link(root + 'afre/index.html', '社会融资规模') +
    link(root + 'credit/index.html', '金融机构信贷收支统计')
  const files = new Map([
    [new URL(money.url).pathname, report], ['/diaochatongjisi/116219/116319/index.html', index],
    [root + 'afre/index.html', table(['社会融资规模增量统计表', link(new URL(flow.url).pathname, 'htm')])],
    [root + 'credit/index.html', table(['金融机构本外币信贷收支表', link('/wrong', 'htm')],
      ['金融机构人民币信贷收支表', link(new URL(balance.url).pathname, 'htm')])],
    [new URL(flow.url).pathname, flowTable], [new URL(balance.url).pathname, creditTable],
  ])
  const actual = await fetchPbc(period, async (url, options) => {
    expect(options?.redirect).toBe('error')
    const path = new URL(String(url)).pathname
    expect(files.has(path)).toBe(true)
    return reply(files.get(path)!)
  })
  expect(actual).toEqual([money, stock, flow, balance].map((row, i) => ({
    ...row, firstSeenAt: actual[i].firstSeenAt, knownAt: actual[i].knownAt,
  })))
})

it('非归档月按新闻标题定位，拒绝外站、重复候选和未来月份，限流立即停止', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime('2027-12-28T00:00:00Z')
  onTestFinished(() => { vi.useRealTimers() })
  const article = '/goutongjiaoliu/113456/113469/2027111415432414320/index.html'
  const link = '<a href="' + article + '">2027年10月金融统计数据报告</a>'
  for (const body of [link.replace(article, 'https://example.org/'), link + link.replace('14320', '14321')]) {
    await expect(fetchPbcLoans('2027-10', async () => reply(body))).rejects.toThrow('check_manually')
  }
  const calls: string[] = []
  await expect(fetchPbcLoans('2027-10', async url => {
    calls.push(String(url))
    return calls.length === 1 ? reply(link + link) : new Response('ignored', { status: 429 })
  })).rejects.toThrow('http_429')
  expect(calls).toEqual(['https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/index.html', 'https://www.pbc.gov.cn' + article])
  await expect(fetchPbc('2099-12', async () => reply(''))).rejects.toThrow('not_due')
  await expect(fetchPbc('2023-12', async () => reply(''))).rejects.toThrow('check_manually')
})

it('年末社融存量只能对应 12 月，年度稿与月末货币同比使用同一报告期', () => {
  const annual = page('2025年金融统计数据报告', '2026-01-15 14:59:40',
    '初步统计，2025年末社会融资规模存量为442.12万亿元，同比增长8.3%。',
    '12月末，广义货币(M2)余额340.29万亿元，同比增长8.5%。狭义货币(M1)余额115.51万亿元，同比增长3.8%。',
    '自统计2025年1月份数据起，M1包括个人活期存款、非银行支付机构客户备付金。')
  const url = 'https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/2026011509294440745/index.html'
  const rows = parsePbcReport('2025-12', url, annual, money.knownAt)
  expect(rows.flatMap(r => r.observations.map(o => o.value))).toEqual([3.8, 8.5, 442.12, 8.3])
  expect(() => parsePbcReport(period, money.url, report.replace('11月末社会', '末社会'), money.knownAt)).toThrow()
})

it('模拟新年度，新闻首页已滚出时只补第二页，按新年目录找到两张新表', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime('2027-12-28T00:00:00Z')
  onTestFinished(() => { vi.useRealTimers() })
  const news = '/goutongjiaoliu/113456/113469/'
  const stats = '/diaochatongjisi/116219/116319/'
  const article = news + '2027121415432414320/index.html'
  const attachment = '/diaochatongjisi/attachDir/2027/12/202712141802206835'
  const files = new Map([
    [news + 'index.html', '<a href="' + news + '2027122715432414321/index.html">其他</a>' +
      '<a tagname="' + news + '11040-2.html">下一页</a>'],
    [news + '11040-2.html', '<a href="' + article + '">2027年11月金融统计数据报告</a>'],
    [article, report.replaceAll('2026', '2027')],
    [stats + 'index.html', '<a href="#">2027年统计数据</a><a href="' + stats +
      '2027/data/index.html">社会融资规模</a><a href="' + stats + '2027/bank/index.html">金融机构信贷收支统计</a>'],
    [stats + '2027/data/index.html', table(['社会融资规模增量统计表', '<a href="' + attachment + '1.htm">htm</a>'])],
    [stats + '2027/bank/index.html', table(['金融机构人民币信贷收支表', '<a href="' + attachment + '2.htm">htm</a>'])],
    [attachment + '1.htm', flowTable.replaceAll('2026.', '2027.')],
    [attachment + '2.htm', creditTable.replaceAll('2026.', '2027.')],
  ])
  const request = vi.fn<typeof fetch>(async url => reply(files.get(new URL(String(url)).pathname)!))
  const rows = await fetchPbc('2027-11', request)
  expect(rows.map(r => r.family)).toEqual(['CN-MONEY', 'CN-AFRE', 'CN-AFRE-FLOW', 'CN-LOAN-STOCK'])
  expect(rows.every(r => r.period === '2027-11' && r.url.includes('2027'))).toBe(true)
  expect(request).toHaveBeenCalledTimes(files.size)
})

it('每项新增定义有定期原稿或官方月表支持，余额和单月增量独立', () => {
  expect(pbcIndicators).toHaveLength(9)
  for (const i of pbcIndicators) {
    expect(i.unit).toBe(i.id === 'cn.afre.stock.yoy' ? '%' : '亿元')
    expect(pbcSample.some(r => r.family === i.family && r.observations.some(o => o.indicatorId === i.id))).toBe(true)
  }
})
