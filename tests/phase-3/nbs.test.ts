import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { vi } from 'vitest'
import { openWriter } from '../../server/db.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { verifyWindow } from '../../server/collection/releaseWindow.ts'
import { importPreview } from '../../server/collection/previews.ts'
import snapshot from '../../docs/phase-1/pmi-2026-12-observation.json' with { type: 'json' }
import { expect, it } from 'vitest'
import { fetchChinaActivity, fetchChinaCpi, fetchNbs, fetchPmi, nbsSample, parseNbs, type NbsFamily } from '../../server/collection/nbs.ts'
import { nbsIndicators } from '../../server/collection/nbsCatalog.ts'

const [pmi, cpi, ppi, activity, gdp, old] = nbsSample
const response = (html: string) => new Response(html, { headers: { 'Content-Type': 'text/html' } })
const table = (caption: string, ...rows: string[][]) => '<p>' + caption + '</p><table>' +
  rows.map(r => '<tr><td>' + r.join('</td><td>') + '</td></tr>').join('') + '</table>'
function page(title: string, stamp: string, body: string) {
  return '<title>' + title + ' - 国家统计局</title><meta name="ArticleTitle" content="' + title +
    '"><meta name="PubDate" content="' + stamp + '">' + stamp + '<div class="trs_editor_view">' + body + '</div>'
}
function read(r: typeof pmi, html: string) {
  return parseNbs(r.family as NbsFamily, r.period, r.url, html, r.knownAt)
}

it('统计局六份历史样本严格区分页面时间和采集时间，新增字典不重复既有指标', () => {
  const ids = nbsSample.flatMap(r => r.observations.map(o => o.indicatorId))
  expect(ids).toHaveLength(20)
  expect(new Set(ids)).toEqual(new Set(['cn.cpi.yoy', 'cn.ppi.yoy', 'cn.pmi.manufacturing',
    ...nbsIndicators.map(i => i.id)]))
  expect(nbsIndicators).toHaveLength(17)
  for (const r of nbsSample) {
    expect(r.releasedAt! < r.knownAt).toBe(true)
    expect(r).toMatchObject({ sourceId: 'nbs', timeBasis: 'page', firstSeenAt: r.knownAt, plannedAt: null })
  }
})

function pmiFixture() {
  return page('2026年11月中国采购经理指数运行情况', '2026/11/30 09:30',
    '11月份，制造业采购经理指数（PMI）为49.4%。' +
    table('表1 中国制造业PMI及构成指数（经季节调整）', ['单位：%'], ['', 'PMI', ''],
      ['生产', '新订单', '原材料库存', '从业人员', '供应商配送时间'],
      ['2026年10月', '49.3', '49.8', '49.4', '', '', ''], ['2026年11月', '49.4', '50.5', '49.4', '', '', '']) +
    table('表2 中国制造业PMI其他相关指标情况（经季节调整）', ['单位：%'],
      ['', '新出口订单', '进口', '采购量', '主要原材料购进价格', '出厂价格', '产成品库存', '在手订单', '生产经营活动预期'],
      ['2026年10月', '', '', '', '', '51.7', '', '', ''], ['2026年11月', '', '', '', '', '46.3', '', '', '']) +
    '11月份，非制造业商务活动指数为49.7%。' +
    table('表3 中国非制造业主要分类指数（经季节调整）', ['单位：%'],
      ['', '商务活动', '新订单', '投入品价格', '销售价格', '从业人员', '业务活动预期'],
      ['2026年10月', '49.7', '', '', '', '', ''], ['2026年11月', '49.7', '45.7', '', '', '', '']))
}

it('PMI 表 1 至 3 分开核对季调、列位、当期与上期，非制造业新订单不能混入', async () => {
  const html = pmiFixture()
  expect(await read(pmi, html)).toEqual([pmi])
  for (const bad of ['PMI）为49.4', '经季节调整', '2026年10月', '出厂价格', '49.7%', '46.3']) {
    await expect(read(pmi, html.replace(bad, ''))).rejects.toThrow('check_manually')
  }
})

const cpiBody = '2026年11月份，全国居民消费价格同比上涨0.6%。' +
  table('2026年11月份居民消费价格主要数据', ['', '环比涨跌幅（%）', '同比涨跌幅（%）', '1—11月同比涨跌幅（%）'],
    ['居民消费价格', '-0.2', '0.6', '0.9'], ['其中：不包括食品和能源', '-0.1', '0.8', '1.0'])
const cpiHtml = page('2026年11月份居民消费价格同比上涨0.6%', '2026/12/09 09:30', cpiBody)

it('居民价格须匹配当月全国同比和核心分类，标题、时间、手机与电脑副本不一致均停止', async () => {
  expect(await read(cpi, cpiHtml)).toEqual([cpi])
  for (const html of [
    cpiHtml.replace('09:30', '10:00'), cpiHtml.replace('上涨0.6', '上涨0.9'), cpiHtml.replace('同比涨跌幅', '环比涨跌幅'),
    cpiHtml.replace('>0.6<', '>0.9<'), cpiHtml.replace('不包括食品和能源', '食品'),
    cpiHtml + '<div class="trs_editor_view">' + cpiBody.replace('>0.8<', '>1.0<') + '</div>',
  ]) await expect(read(cpi, html)).rejects.toThrow('check_manually')
  await expect(parseNbs('CN-CPI', cpi.period, cpi.url, cpiHtml, '2026-12-09T01:29:59.999Z')).rejects.toThrow()
})

