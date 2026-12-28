import { jpGdpBenchmark } from './jpGdp.ts'

// Some releases for the same reference period were produced on different
// bases. Keep the persisted dictionary and original edition immutable.
type Edition = { family: string, period: string, vintage: string }
type Definition = { family: string, basis: string }

export function isHicp(family: string) {
  return family === 'EA-HICP' || family === 'EA-PRICES'
}

export function releaseBasis({family, period, vintage}: Edition) {
  if ((family === 'CN-CPI' || family === 'CN-PPI') && period >= '2024-01') {
    return period < '2026-01' ? '2020 年基期' : '2025 年基期'
  }
  if (family === 'JP-GDP') {
    return jpGdpBenchmark(period,vintage) + ' 年基准'
  }
  if (isHicp(family)) {
    // The dated bulletins use the official changing-composition series.
    return /^current(?:\.v\d+)?$/.test(vintage) ? 'EA21 固定 21 国' : 'EA 变动成员'
  }
  return null
}

export function displayBasis(indicator: Definition, edition?: Edition) {
  const base = edition ? releaseBasis(edition) : isHicp(indicator.family) ? 'EA 变动成员' : null
  return base ? base + '，' + indicator.basis.replace(/^EA21 /,'') : indicator.basis
}
