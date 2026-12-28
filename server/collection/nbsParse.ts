import { isDeepStrictEqual } from 'node:util'
import { fetchPmiRelease } from '../../scripts/phase-1/nbs-pmi.mjs'
import type { Release } from '../data/types.ts'
import { htmlDocument } from './documents.ts'
import { archivedDay, archivedNbs } from './nbsArchive.ts'

export const locators = {
  'CN-PMI': '制造业和非制造业正文、季调表 1 至表 3',
  'CN-CPI': '首段及居民消费价格主要数据表，同比涨跌幅列',
  'CN-PPI': '首段及工业生产者价格主要数据表，出厂价格同比列',
  'CN-GDP': '初步核算表 1 当季增速、表 2 同比及表 3 季调环比',
  'CN-ACTIVITY': '主要指标附表及投资、就业正文，基建口径见附注',
  'CN-INFRA': '固定资产投资正文，基础设施投资（不含电力、热力、燃气及水生产和供应业）',
}

export type NbsFamily = keyof typeof locators
export type Values = Record<string, number | [number, number]>
type Table = { caption: string, rows: string[][] }
type Article = { text: string, tables: Table[] }
const compact = (s: string) => s.replace(/\s+/g, '').replace(/[–－−]/g, '-')
const quarters = ['一', '二', '三', '四']

export function check(ok: unknown): asserts ok {
  if (!ok) throw Error('check_manually')
}

export function target(family: NbsFamily, period: string) {
  check(Object.hasOwn(locators, family))
  const gdp = family === 'CN-GDP'
  check((gdp ? /^20\d\d-Q[1-4]$/ : /^20\d\d-(0[1-9]|1[012])$/).test(period))
  const year = Number(period.slice(0, 4))
  const quarter = gdp ? Number(period[6]) : 0
  const month = gdp ? quarter * 3 : Number(period.slice(5))
  const next = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7)
  const label = year + '年' + month + '月'
  const quarterLabel = quarters[quarter - 1] + '季度'
  const gdpLabels = quarter === 2 ? [quarterLabel, quarterLabel + '和上半年']
    : [quarterLabel + (quarter === 4 ? '和全年' : '')]
  const activityLabel = ({ 3: '一季度', 6: '上半年', 9: '前三季度', 12: year + '年' } as Record<number, string>)[month]
    ?? month + '月份'
  const matches = (name: string) => {
    const title = compact(name).replace(/-国家统计局$/, '')
    switch (family) {
      case 'CN-PMI': return title === label + '中国采购经理指数运行情况'
      case 'CN-CPI': return title.startsWith(label + '份居民消费价格同比') ||
        (year === 2024 && title.startsWith(label + '份居民消费价格') && /价格(?:环比)?上涨\d+\.\d%$/.test(title))
      case 'CN-PPI': return title.startsWith(label + '份工业生产者出厂价格同比') ||
        (year < 2026 && title.startsWith(label + '份工业生产者出厂价格') && /价格(?:环比|降幅)/.test(title))
      case 'CN-GDP': return gdpLabels.some(q => title === year + '年' + q + '国内生产总值初步核算结果')
      case 'CN-ACTIVITY': return (title.startsWith(activityLabel) ||
        (month >= 3 && month % 3 !== 0 && title.startsWith('1—' + month + '月份'))) &&
        /经济(运行|实现|发展|总体|保持|稳|延续|开局|顶住|迎难)/.test(title)
      case 'CN-INFRA': {
        const span = month === 12 ? '' : '1—' + month + '月份'
        const end = /^(.+)全国固定资产投资(基本情况|增长\d+\.\d%)$/.exec(title)
        return !!end && (end[1] === year + '年' + span || (month === 6 && end[1] === year + '年上半年'))
      }
    }
  }
  return { period, year, month, next, label, quarter, quarterLabel, matches }
}
type Target = ReturnType<typeof target>

export function articleDay(url: string) {
  const m = /^https:\/\/www\.stats\.gov\.cn\/sj\/(?:zxfb|zxfbhjd)\/(\d{6})\/t(20\d\d)(\d\d)(\d\d)_\d+\.html$/.exec(url)
  check(m && m[1] === m[2] + m[3])
  const day = [m[2], m[3], m[4]].join('-')
  check(Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day)
  return day
}

function unique<T>(items: T[]) {
  check(items.length === 1)
  return items[0]
}

function table(article: Article, caption: string) {
  return unique(article.tables.filter(t => t.caption === caption)).rows
}

