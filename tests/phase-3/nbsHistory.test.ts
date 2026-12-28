import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchChinaGdp, fetchNbs, parseNbs, pmiPlannedAt, type NbsFamily } from '../../server/collection/nbs.ts'
import { articleDay } from '../../server/collection/nbsParse.ts'
import { isOriginal } from '../../server/data/store.ts'

const capturedAt = '2026-12-28T09:00:00.000Z'
const directory = 'https://www.stats.gov.cn/sj/zxfb/'
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(new Date(capturedAt)) })
afterEach(() => { vi.useRealTimers() })

it('2026 年已定位的原稿按统计期直达，2 月 PMI 和 3 月 PMI 有不同的发布日期', async () => {
  const responses = new Set<string>()
  async function check(family: NbsFamily, period: string) {
    const request = vi.fn(async (_url: string | URL | Request, _opts?: RequestInit) =>
      new Response('', { status: 404 }))
    expect(await fetchNbs(family, period, request)).toEqual([])
    expect(request).toHaveBeenCalledOnce()
    const [url, options] = request.mock.calls[0]
    expect(options?.redirect).toBe('error')
    const link = String(url)
    const day = articleDay(link)
    if (family === 'CN-PMI') expect(pmiPlannedAt(period)?.startsWith(day)).toBe(true)
    expect(responses.has(link)).toBe(false)
    responses.add(link)
  }
  for (const family of ['CN-PMI', 'CN-CPI', 'CN-PPI', 'CN-ACTIVITY'] as const) {
    for (let m = family === 'CN-ACTIVITY' ? 3 : 1; m <= 11; m++) {
      await check(family, '2026-' + String(m).padStart(2,'0'))
    }
  }
  for (let q = 1; q <= 3; q++) await check('CN-GDP', '2026-Q' + q)
  expect(responses.size).toBe(45)
  expect(responses.has(directory + '202603/t20260304_1962699.html')).toBe(true)
  expect(responses.has(directory + '202603/t20260331_1962889.html')).toBe(true)
})

it('1、2 月经济运行合并期及尚未发布的月份不触发目录或原稿读取', async () => {
  const request = vi.fn(async () => new Response(''))
  for (const period of ['2026-01','2026-02']) expect(await fetchNbs('CN-ACTIVITY', period, request)).toEqual([])
  for (const family of ['CN-PMI','CN-CPI','CN-PPI','CN-ACTIVITY'] as const) {
    await expect(fetchNbs(family, '2026-12', request)).rejects.toThrow('not_due')
  }
  await expect(fetchNbs('CN-GDP', '2026-Q4', request)).rejects.toThrow('not_due')
  expect(request).not.toHaveBeenCalled()
})

const table = (caption: string, ...rows: string[][]) => '<p>' + caption + '</p><table>' +
  rows.map(r => '<tr><td>' + r.join('</td><td>') + '</td></tr>').join('') + '</table>'
function page(title: string, stamp: string, content: string) {
  return '<title>' + title + ' - 国家统计局</title><meta name="ArticleTitle" content="' + title +
    '"><meta name="PubDate" content="' + stamp + '">' + stamp + '<div class="trs_editor_view">' + content + '</div>'
}

it('经济运行稿件的累计标题可定位单月及累计两列，禁止用其他月份或合并列替换', async () => {
  const article = page('1—4月份国民经济保持稳中有进发展态势', '2026/05/18 10:00',
    '分领域看，基础设施投资同比增长0.3%，制造业投资增长1.0%，房地产开发投资下降7.2%。4月份，全国城镇调查失业率为4.2%。' +
    '基础设施投资包括电力、热力生产和供应业，燃气生产和供应业，水的生产和供应业。' +
    table('2026年1—4月份主要指标数据', ['指标','4月','1—4月'], ['绝对量','同比增长（%）','绝对量','同比增长（%）'],
      ['一、规模以上工业增加值','','1.1','','3.2'], ['社会消费品零售总额（亿元）','122','0.5','345','1.0'],
      ['全国城镇调查失业率（%）','4.2','','5.3',''], ['固定资产投资（不含农户）（亿元）','','','3210','-4.4'],
      ['房地产开发投资（亿元）','','','1000','-7.2'], ['新建商品房销售面积（万平方米）','','','80','-1.6'],
      ['新建商品房销售额（亿元）','','','100','-8.3']))
  const read = (html: string) => parseNbs('CN-ACTIVITY','2026-04',directory + '202605/t20260518_1963732.html',html)
  const [row] = await read(article)
  expect(row).toMatchObject({ firstSeenAt:capturedAt, knownAt:capturedAt, releasedAt:'2026-05-18T02:00:00.000Z' })
  expect(row.observations).toHaveLength(9)
  expect(row.observations.find(o => o.indicatorId === 'cn.industrial_output')?.value).toBe(1.1)
  expect(row.observations.find(o => o.indicatorId === 'cn.housing.sales')?.value).toBe(100)
  for (const bad of [article.replaceAll('1—4月份国民','1—7月份国民'), article.replace('>4月<','>1—4月<')]) {
    await expect(read(bad)).rejects.toThrow('check_manually')
  }
})

