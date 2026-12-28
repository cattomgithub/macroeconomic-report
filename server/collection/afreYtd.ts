import type { Release } from '../data/types.ts'
import { parsePbcArticle, readPbcReport } from './pbc.ts'

const labels = ['一季度', '上半年', '前三季度', '全年']

function endingMonth(period: string) {
  if (!/^20\d\d-Q[1-4]$/.test(period)) throw Error('check_manually')
  return period.slice(0, 5) + String(Number(period[6]) * 3).padStart(2, '0')
}

function release(period: string, url: string, seen: string, releasedAt: string, value: number): Release {
  return {
    family: 'CN-AFRE', sourceId: 'pbc', vintage: 'initial', zone: 'Asia/Shanghai', url, period,
    locator: '金融统计数据报告第二节，' + labels[Number(period[6]) - 1] + '社会融资规模增量累计，初步统计',
    plannedAt: null, releasedAt, firstSeenAt: seen, knownAt: seen, timeBasis: 'page',
    observations: [{ indicatorId: 'cn.afre.ytd', period, value, previous: null, before: null }],
  }
}

export function parseAfreYtd(period: string, url: string, html: string, seen: string) {
  const { lines, publishedAt, separate } = parsePbcArticle(endingMonth(period), url, html, seen, 'flow')
  const name = labels[Number(period[6]) - 1] + '社会融资规模增量累计为'
  const heading = lines.filter(line => line.startsWith('二、' + name))
  const prefix = '初步统计，' + period.slice(0, 4) + '年' + name
  const body = lines.filter(line => line.startsWith(prefix))
  if (separate) {
    const amount = /^(\d{1,4}(?:\.\d{1,4})?)万亿元，比上年/.exec(lines[0]?.slice(prefix.length))
    if (body.length !== 1 || lines[0] !== body[0] || !amount || heading.length ||
      !lines.some(line => line.startsWith('注1：社会融资规模增量是指'))) throw Error('check_manually')
    return { ...release(period, url, seen, publishedAt, Number(amount[1])),
      locator: '社会融资规模增量统计数据报告，首段' + name.slice(0, -1) + '，初步统计' }
  }
  if (heading.length !== 1 || body.length !== 1) throw Error('check_manually')
  const amount = /累计为(\d{1,4}(?:\.\d{1,4})?)万亿元$/.exec(heading[0])
  if (!amount || !body[0].startsWith(prefix + amount[1] + '万亿元，')) {
    throw Error('check_manually')
  }
  return release(period, url, seen, publishedAt, Number(amount[1]))
}

export async function fetchAfreYtd(period: string, request: typeof fetch = fetch): Promise<Release[]> {
  const page = await readPbcReport(endingMonth(period), request, 'flow')
  return page ? [parseAfreYtd(period, page.url, page.html, page.seen)] : []
}

// 稿件来源：中国人民银行网站。
export const afreYtdSample = [release('2026-Q3',
  'https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/2026101415422529740/index.html',
  '2026-12-28T06:07:11.605Z', '2026-10-14T09:00:04.000Z', 27.46)]