function row(rows: string[][], label: string, length: number) {
  const found = unique(rows.filter(r => r[0].replace(/^[一二三四五六七八九十]+、/, '') === label))
  check(found.length === length)
  return found
}

function number(cell: string) {
  check(/^-?\d{1,9}(?:\.\d{1,3})?$/.test(cell))
  return Number(cell)
}

function pmi(a: Article, t: Target, historical = false): Values {
  const previous = t.month === 1 ? t.year - 1 + '年12月' : t.year + '年' + (t.month - 1) + '月'
  function series(caption: string, headers: string[], indexes: number[]) {
    const rows = table(a, caption + '（经季节调整）')
    const start = rows.findIndex(r => /^\d{4}年\d{1,2}月$/.test(r[0]))
    check(start > 0 && isDeepStrictEqual(rows.slice(0, start).flat().filter(Boolean), ['单位：%', ...headers]))
    const latest = row(rows, t.label, headers.length + 1)
    const prior = row(rows, previous, headers.length + 1)
    if (historical) {
      // A year-end table contains last December, then Jan–Dec in order.
      // Check every label, including months outside the requested pair.
      const observations = rows.slice(start)
      check(observations.length === 13 && observations[0][0] === (t.year - 1) + '年12月' &&
        observations.slice(1).every((r,i) => r[0] === t.year + '年' + (i + 1) + '月'))
    } else {
      check(rows.at(-1) === latest && rows.at(-2) === prior)
    }
    return indexes.map((i): [number, number] => {
      const pair: [number, number] = [number(latest[i]), number(prior[i])]
      check(pair.every(v => v >= 0 && v <= 100))
      return pair
    })
  }
  const [headline, output, orders] = series('表1中国制造业PMI及构成指数',
    ['PMI', '生产', '新订单', '原材料库存', '从业人员', '供应商配送时间'], [1, 2, 3])
  const [prices] = series('表2中国制造业PMI其他相关指标情况',
    ['新出口订单', '进口', '采购量', '主要原材料购进价格', '出厂价格', '产成品库存', '在手订单', '生产经营活动预期'], [5])
  const [services] = series('表3中国非制造业主要分类指数',
    ['商务活动', '新订单', '投入品价格', '销售价格', '从业人员', '业务活动预期'], [1])
  if (!historical) {
    const lead = unique([...a.text.matchAll(/(\d{1,2})月份，非制造业商务活动指数为(\d+\.\d)%/g)])
    check(+lead[1] === t.month && +lead[2] === services[0])
  }
  return {
    'cn.pmi.manufacturing': headline, 'cn.pmi.output': output, 'cn.pmi.orders': orders,
    'cn.pmi.output_prices': prices, 'cn.pmi.nonmanufacturing': services,
  }
}

function growth(text: string) {
  const match = /^(?:由上月(?:上涨|下降)\d+\.\d%转为)?(?:(上涨|增长|下降)(\d+\.\d)%|持平)/.exec(text)
  check(match)
  return match[1] ? Number(match[2]) * (match[1] === '下降' ? -1 : 1) : 0
}

function prices(a: Article, t: Target, cpi: boolean, title: string): Values {
  const rows = table(a, t.label + (cpi ? '份居民消费价格主要数据' : '工业生产者价格主要数据'))
  const header = rows[0]
  check(header[1] === '环比涨跌幅（%）' && header[2] === '同比涨跌幅（%）')
  const name = cpi ? '居民消费价格' : '工业生产者出厂价格'
  const value = number(row(rows, name, header.length)[2])
  const prefix = t.label + '份，'
  check(a.text.startsWith(prefix))
  let lead = a.text.slice(prefix.length)
  // In January 2024 the CPI bulletin leads with MoM. July 2025 PPI
  // similarly puts the producer YoY comparison in the next sentence.
  if (t.period === '2024-01') {
    const context = cpi ? /^受节日效应影响[^。]+。其中，[^。]+。1月份，受[^，]+，/ : /^受国际大宗商品价格波动影响，/
    lead = lead.replace(context, '')
  }
  if (!cpi && t.period === '2025-07') {
    lead = lead.replace(/^全国工业生产者出厂价格环比[^。]+。工业生产者出厂价格同比/, '全国' + name + '同比')
  }
  const joint = !cpi && lead.startsWith('全国工业生产者出厂价格和购进价格同比均')
  const marker = '全国' + name + (joint ? '和购进价格同比均' : '同比')
  check(lead.startsWith(marker) && growth(lead.slice(marker.length)) === value)
  if (joint) check(number(row(rows, '工业生产者购进价格', header.length)[2]) === value)
  const stated = cpi && title.startsWith(t.label + '份居民消费价格上涨')
    ? title.split('居民消费价格')[1] : title.split('同比')[1]
  if (/^(上涨|下降)\d|^持平/.test(stated)) check(growth(stated) === value)
  return cpi
    ? { 'cn.cpi.yoy': value, 'cn.core_cpi.yoy': number(row(rows, '其中：不包括食品和能源', header.length)[2]) }
    : { 'cn.ppi.yoy': value }
}