it('二季度和上半年 GDP 共用原稿时取当季同比及季调环比，交叉核对表 1 与表 2', async () => {
  const title = '2026年二季度和上半年国内生产总值初步核算结果'
  const header = ['年份','1季度','2季度','3季度','4季度']
  const article = page(title, '2026/07/16 09:30',
    table('表1 2026年二季度和上半年GDP初步核算数据', ['', '绝对额（亿元）', '比上年同期增长（%）'],
      ['二季度','上半年','二季度','上半年'],['GDP','145','276','2.7','4.1']) + '增长速度按不变价计算' +
    table('表2 GDP同比增长速度', ['单位：%'], header, ['2026','5.5','2.7','','']) +
    table('表3 GDP环比增长速度', ['单位：%'], header, ['2026','1.2','0.5','','']) +
    '环比增长速度为经季节调整后与上一季度对比的增长速度')
  const read = (html: string) => fetchNbs('CN-GDP','2026-Q2',async url => {
    expect(url).toBe(directory + '202607/t20260716_1964142.html')
    return new Response(html, {headers:{'Content-Type':'text/html'}})
  })
  const [row] = await read(article)
  expect(row).toMatchObject({vintage:'initial',period:'2026-Q2',observations:[
    {indicatorId:'cn.gdp.yoy',value:2.7,previous:5.5}, {indicatorId:'cn.gdp.qoq',value:0.5,previous:1.2},
  ]})
  for (const bad of [article.replace('2.7','4.1'), article.replace('和上半年GDP','GDP'),
    article.replace('>二季度<','>上半年<')]) await expect(read(bad)).rejects.toThrow('check_manually')
})

function decemberPmi() {
  function monthly(cells: string[]) {
    return Array.from({length:13}, (_,i) => [
      i ? '2024年' + i + '月' : '2023年12月',
      ...cells.map(v => String((Number(v) + i / 10).toFixed(1))),
    ])
  }
  return page('2024年12月中国采购经理指数运行情况','2024/12/31 09:30',
    '<div class="ue_table">12月份，制造业采购经理指数（PMI）为51.2%。' +
    table('表1 中国制造业PMI及构成指数（经季节调整）',['单位：%'],['','PMI',''],
      ['生产','新订单','原材料库存','从业人员','供应商配送时间'],
      ...monthly(['50','48','49','45','46','47'])) +
    table('表2 中国制造业PMI其他相关指标情况（经季节调整）',['单位：%'],
      ['','新出口订单','进口','采购量','主要原材料购进价格','出厂价格','产成品库存','在手订单','生产经营活动预期'],
      ...monthly(['44','45','46','47','52','54','55','56'])) +
    '12月份，非制造业商务活动指数为54.2%。' +
    table('表3 中国非制造业主要分类指数（经季节调整）',['单位：%'],
      ['','商务活动','新订单','投入品价格','销售价格','从业人员','业务活动预期'],
      ...monthly(['53','38','39','40','41','42'])) + '</div>')
}
const html = (body: string) => new Response(body, {headers:{'Content-Type':'text/html'}})

it('年末 PMI 表中的前期值单列历史版本，核对全表月份、季调、表头与制造业分项', async () => {
  const document = decemberPmi()
  const read = (body: string, period = '2024-01') => fetchNbs('CN-PMI',period,async url => {
    expect(url).toBe(directory + '202412/t20241231_1958118.html')
    return html(body)
  })
  const [r] = await read(document)
  expect(r).toMatchObject({period:'2024-01',vintage:'historical.2024-12',
    firstSeenAt:capturedAt,knownAt:capturedAt,releasedAt:'2024-12-31T01:30:00.000Z',plannedAt:null,
    observations:[
      {indicatorId:'cn.pmi.manufacturing',period:'2024-01',value:50.1,previous:50},
      {indicatorId:'cn.pmi.output',value:48.1,previous:48},
      {indicatorId:'cn.pmi.orders',value:49.1,previous:49},
      {indicatorId:'cn.pmi.output_prices',value:52.1,previous:52},
      {indicatorId:'cn.pmi.nonmanufacturing',value:53.1,previous:53},
    ]})
  expect(isOriginal(r.vintage)).toBe(false)
  expect((await read(document,'2024-12'))[0]).toMatchObject({vintage:'release',observations:[...r.observations.map(
    o=>({indicatorId:o.indicatorId,period:'2024-12'}))]})
  const secondCopy = document.slice(document.indexOf('<div class="trs_editor_view">'))
  for (const bad of [document.replace('2024年4月','2024年6月'),document.replace('PMI）为51.2','PMI）为53.2'),
    document.replace('经季节调整','未季调'),document.replace('出厂价格','价格'),
    document + secondCopy.replace('>50.1<','>59.9<')]) {
    await expect(read(bad)).rejects.toThrow('check_manually')
  }
})

