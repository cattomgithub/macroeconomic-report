import { isDeepStrictEqual } from 'node:util'
import { htmlDocument } from './documents.ts'
import type { Indicator, Observation, Release } from '../data/types.ts'
import { discoverNbs, downloadNbs } from './nbs.ts'
import { articleDay, check } from './nbsParse.ts'
import { localDate, validateMonth } from './csv.ts'

const directory = 'https://www.stats.gov.cn/sj/zxfb/'
const original = directory + '202612/t20261215_1966077.html'
// Verified dated articles. The June and July releases use NBS's companion
// publication directory. Do not infer article IDs from scheduled dates.
const archives = new Map([
  ['2026-01', directory + '202602/t20260213_1962617.html'],
  ['2026-02', directory + '202603/t20260316_1962774.html'],
  ['2026-03', directory + '202604/t20260416_1963320.html'],
  ['2026-04', directory + '202605/t20260518_1963715.html'],
  ['2026-05', directory + '202606/t20260616_1963946.html'],
  ['2026-06', 'https://www.stats.gov.cn/sj/zxfbhjd/202607/t20260715_1964115.html'],
  ['2026-07', 'https://www.stats.gov.cn/sj/zxfbhjd/202608/t20260817_1965050.html'],
  ['2026-08', directory + '202609/t20260915_1965304.html'],
  ['2026-09', directory + '202610/t20261019_1965609.html'],
  ['2026-10', directory + '202611/t20261116_1965836.html'],
])
const zone = 'Asia/Shanghai'
const family = 'CN-HOUSING'
const compact = (text: string) => text.replace(/\s+/g, '')
const titles = ['新建商品住宅', '二手住宅']
export const housingIndicators: Indicator[] = ['cn.housing.new', 'cn.housing.used'].map((id, i) => ({
  id, family, name: '70 城' + titles[i] + '价格', frequency: '月', unit: '点', sourceId: 'nbs',
  economy: '中国', dimension: '财政信用', adjustment: '未注明', annualized: false, level: 'A',
  change: '环比指数', basis: '分城市' + titles[i] + '销售价格环比指数，上月为 100',
  validFrom: '2026-01-01',
}))

// 引自国家统计局网站 www.stats.gov.cn。仅摘录表 1、表 2 环比两列，顺序为城市、新建、二手。
const sample: [string, number, number][] = [
  ['北京', 99.8, 99.6], ['唐山', 99.6, 99.4], ['天津', 100.0, 99.8], ['秦皇岛', 99.7, 99.7],
  ['石家庄', 100.0, 99.6], ['包头', 99.7, 99.4], ['太原', 99.8, 99.7], ['丹东', 99.9, 99.8],
  ['呼和浩特', 99.9, 99.8], ['锦州', 100.0, 99.8], ['沈阳', 100.1, 99.7], ['吉林', 99.9, 99.7],
  ['大连', 100.4, 100.0], ['牡丹江', 99.9, 100.1], ['长春', 100.1, 99.9], ['无锡', 99.7, 100.0],
  ['哈尔滨', 99.9, 99.7], ['徐州', 100.3, 100.1], ['上海', 100.4, 100.3], ['扬州', 100.2, 99.5],
  ['南京', 100.0, 99.8], ['温州', 99.3, 99.6], ['杭州', 99.9, 99.6], ['金华', 99.9, 99.8],
  ['宁波', 99.8, 99.7], ['蚌埠', 99.8, 99.9], ['合肥', 100.2, 100.1], ['安庆', 100.0, 99.8],
  ['福州', 100.1, 99.7], ['泉州', 99.6, 99.5], ['厦门', 99.8, 99.8], ['九江', 100.0, 99.8],
  ['南昌', 99.6, 99.5], ['赣州', 99.6, 99.5], ['济南', 99.9, 99.9], ['烟台', 99.8, 99.8],
  ['青岛', 99.9, 99.8], ['济宁', 99.9, 100.0], ['郑州', 99.8, 99.9], ['洛阳', 99.7, 99.4],
  ['武汉', 99.7, 99.9], ['平顶山', 99.7, 99.7], ['长沙', 100.1, 99.8], ['宜昌', 99.6, 99.4],
  ['广州', 100.1, 99.8], ['襄阳', 99.8, 99.5], ['深圳', 100.3, 99.7], ['岳阳', 99.7, 99.7],
  ['南宁', 100.1, 99.6], ['常德', 99.7, 99.8], ['海口', 99.4, 99.3], ['韶关', 99.6, 99.6],
  ['重庆', 99.7, 99.8], ['湛江', 99.7, 99.4], ['成都', 99.5, 99.6], ['惠州', 100.0, 99.7],
  ['贵阳', 99.7, 99.6], ['桂林', 99.8, 99.7], ['昆明', 99.8, 99.7], ['北海', 99.6, 99.5],
  ['西安', 99.7, 99.6], ['三亚', 99.7, 99.6], ['兰州', 99.8, 99.4], ['泸州', 99.5, 99.8],
  ['西宁', 99.7, 99.8], ['南充', 100.1, 99.9], ['银川', 99.8, 99.5], ['遵义', 99.6, 99.7],
  ['乌鲁木齐', 100.0, 99.7], ['大理', 99.6, 99.7],
]
const cities = sample.map(row => row[0])
const observations = (period: string, values: Map<string, number>[]) => housingIndicators.flatMap(({ id }, index) =>
  cities.map(scope => ({
    indicatorId: id, scope, period, value: values[index].get(scope)!, previous: null, before: null,
  })))