function gdpRates(a: Article, t: Target, historical = false) {
  function rates(caption: string): [number, number] {
    const rows = table(a, caption)
    check(rows[0][0] === '单位：%' && isDeepStrictEqual(rows[1], ['年份', '1季度', '2季度', '3季度', '4季度']))
    const current = row(rows, String(t.year), 5)
    const last = t.quarter === 1 ? row(rows, String(t.year - 1), 5)[4] : current[t.quarter - 1]
    if (historical) current.slice(1).forEach(number)
    else check(current.slice(t.quarter + 1).every(v => !v))
    return [number(current[t.quarter]), number(last)]
  }
  check(a.text.includes('环比增长速度为经季节调整后与上一季度对比的增长速度'))
  return { 'cn.gdp.yoy': rates('表2GDP同比增长速度'), 'cn.gdp.qoq': rates('表3GDP环比增长速度') }
}

function gdp(a: Article, t: Target, title: string): Values {
  const quarter = t.quarterLabel
  // The half-year publication may mention both Q2 and H1. Match its caption
  // to the verified title, then read only the quarter columns below.
  const summary = table(a, '表1' + title.replace(/国内生产总值初步核算结果$/, 'GDP初步核算数据'))
  check(summary[0][2] === '比上年同期增长（%）' && a.text.includes('增长速度按不变价计算'))
  if (t.quarter > 1) check(summary[1][0] === quarter && summary[1][2] === quarter)
  const change = row(summary, 'GDP', t.quarter === 1 ? 3 : 5)
  const rates = gdpRates(a,t)
  check(rates['cn.gdp.yoy'][0] === number(change[t.quarter === 1 ? 2 : 3]))
  return rates
}

function activity(a: Article, t: Target): Values {
  // In Jan/Feb a combined figure is not an observation for either individual month.
  check(t.month >= 3)
  const combined = ({ 3: '一季度', 6: '上半年', 9: '前三季度', 12: '全年' } as Record<number, string>)[t.month]
  const main = unique(a.tables.filter(item => (item.caption.startsWith(t.year + '年')
    && item.caption.endsWith('主要指标数据')) || (combined &&
      item.caption === t.label + '份及' + combined + '主要统计数据'))).rows
  check(isDeepStrictEqual(main[0].map(cell => cell.replace('-', '—')), ['指标', t.month + '月', '1—' + t.month + '月'])
    && isDeepStrictEqual(main[1], ['绝对量', '同比增长（%）', '绝对量', '同比增长（%）']))
  const read = (label: string, column: number) => number(row(main, label, 5)[column])
  const output = read('规模以上工业增加值', 2)
  const retail = read('社会消费品零售总额（亿元）', 2)
  const jobless = read('全国城镇调查失业率（%）', 1)
  const investment = read('固定资产投资（不含农户）（亿元）', 4)
  const housing = read('房地产开发投资（亿元）', 4)
  const area = read('新建商品房销售面积（万平方米）', 3)
  const sales = read('新建商品房销售额（亿元）', 3)
  check(jobless >= 0 && jobless <= 100 && area >= 0 && sales >= 0)
  const unemployment = unique([...a.text.matchAll(/(?:^|[。；])(\d{1,2})月份，全国城镇调查失业率为(\d+\.\d)%/g)])
  check(+unemployment[1] === t.month && +unemployment[2] === jobless)
  const detail = unique([...a.text.matchAll(/分领域看，基础设施投资(?:同比)?([^，。]+)，制造业投资(?:同比)?([^，。]+)，房地产开发投资(?:同比)?([^，。]+)/g)])
  check(growth(detail[3]) === housing)
  const values: Values = {
    'cn.industrial_output': output, 'cn.retail.yoy': retail, 'cn.unemployment': jobless,
    'cn.investment.total': investment, 'cn.investment.manufacturing': growth(detail[2]),
    'cn.investment.real_estate': housing, 'cn.housing.area': area, 'cn.housing.sales': sales,
  }
  // No date-based inference. If the scope is absent, leave the broad series missing.
  if (a.text.includes('基础设施投资包括电力、热力生产和供应业，燃气生产和供应业，水的生产和供应业')) {
    check(!a.text.includes('基础设施投资（不含电力'))
    values['cn.investment.infrastructure_broad'] = growth(detail[1])
  }
  return values
}