function gdpDocument(q4: boolean, historicalQoq = '0.6') {
  const suffix = q4 ? '2025年四季度和全年' : '2026年三季度'
  const q = q4 ? '四季度' : '三季度'
  const cumulative = q4 ? '全年' : '前三季度'
  const header = ['年份','1季度','2季度','3季度','4季度']
  return page(suffix + '国内生产总值初步核算结果',q4 ? '2026/01/20 09:30':'2026/10/20 09:30',
    table('表1 ' + suffix + 'GDP初步核算数据', ['', '绝对额（亿元）', '比上年同期增长（%）'],
      [q,cumulative,q,cumulative],['GDP','145','276',q4?'3.1':'2.7','4.1']) + '增长速度按不变价计算' +
    table('表2 GDP同比增长速度', ['单位：%'], header, ['2025','5.1','3.7','3.0','3.1'],
      ...(q4?[]:[['2026','2.8','2.9','2.7','']])) +
    table('表3 GDP环比增长速度', ['单位：%'], header, ['2025','1.2','0.5','1.0',q4?'0.9':historicalQoq],
      ...(q4?[]:[['2026','1.1','0.8','0.7','']])) +
    '环比增长速度为经季节调整后与上一季度对比的增长速度')
}

it('GDP 后续历史表只标变动的分项为修订，未变化历史保留摘表标记', async () => {
  const first = directory + '202601/t20260120_1962349.html'
  const later = directory + '202610/t20261020_1965658.html'
  const request = vi.fn(async (url: string | URL | Request) => html(gdpDocument(url === first)))
  const [initial,changed] = await fetchChinaGdp('2025-Q4',request)
  expect(request.mock.calls.map(c=>c[0])).toEqual([first,later])
  expect(initial).toMatchObject({vintage:'initial',period:'2025-Q4'})
  expect(changed).toMatchObject({vintage:'revised.2026-Q3',period:'2025-Q4',observations:[
    {indicatorId:'cn.gdp.yoy',value:3.1,before:null}, {indicatorId:'cn.gdp.qoq',value:0.6,before:0.9},
  ]})
  expect(isOriginal(changed.vintage)).toBe(false)
  const same = await fetchChinaGdp('2025-Q4',async url => html(gdpDocument(url === first,'0.9')))
  expect(same[1].vintage).toBe('historical.2026-Q3')
  const history = await fetchChinaGdp('2025-Q2',async url => String(url).includes('20250716')
    ? new Response('',{status:404}) : html(gdpDocument(false)))
  expect(history).toMatchObject([{period:'2025-Q2',vintage:'historical.2026-Q3',observations:[
    {value:3.7,previous:5.1},{value:0.5,previous:1.2},
  ]}])
  await expect(fetchChinaGdp('2025-Q2',async () =>
    html(gdpDocument(false).replace('>2025<','>2024<')))).rejects.toThrow('check_manually')
})

it('GDP 首批受限立即停止，缺同期原稿时仅保留后续历史版本',async()=>{
  for(const status of [403,429]) {
    const request = vi.fn(async () => new Response('',{status}))
    await expect(fetchChinaGdp('2025-Q4',request)).rejects.toThrow('http_'+status)
    expect(request).toHaveBeenCalledOnce()
  }
  const later = await fetchChinaGdp('2025-Q4',async url => String(url).includes('20260120')
    ? new Response('',{status:404}) : html(gdpDocument(false)))
  expect(later).toHaveLength(1)
  expect(later[0].vintage).toBe('historical.2026-Q3')
})

