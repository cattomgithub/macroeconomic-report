// One opt-in EDB comparison. The installed official CLI alone handles credentials.
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const metric = 'M0017126'
const query = { metricCodes: [metric], startDate: '2026-02-01', endDate: '2026-03-31' }
// NBS March 2026 release, Table 1. EDB's updateDate is not a publication timestamp.
const expected = new Map([['20260228', 49.0], ['20260331', 50.4]])

function compare(metrics) {
  if (!Array.isArray(metrics) || metrics.length !== 1) return { result: 'unexpected_format' }
  const { meta, date, value } = metrics[0] ?? {}
  if (meta?.code !== metric || meta.source !== '国家统计局' || meta.name !== '中国:制造业PMI' ||
      meta.unit !== '%' || meta.freq !== '月') return { result: 'metadata_mismatch' }
  if (!Array.isArray(date) || !Array.isArray(value) || date.length !== expected.size ||
      value.length !== date.length || new Set(date).size !== expected.size || !date.every(d => expected.has(d)) ||
      !value.every(Number.isFinite)) return { result: 'invalid_observations' }
  const matched = date.filter((d, i) => value[i] === expected.get(d)).length
  return { result: matched === expected.size ? 'matched' : 'difference', matched, checked: expected.size }
}

function summarize({ error, status, stdout }, select) {
  if (error?.code === 'ETIMEDOUT') return { result: 'timeout' }
  if (error?.code === 'ENOENT') return { result: 'cli_unavailable' }
  if (error) return { result: 'cli_error' }
  let data
  try { data = JSON.parse(stdout) } catch {
    return { result: status === 0 ? 'unexpected_format' : 'cli_error' }
  }
  if (status === 0 && data?.ok !== false && !data?.error && data?.code == null) return select(data?.metrics)
  // Never echo message, api_key, raw HTTP body, stderr or unrecognized error codes.
  if (data?.status === 429) return { result: 'rate_limited' }
  switch (data?.code) {
    case 'AUTH_ERROR': return { result: 'auth' }
    case 'PERMISSION_DENIED': return { result: 'permission' }
    case 'TIMEOUT': return { result: 'timeout' }
    case 'NETWORK_ERROR': return { result: 'network_error' }
    case 'SERVICE_ERROR': return { result: 'service_error' }
    case 'TOOL_ERROR': return { result: 'tool_error' }
    default: return { result: 'cli_error' }
  }
}

function readSeries(parameters, select, run) {
  const start = performance.now()
  let summary
  try {
    const home = homedir()
    summary = summarize(run(process.execPath, ['scripts/cli.mjs', 'call', 'economic_get_indicator_series', JSON.stringify(parameters)], {
      cwd: join(home, '.codex/skills/wind-mcp-skill'),
      env: { HOME: home, PATH: process.env.PATH, LANG: 'en_US.UTF-8', WIND_SKILL_AUTO_UPDATE: '0', WIND_CALL_TIMEOUT_MS: '20000' },
      stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', maxBuffer: 128 * 1024, timeout: 25000, killSignal: 'SIGKILL',
    }), select)
  } catch { summary = { result: 'cli_error' } }
  return { source: 'Wind Alice 万得金融数据服务', receivedAt: new Date().toISOString(),
    ms: Math.round(performance.now() - start), confirmsFirstRelease: false, consensus: null, ...summary }
}

export function probe(args = [], run = spawnSync) {
  if (args.length !== 1 || args[0] !== '--personal-study') return { result: 'usage' }
  return { event: 'CN-PMI', period: '2026-03', previousPeriod: '2026-02', metric, ...readSeries(query, compare, run) }
}

const predictions = [
  ['M0331594', '万得一致预测:中国:制造业PMI', '%', 'value'],
  ['M0341791', '万得一致预测:中国:制造业PMI:最大值', '%', 'max'],
  ['M0341809', '万得一致预测:中国:制造业PMI:最小值', '%', 'min'],
  ['M0341845', '预测机构家数:中国:制造业PMI', '家', 'institutions'],
]

export const windSeries = Object.fromEntries(predictions.map(([id, , , key]) => [key, id]))

export function validPmiPanel({ institutions, min, max, value }) {
  return Number.isSafeInteger(institutions) && institutions > 0 &&
    [min, value, max].every(Number.isFinite) && 0 <= min && min <= value && value <= max && max <= 100 &&
    (institutions > 1 || min === max)
}

// The reference month comes from the calendar row. A delayed release can be in a different month.
export function pmiPanel(period, run = spawnSync) {
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(period)) return { result: 'usage' }
  const endDate = new Date(Date.UTC(+period.slice(0, 4), +period.slice(5), 0)).toISOString().slice(0, 10)
  const stamp = endDate.replaceAll('-', '')
  const parameters = { metricCodes: predictions.map(p => p[0]), startDate: period + '-01', endDate }
  return readSeries(parameters, metrics => {
    if (!Array.isArray(metrics) || metrics.length !== predictions.length) return { result: 'incomplete_panel' }
    const values = {}, updateDates = {}
    for (const [code, name, unit, field] of predictions) {
      const row = metrics.find(m => m?.meta?.code === code)
      if (!row || row.meta.source !== 'Wind' || row.meta.name !== name || row.meta.unit !== unit ||
          row.meta.freq !== '月') return { result: 'metadata_mismatch' }
      if (!Array.isArray(row.date) || row.date.length !== 1 || row.date[0] !== stamp ||
          !Array.isArray(row.value) || row.value.length !== 1 || !Number.isFinite(row.value[0])) {
        return { result: 'incomplete_panel' }
      }
      values[field] = row.value[0]
      updateDates[code] = /^20\d{6}$/.test(row.meta.updateDate) ? row.meta.updateDate : null
    }
    if (!validPmiPanel(values)) return { result: 'invalid_panel' }
    return { result: 'panel_observed', period, ...values, updateDates, surveyCutoff: null, constituentsVerified: false }
  }, run)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const row = probe(process.argv.slice(2))
  if (row.result === 'usage') {
    console.error('Usage: node scripts/phase-1/wind.mjs --personal-study')
    process.exitCode = 2
  } else {
    console.log(JSON.stringify(row))
    if (row.result !== 'matched') process.exitCode = 1
  }
}