function narrowInvestment(a: Article, t: Target, archived: boolean): Values {
  const match = /基础设施投资（不含电力、热力、燃气及水生产和供应业）(?:同比|比上年)([^。；]+)/g
  const values = [...a.text.matchAll(match)]
  // Two early releases group the infrastructure component with the
  // headline YTD growth. Require the complete YoY context before the
  // paragraph switches to MoM and reject any second narrow measure.
  if (archived && !values.length && ['2024-02','2024-03'].includes(t.period)) {
    const start = '2024年1—' + t.month + '月份，全国固定资产投资（不含农户）'
    const early = /^\d+亿元，同比增长\d+\.\d%（[^。]+），增速比[^。]+。其中，制造业投资增长\d+\.\d%，增速加快\d+\.\d个百分点；基础设施投资（不含电力、热力、燃气及水生产和供应业）(增长\d+\.\d%)，增速加快\d+\.\d个百分点。从环比看，/.exec(a.text.slice(start.length))
    if (!early) return {}
    check(a.text.startsWith(start) && a.text.match(/基础设施投资（不含电力/g)?.length === 1 &&
      !a.text.includes('基础设施投资包括电力'))
    return { 'cn.investment.infrastructure': growth(early[1]) }
  }
  if (!values.length) return {}
  check(!a.text.includes('基础设施投资包括电力、热力生产和供应业'))
  check((t.month === 12 && a.text.includes(t.year + '年，全国固定资产投资（不含农户）')) ||
    a.text.replaceAll('-', '—').includes('1—' + t.month + '月份，全国固定资产投资（不含农户）') ||
    (t.month === 6 && a.text.includes('上半年，全国固定资产投资（不含农户）')))
  return { 'cn.investment.infrastructure': growth(unique(values)[1]) }
}

export function makeRelease(family: NbsFamily, period: string, url: string, releasedAt: string,
  seen: string, data: Values): Release {
  return {
    family, period, url, locator: locators[family], sourceId: 'nbs', zone: 'Asia/Shanghai',
    timeBasis: 'page', plannedAt: null, firstSeenAt: seen, knownAt: seen, releasedAt,
    vintage: family === 'CN-GDP' ? 'initial' : 'release',
    observations: Object.entries(data).map(([indicatorId, input]) => {
      const [value, previous] = typeof input === 'number' ? [input, null] : input
      return { indicatorId, period, value, previous, before: null }
    }),
  }
}

function extractTable(el: HTMLTableElement): Table {
  // In 2024 one editor container held the whole article. Newer pages can
  // wrap a single table. Only skip a wrapper if it holds just the table.
  const parent = el.parentElement
  const wrapper = parent?.classList.contains('ue_table') || el.classList.contains('MsoNormalTable')
  const container = wrapper && parent?.childElementCount === 1 ? parent : el
  let label = container.previousElementSibling
  while (label && !compact(label.textContent)) label = label.previousElementSibling
  const rows = Array.from(el.rows, tr => Array.from(tr.cells, td => compact(td.textContent)))
  return { caption: compact(label?.textContent ?? ''), rows }
}