it('固定资产投资标题中的总增速不进入窄口径基建。年报和半年报只读取明确排除电热气水的累计项',async()=>{
  const narrow = '基础设施投资（不含电力、热力、燃气及水生产和供应业）'
  const cases = [
    ['2024-12','2024年全国固定资产投资增长3.2%','2025/01/17 10:00','2024年','比上年增长1.3%'],
    ['2025-06','2025年上半年全国固定资产投资增长2.8%','2025/07/15 10:00','上半年','同比增长1.3%'],
    ['2025-02','2025年1—2月份全国固定资产投资增长4.1%','2025/03/17 10:00','1—2月份','同比增长1.3%'],
  ]
  for (const [period,title,stamp,prefix,rate] of cases) {
    const body=page(title,stamp,prefix+'，全国固定资产投资（不含农户）。'+narrow+rate+'。')
    const read=(doc:string)=>fetchNbs('CN-INFRA',period,async()=>html(doc))
    expect(await read(body)).toMatchObject([{period,observations:[
      {indicatorId:'cn.investment.infrastructure',value:1.3,period},
    ]}])
    expect(await read(body.replace('不含电力','包含电力'))).toEqual([])
    await expect(read(body.replace(prefix+'，全国','1—7月份，全国'))).rejects.toThrow()
    await expect(read(body.replace(narrow,narrow+rate+'。'+narrow))).rejects.toThrow()
  }
})

it('已核 2024 年 5 月投资稿允许无元数据，唯一正文时间仍必须与地址匹配',async()=>{
  const body='<title>2024年1—5月份全国固定资产投资增长4.0% - 国家统计局</title>2024/06/17 10:00'+
    '<div class="trs_editor_view">2024年1—5月份，全国固定资产投资（不含农户）。基础设施投资（不含电力、热力、燃气及水生产和供应业）同比增长2.5%。</div>'
  const read=(source:string)=>fetchNbs('CN-INFRA','2024-05',async()=>html(source))
  expect((await read(body))[0].observations[0].value).toBe(2.5)
  await expect(read(body.replace('/17','/16'))).rejects.toThrow()
  await expect(read(body+'2024/06/17 10:00')).rejects.toThrow()
})

it('跨迁移期目录日和正文日须一致，固定稿件以外的旧模板和冲突副本均不能放行', async()=>{
  const url = directory+'202403/t20240321_1948077.html'
  const raw = '<title>2024年2月份居民消费价格同比上涨0.3% - 国家统计局</title>2024/03/09 09:30'+
    '<div class="trs_editor_view">2024年2月份，全国居民消费价格同比上涨0.3%。'+
    table('2024年2月份居民消费价格主要数据',['','环比涨跌幅（%）','同比涨跌幅（%）'],
      ['居民消费价格','1.3','0.3'],['其中：不包括食品和能源','1.2','0.6'])+'</div>'
  const [r] = await fetchNbs('CN-CPI','2024-02',async u=>{
    expect(u).toBe(url)
    return html(raw)
  })
  expect(r.releasedAt).toBe('2024-03-09T01:30:00.000Z')
  expect(r.observations.map(o=>o.value)).toEqual([0.3,0.6])
  for (const bad of [raw.replace('/09','/21'),raw+'2024/03/09 09:30',
    raw.replace('>0.3<','>1.3<'),raw.replace('同比涨跌幅','环比涨跌幅')]) {
    await expect(parseNbs('CN-CPI','2024-02',url,bad)).rejects.toThrow('check_manually')
  }
  await expect(parseNbs('CN-CPI','2024-02',url.replace('1948077','1945000'),raw)).rejects.toThrow()
})

it('标题或开篇为环比时按统计月核对后文同比，出厂与购进均同比下降时须双行一致', async()=>{
  const values=(period:string)=>table(period+'工业生产者价格主要数据',
    ['','环比涨跌幅（%）','同比涨跌幅（%）'], ['一、工业生产者出厂价格','-0.2','-2.3'],
    ['二、工业生产者购进价格','-0.5','-2.3'])
  const moM=page('2025年7月份工业生产者出厂价格环比降幅收窄','2025/08/09 09:30',
    '2025年7月份，全国工业生产者出厂价格环比下降0.2%。工业生产者出厂价格同比下降2.3%。'+values('2025年7月'))
  const both=page('2025年1月份工业生产者出厂价格同比下降2.3%','2025/02/09 09:30',
    '2025年1月份，全国工业生产者出厂价格和购进价格同比均下降2.3%。'+values('2025年1月'))
  const read=(p:string,body:string)=>fetchNbs('CN-PPI','2025-'+p,async()=>html(body))
  expect((await read('07',moM))[0].observations[0].value).toBe(-2.3)
  expect((await read('01',both))[0].observations[0].value).toBe(-2.3)
  await expect(read('07',moM.replace('出厂价格同比','购进价格同比'))).rejects.toThrow()
  await expect(read('01',both.replace('-0.5</td><td>-2.3','-0.5</td><td>-2.4'))).rejects.toThrow()
})