it('工业生产者价格只读出厂同比，保留负号，排除购进、环比和累计列', async () => {
  const html = page('2026年11月份工业生产者出厂价格同比上涨5.3% 环比下降0.3%', '2026/12/09 09:30',
    '2026年11月份，全国工业生产者出厂价格同比上涨5.3%。' +
    table('2026年11月工业生产者价格主要数据', ['', '环比涨跌幅（%）', '同比涨跌幅（%）', '1—11月同比涨跌幅（%）'],
      ['一、工业生产者出厂价格', '-0.3', '5.3', '2.9'], ['二、工业生产者购进价格', '0.4', '8.4', '4.4']))
  expect(await read(ppi, html)).toEqual([ppi])
  const down = html.replaceAll('上涨5.3', '下降5.3').replace('>5.3<', '>-5.3<')
  expect((await read(ppi, down))[0].observations[0].value).toBe(-5.3)
  await expect(read(ppi, html.replace('一、工业生产者出厂', '一、工业生产者购进'))).rejects.toThrow()
})

it('季度 GDP 对照当季同比与独立季调环比，拒绝把前三季度同比填作当季', async () => {
  const header = ['年份', '1季度', '2季度', '3季度', '4季度']
  const html = page('2026年三季度国内生产总值初步核算结果', '2026/10/20 09:30',
    table('表1 2026年三季度GDP初步核算数据', ['', '绝对额（亿元）', '比上年同期增长（%）'],
      ['三季度', '前三季度', '三季度', '前三季度'], ['GDP', '375367', '1071071', '4.5', '4.6']) +
    '增长速度按不变价计算' +
    table('表2 GDP同比增长速度', ['单位：%'], header, ['2026', '5.0', '4.3', '4.5', '']) +
    table('表3 GDP环比增长速度', ['单位：%'], header, ['2026', '1.3', '0.9', '1.2', '']) +
    '环比增长速度为经季节调整后与上一季度对比的增长速度')
  expect(await read(gdp, html)).toEqual([gdp])
  await expect(read(gdp, html.replace('4.5', '4.6'))).rejects.toThrow()
  await expect(read(gdp, html.replace('经季节调整', '未经季节调整'))).rejects.toThrow()
})

it('经济运行区分当月同比、当月失业率、累计投资和商品房绝对额，缺基建定义时只留缺口', async () => {
  const html = page('11月份经济运行总体平稳', '2026/12/15 10:00',
    '分领域看，基础设施投资同比下降6.0%，制造业投资下降3.7%，房地产开发投资下降22.1%。11月份，全国城镇调查失业率为5.1%。' +
    '基础设施投资包括电力、热力生产和供应业，燃气生产和供应业，水的生产和供应业。' +
    table('2026年1—11月份主要指标数据', ['指标', '11月', '1—11月'], ['绝对量', '同比增长（%）', '绝对量', '同比增长（%）'],
      ['一、规模以上工业增加值', '', '4.6', '', '5.2'], ['社会消费品零售总额（亿元）', '44096', '0.5', '460560', '1.0'],
      ['全国城镇调查失业率（%）', '5.1', '', '5.2', ''], ['固定资产投资（不含农户）（亿元）', '', '', '395107', '-8.9'],
      ['房地产开发投资（亿元）', '', '', '60761', '-22.1'], ['新建商品房销售面积（万平方米）', '', '', '66377', '-14.6'],
      ['新建商品房销售额（亿元）', '', '', '63479', '-14.7']))
  expect(await read(activity, html)).toEqual([activity])
  const unknown = (await read(activity, html.replace('包括电力', '不包括电力')))[0]
  expect(unknown.observations).toHaveLength(8)
  expect(unknown.observations.some(o => o.indicatorId.includes('infrastructure'))).toBe(false)
  await expect(read(activity, html.replace('万平方米', '平方米'))).rejects.toThrow()
  await expect(read(activity, html.replace('>5.1<', '>5.2<'))).rejects.toThrow()
  expect(await fetchChinaActivity('2026-02', async () => { throw Error('no requests') })).toEqual([])
})

it('旧基建仅收明确排除电热气水的定日公告，绝不回填为新序列', async () => {
  const html = page('2025年1—11月份全国固定资产投资基本情况', '2025/12/15 10:00',
    '1—11月份，全国固定资产投资（不含农户）。基础设施投资（不含电力、热力、燃气及水生产和供应业）同比下降1.1%。')
  expect(await read(old, html)).toEqual([old])
  expect(await read(old, html.replace('不含电力', '含电力'))).toEqual([])
})