export async function parseNbs(family: NbsFamily, period: string, url: string, html: string,
  observedAt = new Date().toISOString(), historicalPeriod?: string): Promise<Release[]> {
  try {
    const t = target(family, period)
    const past = historicalPeriod === undefined ? null : target(family,historicalPeriod)
    if (past) check(past.period < period && past.year >= 2024 && past.year <= 2025 &&
      ((family === 'CN-PMI' && t.month === 12 && t.year === past.year) ||
       (family === 'CN-GDP' && period === '2026-Q3')))
    const day = archivedDay(family, period, url) ?? articleDay(url)
    check(day.startsWith(t.next) || (family === 'CN-PMI' && day.startsWith(period)))
    check(typeof html === 'string' && Buffer.byteLength(html) <= 2_097_152)
    const doc = htmlDocument(html)
    const meta = (name: string) => unique([...doc.querySelectorAll<HTMLMetaElement>('meta[name="' + name + '"]')]).content
    // Only use the old template where the inspected source lacked both
    // metadata fields. The March activity bulletin already has them.
    const oldTemplate = (family === 'CN-GDP' && period === '2024-Q1') ||
      (family === 'CN-ACTIVITY' && ['2024-04','2024-05'].includes(period)) ||
      (['CN-CPI','CN-PPI','CN-INFRA'].includes(family) && /^2024-0[1-5]$/.test(period))
    const legacy = oldTemplate && archivedNbs(family, period) === url &&
      !doc.querySelector('meta[name="ArticleTitle"],meta[name="PubDate"]')
    const times = doc.body.textContent.match(/20\d\d\/\d\d\/\d\d\s+\d\d:\d\d/g)
    const title = legacy ? compact(doc.title).replace(/-国家统计局$/, '') : compact(meta('ArticleTitle'))
    check(t.matches(title) && compact(unique([...doc.querySelectorAll('title')]).textContent).replace(/-国家统计局$/, '') === title)
    check([...doc.querySelectorAll('h1')].every(e => !compact(e.textContent) || compact(e.textContent) === title))
    const pub = legacy ? unique(times ?? []) : meta('PubDate')
    check(/^20\d\d\/\d\d\/\d\d (?:[01]\d|2[0-3]):[0-5]\d$/.test(pub)
      && pub.replaceAll('/', '-').startsWith(day))
    check(times?.length && times.every(v => v.replace(/\s+/, ' ') === pub))
    const releasedAt = new Date(day + 'T' + pub.slice(11) + ':00+08:00').toISOString()
    check(new Date(observedAt).toISOString() === observedAt && releasedAt <= observedAt && Date.parse(observedAt) <= Date.now())

    const history: Values[] = []
    const selector = legacy && family === 'CN-PPI' && period === '2024-01' ? '.TRS_Editor' : '.trs_editor_view'
    const copies = Array.from(doc.querySelectorAll(selector), root => {
      const text = compact(root.textContent)
      const tables = Array.from(root.querySelectorAll('table'), extractTable)
      const article = { text, tables }
      if (past) history.push(family === 'CN-PMI' ? pmi(article,past,true) : gdpRates(article,past,true))
      switch (family) {
        case 'CN-PMI': return pmi(article, t)
        case 'CN-CPI': case 'CN-PPI': return prices(article, t, family === 'CN-CPI', title)
        case 'CN-ACTIVITY': return activity(article, t)
        case 'CN-INFRA': return narrowInvestment(article, t, archivedNbs(family, period) === url)
        case 'CN-GDP': return gdp(article, t, title)
      }
    })
    const [values] = copies
    check(values && copies.every(data => isDeepStrictEqual(data, values)))
    if (family === 'CN-PMI') {
      // Reuse the Phase 1 headline/table check on the very same bytes without another request.
      const options = { url, now: () => Date.parse(observedAt),
        request: async () => new Response(html, { headers: { 'Content-Type': 'text/html' } }) }
      const verified = await fetchPmiRelease(period, day, options)
      const pair = values['cn.pmi.manufacturing']
      check('value' in verified && verified.result === 'verified' && Array.isArray(pair) && verified.value === pair[0])
    }
    if (past) {
      check(history.length && history.every(v => isDeepStrictEqual(v,history[0])))
      const row = makeRelease(family,past.period,url,releasedAt,observedAt,history[0])
      const tables = family === 'CN-PMI' ? '季调表 1 至表 3' : '表 2 当季同比、表 3 季调环比'
      return [{ ...row, vintage: 'historical.' + period,
        locator: '引自国家统计局网站 www.stats.gov.cn，' + period + ' 原稿' + tables + '，历史表列 ' + past.period }]
    }
    if (!Object.keys(values).length) return []
    const row = makeRelease(family, period, url, releasedAt, observedAt, values)
    if (family === 'CN-CPI' && period === '2024-01') {
      row.locator = '居民消费价格全国同比段与主要数据表，同比涨跌幅列'
    }
    if (family === 'CN-ACTIVITY' && t.year < 2026) {
      row.locator = '主要指标附表及投资、就业正文，工业、社零、失业率为当月，投资和商品房为累计'
    }
    if (archivedDay(family, period, url)) row.locator += '，以官方目录与正文一致日期为准'
    return [row]
  } catch {
    throw Error('check_manually')
  }
}