it('合并季度标题与短横线列头的经济运行表仍取当月，不能把旧投资稿补作宽口径基建',async()=>{
  const content=page('一季度国民经济开局良好','2025/04/16 10:00',
    '分领域看，基础设施投资同比增长4.0%，制造业投资增长3.0%，房地产开发投资下降7.2%。3月份，全国城镇调查失业率为4.2%。'+
    table('2025年3月份及一季度主要统计数据',['指标','3月','1-3月'],['绝对量','同比增长（%）','绝对量','同比增长（%）'],
      ['规模以上工业增加值','','1.1','','3.2'], ['社会消费品零售总额（亿元）','122','0.5','345','1.0'],
      ['全国城镇调查失业率（%）','4.2','','5.3',''], ['固定资产投资（不含农户）（亿元）','','','3210','-4.4'],
      ['房地产开发投资（亿元）','','','1000','-7.2'], ['新建商品房销售面积（万平方米）','','','80','-1.6'],
      ['新建商品房销售额（亿元）','','','100','-8.3']))
  const read=(body:string)=>fetchNbs('CN-ACTIVITY','2025-03',async()=>html(body))
  const [r]=await read(content)
  expect(r.observations.map(o=>o.value)).toEqual([1.1,0.5,4.2,-4.4,3,-7.2,80,100])
  expect(r.observations.some(o=>o.indicatorId.includes('infrastructure'))).toBe(false)
  await expect(read(content.replace('及一季度','及上半年'))).rejects.toThrow()
  await expect(read(content.replace('1-3月','1-4月'))).rejects.toThrow()
  const incomplete=content.replaceAll('2025','2024').replace(/<meta[^>]+>/g,'')
  await expect(fetchNbs('CN-ACTIVITY','2024-03',async()=>html(incomplete))).rejects.toThrow('check_manually')
})

it('两篇早期基建简写仅接受整段累计同比中的剔除口径，环比或缺限定不取值',async()=>{
  const content='<title>2024年1—2月份全国固定资产投资增长4.2% - 国家统计局</title>2024/03/18 10:00'+
    '<div class="trs_editor_view">2024年1—2月份，全国固定资产投资（不含农户）100亿元，同比增长4.2%（按可比口径计算），'+
    '增速比上年加快1.0个百分点。其中，制造业投资增长2.4%，增速加快1.1个百分点；'+
    '基础设施投资（不含电力、热力、燃气及水生产和供应业）增长3.2%，增速加快0.1个百分点。从环比看，另列。</div>'
  const read=(body:string)=>fetchNbs('CN-INFRA','2024-02',async()=>html(body))
  expect((await read(content))[0].observations[0].value).toBe(3.2)
  expect(await read(content.replace('同比增长','环比增长'))).toEqual([])
  expect(await read(content.replace('不含电力','包含电力'))).toEqual([])
  await expect(read(content.replace('03/18','03/22'))).rejects.toThrow()
})

it('更早的 GDP 初稿先于后续表读取，变化只在两份资料均已看到时标为修订',async()=>{
  const header = ['年份','1季度','2季度','3季度','4季度']
  const first=page('2025年二季度和上半年国内生产总值初步核算结果','2025/07/16 09:30',
    table('表1 2025年二季度和上半年GDP初步核算数据', ['', '绝对额（亿元）', '比上年同期增长（%）'],
      ['二季度','上半年','二季度','上半年'],['GDP','145','276','3.7','4.1']) + '增长速度按不变价计算' +
    table('表2 GDP同比增长速度', ['单位：%'], header, ['2025','5.1','3.7','','']) +
    table('表3 GDP环比增长速度', ['单位：%'], header, ['2025','1.2','0.6','','']) +
    '环比增长速度为经季节调整后与上一季度对比的增长速度')
  const later='2026-12-28T09:15:00.000Z'
  const rows=await fetchChinaGdp('2025-Q2',async url=>{
    if(url===directory+'202507/t20250716_1960426.html')return html(first)
    expect(url).toBe(directory+'202610/t20261020_1965658.html')
    vi.setSystemTime(new Date(later))
    return html(gdpDocument(false))
  })
  expect(rows).toMatchObject([{vintage:'initial',knownAt:capturedAt},{vintage:'revised.2026-Q3',knownAt:later,
    observations:[{value:3.7,before:null},{value:0.5,before:0.6}]}])
})