it('非归档月份仅查一页目录并核对定日稿，重名冲突、外部链接和非正期均不可导入', async () => {
  const root = 'https://www.stats.gov.cn/sj/zxfb/'
  const link = '<a href="./202312/t20231209_1234567.html" title="2023年11月份居民消费价格同比上涨0.6%">数据</a>'
  const calls: string[] = []
  const rows = await fetchChinaCpi('2023-11', async (url, opts) => {
    expect(opts?.redirect).toBe('error')
    calls.push(String(url))
    return response(url === root ? link + link : cpiHtml.replaceAll('2026', '2023'))
  })
  expect(calls).toEqual([root, root + '202312/t20231209_1234567.html'])
  expect(rows[0]).toMatchObject({ period: '2023-11', url: calls[1] })
  for (const bad of [link + link.replace('1234567', '9999999'), link.replace('./', 'https://example.org/')]) {
    await expect(fetchChinaCpi('2023-11', async () => response(bad))).rejects.toThrow('check_manually')
  }
  expect(await fetchChinaCpi('2023-11', async () => response(''))).toEqual([])
  await expect(fetchNbs('CN-CPI', '2026-11', async () => response(cpiHtml), cpi.url + '?x')).rejects.toThrow()
})

it('过期档案只重取官方原稿，不以本地数值填补 404，不重试限流和禁止访问', async () => {
  for (const status of [403, 429, 404]) {
    let count = 0
    const result = fetchPmi(pmi.period, async url => {
      expect(url).toBe(pmi.url)
      count++
      return new Response('sensitive', { status })
    })
    if (status === 404) expect(await result).toEqual([])
    else await expect(result).rejects.toThrow('http_' + status)
    expect(count).toBe(1)
  }
  await expect(fetchChinaCpi(cpi.period, async () => { throw Error('sensitive') })).rejects.toThrow('read_failed')
})

it('12 月 PMI 窗口共用同一份模拟原稿，三项比较、发现时差和入库一致，重跑不再联网', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'window-pmi-'))
  const db = openWriter(join(dir, 'test.sqlite'))
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime('2026-12-31T01:40:00Z')
  try {
    initializeCatalog(db)
    importPreview(db, snapshot)
    const article = pmiFixture().replaceAll('11月', '12月').replaceAll('10月', '11月')
      .replaceAll('2026/11/30', '2026/12/31')
    const directory = '<a href="./202612/t20261231_1234567.html">2026年12月中国采购经理指数运行情况</a>'
    const request = vi.fn<typeof fetch>(async url => response(String(url).endsWith('/zxfb/') ? directory : article))
    const run = () => verifyWindow(db, 'CN-PMI', '2026-12', request)
    const result = await run()
    expect(result).toMatchObject({ status: 'ok', verification: { state: 'original', discoveryLagMs: 600000,
      indicators: [{ consensus: 'no_verified_consensus', surprise: null }] },
      pmi: { actual: 49.4, inDisagreementRange: true, differences: {
        wind: { points: -0.05 }, calendar: { points: -0.1 }, macro: { points: 0.1 },
      } } })
    expect(result.comparisons).toHaveLength(3)
    expect((await run()).status).toBe('already_attempted')
    expect(request).toHaveBeenCalledTimes(2)
    expect(db.prepare('SELECT count(*) n FROM observations').get()?.n).toBe(5)
  } finally {
    vi.useRealTimers()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('cts4 到期采集后只读保存 5 项 PMI 与三个预期差，查看和重复触发不请求来源', async () => {
  const { runRelease, showRelease } = await import('../../scripts/phase-3/release-checks.ts')
  const dir = mkdtempSync(join(tmpdir(), 'scheduled-pmi-'))
  const db = openWriter(join(dir,'resident.sqlite'))
  vi.useFakeTimers({toFake:['Date']}).setSystemTime('2026-12-31T01:40:00Z')
  try {
    initializeCatalog(db)
    importPreview(db, snapshot)
    const article = pmiFixture().replaceAll('11月','12月').replaceAll('10月','11月')
      .replaceAll('2026/11/30','2026/12/31')
    const directory = '<a href="./202612/t20261231_1234567.html">2026年12月中国采购经理指数运行情况</a>'
    const request = vi.fn<typeof fetch>(async url => response(String(url).endsWith('/zxfb/') ? directory : article))
    await runRelease(dir, 'CN-PMI', request)
    const checked = showRelease(dir,'CN-PMI')
    expect(checked).toMatchObject({status:'ok', family:'CN-PMI', verification:{state:'original'},
      pmi:{ primary:{value:49.45,institutions:4}, inDisagreementRange:true,
        differences:{wind:{points:-0.05},calendar:{points:-0.1},macro:{points:0.1}} } })
    expect(checked.actual).toHaveLength(5)
    expect(await runRelease(dir,'CN-PMI',request)).toEqual(checked)
    expect(request).toHaveBeenCalledTimes(2)
    expect(db.prepare("SELECT count(*) n FROM jobs WHERE kind='verify'").get()?.n).toBe(1)
  } finally {
    db.close()
    vi.useRealTimers()
    rmSync(dir,{recursive:true,force:true})
  }
})
