import type { Brief } from '../server/reader/briefs.ts'
import { value } from './shared.tsx'

export const briefHref = (item: Brief) => '/read?' + new URLSearchParams({ brief: item.id })
export const latestPair = (item: Brief) => item.rows.at(-1)!
export function periodLabel(period: string) {
  const [year, month, day] = period.split('-')
  return year + '年' + Number(month) + '月' + (day ? Number(day) + '日' : '')
}

export function difference(current: number | null, previous: number | null, factor = 1) {
  if (current == null || previous == null) return null
  return Number(((current - previous) * factor).toFixed(6))
}

export const isRate = (item: Brief) => item.id === 'treasury' || item.id === 'japan'
export const changeUnit = (item: Brief) => (isRate(item) ? '基点' : '个百分点')
export const changeScale = (item: Brief) => (isRate(item) ? 100 : 1)

export function qualifier(item: Brief) {
  if (item.id === 'money') return '初步统计'
  if (item.id === 'tokyo' && item.basis.some((b) => b.includes('速报'))) return '中旬速报'
  return ''
}

// Headlines only describe adjacent observations of the same series. Never turn
// a missing prior observation into a zero or a prediction into an actual.
export function briefCopy(item: Brief) {
  const last = latestPair(item)
  const previous = item.rows.at(-2)!
  const a = value(last.a, item.unit)
  const b = value(last.b, item.unit)
  const delta = difference(last.a, previous.a, changeScale(item))
  const change = (d: number | null) => (d == null ? '为' : d === 0 ? '持平于' : d > 0 ? '升至' : '降至')
  const since = (d: number | null) =>
    d == null
      ? '前值缺失'
      : d === 0
        ? '与上期持平'
        : (d > 0 ? '上升 ' : '下降 ') + value(Math.abs(d), changeUnit(item))
  if (isRate(item)) {
    const spread = difference(last.a, last.b, 100)!
    const prevSpread = difference(previous.a, previous.b, 100)
    const diff = difference(spread, prevSpread)
    const move = diff == null ? '为' : diff === 0 ? '维持在' : diff > 0 ? '扩大至' : '收窄至'
    const label = item.id === 'treasury' ? '美债' : '日债'
    const subject = item.id === 'treasury' ? '美债长短端利差' : '日债 30 年期与 10 年期利差'
    const title =
      spread < 0 || (prevSpread !== null && prevSpread < 0)
        ? subject + '为 ' + value(spread, '个基点')
        : subject + move + ' ' + value(spread, '个基点')
    const changes = [delta, difference(last.b, previous.b, 100)]
    const prose =
      [a, b]
        .map((n, i) => {
          const d = changes[i]
          return (
            item.names[i] +
            label +
            '收益率' +
            (d == null
              ? '为 ' + n
              : d === 0
                ? '持平于 ' + n
                : (d > 0 ? '上行 ' : '下行 ') + value(Math.abs(d), '个基点') + '至 ' + n)
          )
        })
        .join('，') + '。'
    return { title, prose }
  }
  const headline: Record<string, string> = {
    tokyo: '东京都区部 CPI 同比增速',
    prices: '中国 CPI 同比增速',
    pmi: '中国制造业 PMI ',
    euro: '欧元区 HICP 同比增速',
    money: '中国 M2 同比增速',
  }
  const title = (headline[item.id] ?? item.topic) + change(delta) + ' ' + a
  const second = difference(last.b, previous.b)
  const measure = item.id === 'pmi' ? '指数' : '同比增速'
  const prior = previous.a === null ? '上月无可比值' : '上月为 ' + value(previous.a, item.unit)
  const prose =
    prior +
    '。' +
    item.names[1] +
    measure +
    '为 ' +
    b +
    '，' +
    (second === 0 ? '与上月持平' : second === null ? '上月无可比值' : '较上月' + since(second)) +
    '。'
  return { title, prose }
}
