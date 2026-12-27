// Independently reviewed Futu series and issuer schedules. Never accept a Wind row as evidence here.
import { macroIds } from './futunn.mjs'

const nbs = 'https://www.stats.gov.cn/sj/zxfbhjd/202611/t20261130_1965955.html'
const reference = {
  M0017126: [534, 'PMI', 'pmi'],
  G0000070: [75, '万人', 'nfp'],
  G0000032: [230, '%', 'cpi'], G0000034: [233, '%', 'cpi'],
  G0000027: [234, '%', 'cpi'], G0000029: [232, '%', 'cpi'],
}

// Only named issues on the reviewed schedules qualify. Do not infer months by subtracting one.
const blsJanuary = 'https://www.bls.gov/schedule/2027/01_sched.htm'
const schedule = [
  ['nfp', '2027-01-08T08:30:00-05:00', '2026-12', blsJanuary],
  ['cpi', '2027-01-13T08:30:00-05:00', '2026-12', blsJanuary],
  ['pmi', '2026-12-31T09:30:00+08:00', '2026-12',
    'https://www.stats.gov.cn/xw/tjxw/tzgg/202512/t20251224_1962137.html'],
]

export function resolveBasis(row, now) {
  const { edbIndexCode: code, indicatorId, hot, history } = row
  const [expected, detailUnit, kind] = reference[code]
  const time = Date.parse(row.eventAt)
  const raw = { dataDate: row.dataDate ?? null, unit: row.unit ?? null }
  const evidence = { raw, periodSource: raw.dataDate ? 'search' : null, unitSource: raw.unit ? 'search' : null }
  const gaps = []
  let { dataDate, unit } = raw
  if (row.unknownPeriod) gaps.push('invalid_period')
  if (row.unknownUnit) gaps.push('invalid_unit')
  if (indicatorId != null && indicatorId !== expected) gaps.push('indicator_id_conflict')
  if (indicatorId !== expected || gaps.length) return { dataDate, unit, evidence, gaps }
  evidence.indicatorId = indicatorId
  evidence.detail = 'https://news.futunn.com/new-calendar/detail?indicatorId=' + indicatorId
  const issue = schedule.find(([type, date]) => type === kind && Date.parse(date) === time)
  const observed = item => item.eventAt === row.eventAt && typeof item.observedAt === 'string' &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(item.observedAt) &&
    Number.isFinite(Date.parse(item.observedAt)) && new Date(item.observedAt).toISOString() === item.observedAt &&
    Date.parse(item.observedAt) >= Date.parse(row.receivedAt) && Date.parse(item.observedAt) <= now
  if (history) {
    if (!observed(history) || !Object.hasOwn(macroIds, code) || history.indicatorId !== macroIds[code] ||
        !/^20\d\d-(0[1-9]|1[0-2])$/.test(history.dataDate) ||
        history.unitType !== (kind === 'cpi' ? 'PERCENT' : 'VALUE')) {
      gaps.push('invalid_history')
    } else {
      evidence.history = { indicatorId: history.indicatorId, observedAt: history.observedAt,
        dataDate: history.dataDate, unitType: history.unitType }
      if (dataDate && dataDate !== history.dataDate) gaps.push('period_conflict')
      if (!dataDate) {
        dataDate = history.dataDate
        evidence.periodSource = 'futunn_macro_history'
      }
      if (kind === 'pmi' && history.unitType === 'VALUE') {
        for (const k of ['previous', 'forecast', 'present']) {
          if (history[k] == null) continue
          if (!Number.isFinite(history[k]) || history[k] < 0 || history[k] > 100) gaps.push('invalid_history_value')
          else evidence.history[k] = history[k]
        }
        if (history.present != null && Date.parse(history.observedAt) < time) gaps.push('history_timing_conflict')
        if (history.previous != null && row.previous != null && history.previous !== row.previous) gaps.push('history_previous_conflict')
        if (history.forecast != null && row.forecast != null && history.forecast !== row.forecast) {
          evidence.forecastConflict = true
        }
      }
    }
  }
  if (issue) {
    evidence.schedule = issue[3]
    if (dataDate && dataDate !== issue[2]) gaps.push('schedule_conflict')
    if (!dataDate) {
      dataDate = issue[2]
      evidence.periodSource = kind === 'pmi' ? 'nbs_schedule' : 'bls_schedule'
    }
  }
  if (hot) {
    if (!observed(hot) || !['%', '万人', '千人', '人', '点', '百分点'].includes(hot.unit)) gaps.push('invalid_hot')
    else {
      evidence.hot = { unit: hot.unit, observedAt: hot.observedAt }
      if (unit && hot.unit !== unit) gaps.push('unit_conflict')
      if (!unit) {
        unit = hot.unit
        evidence.unitSource = 'futunn_hot'
      }
    }
  }
  if (kind !== 'pmi') {
    if (unit && unit !== detailUnit) gaps.push('detail_unit_conflict')
    if (!unit) {
      unit = detailUnit
      evidence.unitSource = 'futunn_detail'
    }
  } else if (!unit && evidence.history?.unitType === 'VALUE' && evidence.history.previous === row.previous &&
      Number.isFinite(row.previous) && [row.previous, row.forecast, row.present].every(x => x == null || (x >= 0 && x <= 100))) {
    // This particular series quotes the 0–100 index. NBS publishes those same readings with a % header.
    unit = '指数读数'
    evidence.unitSource = 'futunn_pmi_index'
    evidence.displayConvention = nbs
  }
  return { dataDate, unit, evidence, gaps }
}

export function comparableScale(code, from, to) {
  if (from === to) return 1
  if (code === 'M0017126' && from === '指数读数' && to === '%') return 1
  if (code === 'G0000070' && to === '千人') {
    if (from === '万人') return 10
    if (from === '人') return 0.001
  }
  return null
}