function release(period: string, url: string, releasedAt: string, seen: string, observations: Observation[]): Release {
  return {
    family, period, sourceId: 'nbs', vintage: 'release', url, zone, plannedAt: null,
    timeBasis: 'page', releasedAt, firstSeenAt: seen, knownAt: seen, observations,
    locator: '引自国家统计局网站 www.stats.gov.cn，表 1 新建商品住宅及表 2 二手住宅，分城市环比，上月=100',
  }
}

export const housingSample: Release[] = [release('2026-11', original, '2026-12-15T01:30:00.000Z',
  '2026-12-27T19:21:50.902Z', observations('2026-11', [
    new Map(sample.map(([city, value]) => [city, value])),
    new Map(sample.map(([city, , value]) => [city, value])),
  ]))]

function target(period: string) {
  validateMonth(period)
  // January 2026 starts a different weight/base regime. Earlier templates are unverified.
  check(period >= '2026-01')
  const year = Number(period.slice(0, 4)), month = Number(period.slice(5))
  const label = year + '年' + month + '月'
  const next = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7)
  const title = label + '份70个大中城市商品住宅销售价格变动情况'
  return { label, month, next, title }
}

function cityRows(rows: string[][], month: number) {
  const header = ['城市', '环比', '同比']
  const units = ['上月=100', '上年同月=100']
  if (month !== 1) {
    header.push('1-' + month + '月平均')
    units.push('上年同期=100')
  }
  check(rows.length === 37 && isDeepStrictEqual(rows[0], [...header, ...header])
    && isDeepStrictEqual(rows[1], [...units, ...units]))
  const data = new Map<string, number>()
  for (const row of rows.slice(2)) {
    check(row.length === header.length * 2)
    for (const offset of [0, header.length]) {
      const city = row[offset].replace(/市$/, '')
      const cell = row[offset + 1]
      check(cities.includes(city) && !data.has(city) && /^\d{1,3}\.\d$/.test(cell) && Number(cell) > 0)
      data.set(city, Number(cell))
    }
  }
  check(data.size === 70)
  return data
}

export function parseHousing(period: string, url: string, html: string, seen = new Date().toISOString()): Release {
  const { label, month, next, title } = target(period)
  const day = articleDay(url)
  check(day.slice(0, 7) === next && Buffer.byteLength(html) <= 2_097_152)
  const doc = htmlDocument(html)
  function meta(name: string) {
    const tags = doc.querySelectorAll('meta[name="' + name + '"]')
    check(tags.length === 1)
    return tags[0].getAttribute('content') ?? ''
  }
  check(compact(meta('ArticleTitle')) === title && compact(doc.title).replace(/-国家统计局$/, '') === title)
  const pub = meta('PubDate')
  check(/^20\d\d\/\d\d\/\d\d (?:[01]\d|2[0-3]):[0-5]\d$/.test(pub) && pub.replaceAll('/', '-').startsWith(day))
  const times = doc.body.textContent.match(/20\d\d\/\d\d\/\d\d\s+\d\d:\d\d/g)
  check(times?.length && times.every(v => v.replace(/\s+/, ' ') === pub))
  const releasedAt = new Date(day + 'T' + pub.slice(11) + ':00+08:00').toISOString()
  check(new Date(seen).toISOString() === seen && releasedAt <= seen && Date.parse(seen) <= Date.now())
  const copies = Array.from(doc.querySelectorAll('.trs_editor_view'), node => {
    const tables = Array.from(node.querySelectorAll('table'), el => {
      const container = el.parentElement?.matches('.ue_table') ? el.parentElement : el
      let p = container.previousElementSibling
      while (p && (p.localName !== 'p' || !compact(p.textContent))) p = p.previousElementSibling
      return { el, caption: compact(p?.textContent ?? '') }
    })
    const sections = titles.map((name, i) => {
      const heading = '表' + (i + 1) + '：' + label + '70个大中城市' + name + '销售价格指数'
      const matches = tables.filter(t => t.caption === heading)
      check(matches.length === 1)
      const rows = Array.from(matches[0].el.querySelectorAll('tr'), tr => Array.from(tr.cells, td => compact(td.textContent)))
      return cityRows(rows, month)
    })
    return observations(period, sections)
  })
  check(copies.length && copies.every(copy => isDeepStrictEqual(copy, copies[0])))
  return release(period, url, releasedAt, seen, copies[0])
}

export async function fetchHousing(period: string, request: typeof fetch = fetch): Promise<Release[]> {
  const { next, title } = target(period)
  const today = localDate(zone, new Date().toISOString())
  if (next > today.slice(0, 7)) throw new Error('not_due')
  let url = archives.get(period)
  if (!url) {
    const html = await downloadNbs(directory, request)
    if (html === null) return []
    url = discoverNbs(html, name => compact(name) === title) ?? (period === '2026-11' ? original : undefined)
  }
  if (!url) return []
  const day = articleDay(url)
  check(day.startsWith(next))
  if (day > today) throw new Error('not_due')
  const page = await downloadNbs(url, request)
  return page === null ? [] : [parseHousing(period, url, page)]
}
