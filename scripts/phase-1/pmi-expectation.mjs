// China official manufacturing PMI. Use dated observations only, never current calendar forecasts.
import { validPmiPanel, windSeries } from './wind.mjs'
import { timestamp } from './wind-calendar.mjs'

const beijing = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' })
const secondary = [['calendar', 534, '富途日历预测'], ['macro', 1003000042, '富途宏观历史预测']]
const isReading = n => Number.isFinite(n) && n >= 0 && n <= 100 && Number(n.toFixed(6)) === n
const display = n => Number.isInteger(n) ? n.toFixed(1) : String(n)

export function pmiExpectation(snapshot, { now = Date.now(), publishedAt } = {}) {
  const wind = snapshot?.wind, panel = wind?.panel
  const scheduled = timestamp(snapshot?.publishAt)
  const cutoff = publishedAt == null ? scheduled : Math.min(scheduled, timestamp(publishedAt))
  const eligible = t => {
    const received = timestamp(t)
    return received < cutoff && received <= now
  }
  if (snapshot?.code !== 'M0017126' || snapshot.result !== 'wind_panel_matched' ||
      !/^20\d\d-(0[1-9]|1[0-2])$/.test(snapshot.period) || !Number.isFinite(cutoff) ||
      beijing.format(scheduled) !== snapshot.day || snapshot.period > snapshot.day.slice(0, 7) ||
      panel?.result !== 'panel_observed' || panel.period !== snapshot.period ||
      !validPmiPanel(panel) || !isReading(panel.value) || wind.forecast !== panel.value ||
      Object.entries(windSeries).some(([key, id]) => snapshot.windSeries?.[key] !== id) ||
      !eligible(wind.receivedAt) || !eligible(panel.receivedAt)) return null

  const primary = { source: 'Wind 一致预测', code: windSeries.value, value: panel.value,
    institutions: panel.institutions, min: panel.min, max: panel.max, receivedAt: panel.receivedAt }
  const crossChecks = {}
  const forecasts = [primary.value]
  for (const [key, id, source] of secondary) {
    const row = snapshot.futunn?.[key]
    const ready = row?.indicatorId === id && isReading(row.forecast) && eligible(row.receivedAt) &&
      (row.preRelease ?? snapshot.futunn?.preRelease) === true
    crossChecks[key] = { source, indicatorId: id, value: ready ? row.forecast : null,
      receivedAt: ready ? row.receivedAt : null }
    if (ready) forecasts.push(row.forecast)
  }
  const min = Math.min(...forecasts), max = Math.max(...forecasts)
  // Wind's constituent extremes do not participate in the cross-source range.
  const disagreementRange = min === max ? null : { min, max, sourceCount: forecasts.length }
  return { period: snapshot.period, publishAt: snapshot.publishAt, primary, crossChecks, disagreementRange,
    consensus: null }
}

export function difference(actual, forecast) {
  if (forecast == null) return null
  // Integer millionths preserve decimal subtraction, including zero and both endpoints.
  const points = (Math.round(actual * 1e6) - Math.round(forecast * 1e6)) / 1e6
  const digits = Math.max(2, String(Math.abs(points)).split('.')[1]?.length ?? 0)
  const signed = (points > 0 ? '+' : points < 0 ? '−' : '') + Math.abs(points).toFixed(digits)
  return { points, signed, direction: points > 0 ? '高于' : points < 0 ? '低于' : '持平' }
}

export function comparePmi(expectation, actual) {
  if (!isReading(actual)) throw Error('invalid_actual')
  const { primary, crossChecks, disagreementRange: range } = expectation
  const inside = range ? range.min <= actual && actual <= range.max : null
  const differences = {}
  const details = []
  for (const [key, row] of Object.entries({ wind: primary, ...crossChecks })) {
    const delta = difference(actual, row.value)
    differences[key] = delta
    if (!delta) continue
    const label = (key === 'wind' ? ' ' : '') + row.source + ' ' + display(row.value)
    const comparison = delta.points === 0 ? '与' + label + ' 持平' : delta.direction + label
    details.push(comparison + '（' + delta.signed + ' 个指数点）')
  }
  const interval = range ? (inside ? '落在' : actual < range.min ? '低于' : '高于') +
    (range.sourceCount === 3 ? '三条' : '两条可用') + '预测的分歧区间 ' +
    display(range.min) + '～' + display(range.max) + (inside ? ' 内' : '') : ''
  const missing = Object.values(crossChecks).filter(r => r.value === null).map(r => r.source.replace(/预测$/, ''))
  const text = '中国官方制造业 PMI 为 ' + display(actual) + (interval ? '，' + interval : '') + '。' +
    '公布值' + details.join('，') + '。Wind 汇总了 ' + primary.institutions + ' 家机构的预测，最低 ' +
    display(primary.min) + '，最高 ' + display(primary.max) + '。' +
    (missing.length ? missing.join('、') + '缺少有效事前预测。' : '')
  return { ...expectation, actual, unit: '指数点', inDisagreementRange: inside, differences, text }
}
