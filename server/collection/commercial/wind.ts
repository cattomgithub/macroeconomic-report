import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { validPeriod } from '../../data/store.ts'
import { indexIndicators } from './indices.ts'
import type { Check, Outcome, Receipt } from './types.ts'

// Only the installed official Wind Alice CLI handles authentication. This
// adapter has no discovery, arbitrary-code lookup, pagination or retry path.
type Run = (args: string[]) => Promise<{ stdout: string, code: number | string, killed?: boolean }>
const runCli: Run = args => new Promise(resolve => {
  const home = homedir()
  const child = execFile(process.execPath, args, {
    cwd: join(home, '.codex/skills/wind-mcp-skill'),
    env: { HOME: home, PATH: process.env.PATH, LANG: 'en_US.UTF-8',
      WIND_SKILL_AUTO_UPDATE: '0', WIND_CALL_TIMEOUT_MS: '20000' },
    encoding: 'utf8', timeout: 25000, killSignal: 'SIGKILL', maxBuffer: 128 * 1024,
  }, (error, stdout) => resolve({ stdout, code: error ? error.code ?? -1 : 0, killed: error?.killed }))
  child.stdin?.end()
})

// EDB metadata observed on 2026-12-28. An absent unit is checked as such.
// It gives no authority to convert the series or infer a valuation time.
type Series = [metric: string, symbol: string, name: string, source: string, unit: string | null]
const market: Series[] = [
  ['vol.vix', 'G0003892', '标准普尔500波动率指数(VIX)', '芝加哥期权交易所', null],
  ['fx.dxy', 'M0000271', '美元指数', '行情', '1973年3月=100'],
  ['fx.usdcnh', 'M0290205', '即期汇率:美元兑离岸人民币(USDCNH)', '洲际交易所', null],
  ['metals.copper', 'S0029751', '现货结算价:LME铜', '伦敦金属交易所', '美元/吨'],
]
const overseas: Series[] = [
  ['equity.sp500', 'G0001672', '美国:标准普尔500指数', '标准普尔', '点'],
  ['equity.nasdaq', 'G0001677', '美国:纳斯达克综合指数', '纳斯达克交易所', '点'],
  ['equity.hsi', 'G0001693', '恒生指数', '恒生指数有限公司', '点'],
  ['equity.eurostoxx50', 'N6784178', '欧元区STOXX50价格指数(欧元)', '斯托克', '点'],
  ['equity.nikkei225', 'G0001665', '东京日经225指数', '东京证券交易所', '点'],
  ['equity.topix', 'F8702096', '东证TOPIX股价指数', '东京证券交易所', '点'],
]
const equity: Series[] = [...overseas,
  ['equity.csi300', 'M0020209', '沪深300指数', '上海证券交易所', '点'],
  ['equity.sse', 'M0020188', '上证综合指数', '上海证券交易所', '点'],
]

const comparisonNotes = ['sample_equals_local_closes', 'sample_differs_from_local_closes', 'local_closes_incomplete']
type LocalClose = (metric: string, period: string) => number | undefined

export function validWindCheck(c: Check) {
  return c.kind === 'series' && [...equity, ...market].some(([metric, code]) =>
    c.metric === metric && c.symbol === code) && c.delay === 'unknown' &&
    (['unit_and_time_unverified', 'cash_settlement_time_unverified', 'close_time_unverified'].includes(c.note ?? '') ||
      (indexIndicators.some(i => i.id === c.metric) && comparisonNotes.includes(c.note ?? '')))
}

export function validWind(args: string[]) {
  const [action, start, end, group] = args
  return action === 'edb' && (args.length === 3 || (args.length === 4 && ['market', 'equity'].includes(group)))
    && [start, end].every(s => validPeriod(s) && s.length === 10) && start <= end
    && end < new Date().toISOString().slice(0, 10) && Date.parse(end) - Date.parse(start) <= 6 * 86400000
}

type Row = Record<string, unknown>
const object = (x: unknown): x is Row => !!x && typeof x === 'object' && !Array.isArray(x)

function failure(row: Row): Outcome {
  const reason = [row.code, row.status, row.errorCode, row.message].filter(x =>
    typeof x === 'number' || typeof x === 'string').join(' ')
  if (/\b401\b|AUTH_ERROR/i.test(reason)) return 'auth'
  if (/\b403\b|PERMISSION_DENIED|无权限|没有权限|权限不足|未开通|积分不足|积分耗尽/i.test(reason)) return 'permission'
  if (/daily_limited|日限额|每日.*上限/i.test(reason)) return 'daily_limited'
  if (/\b429\b|RATE_LIMIT|限流|过于频繁|额度用尽/i.test(reason)) return 'rate_limited'
  if (row.code === 'TIMEOUT') return 'timeout'
  if (row.code === 'NETWORK_ERROR' || row.code === 'SERVICE_ERROR') return 'unavailable'
  return 'failed'
}

function inspect(metrics: unknown, requested: Series[], start: string, end: string, reference?: LocalClose):
    Pick<Receipt, 'outcome' | 'checks'> {
  if (!Array.isArray(metrics) || metrics.length > requested.length) return { outcome: 'invalid' }
  const checks: Check[] = []
  const seen = new Set<string>()
  let invalid = false
  for (const row of metrics) {
    const meta = row?.meta
    const entry = requested.find(([, code]) => code === meta?.code)
    if (!entry || seen.has(entry[1])) return { outcome: 'invalid' }
    const [metric, symbol, name, source, unit] = entry
    seen.add(symbol)
    const { date, value } = row
    if (meta.name !== name || meta.source !== source || meta.freq !== '日' || (meta.unit ?? null) !== unit
      || (metric === 'metals.copper' && meta.currency !== '美元')
      || !Array.isArray(date) || !Array.isArray(value) || date.length !== value.length || date.length > 7
      || !value.every(n => Number.isFinite(n) && n > 0)
      || !date.every(s => typeof s === 'string' && /^\d{8}$/.test(s)) || new Set(date).size !== date.length) {
      invalid = true
      continue
    }
    if (!date.length) continue
    const days = date.map(s => s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6))
    if (days.some(day => !validPeriod(day) || day < start || day > end)) {
      invalid = true
      continue
    }
    let note = unit === null ? 'unit_and_time_unverified' :
      metric === 'metals.copper' ? 'cash_settlement_time_unverified' : 'close_time_unverified'
    // Compare in vendor order before sorting dates. A difference (including rounding)
    // calls for review. Never replace a local close, or infer simultaneous valuation.
    if (reference && indexIndicators.some(i => i.id === metric)) {
      const local = days.map(d => reference(metric,d))
      const different = local.some((n,i) => n !== undefined && n !== value[i])
      note = different ? 'sample_differs_from_local_closes' :
        local.includes(undefined) ? 'local_closes_incomplete' : 'sample_equals_local_closes'
    }
    days.sort()
    checks.push({ metric, symbol, kind: 'series', count: days.length, first: days[0], last: days.at(-1), delay: 'unknown', note })
  }
  if (!checks.length) return { outcome: invalid ? 'invalid' : 'empty' }
  const conflict = checks.some(c => c.note === 'sample_differs_from_local_closes')
  return { outcome: checks.length === requested.length && !conflict ? 'ok' : 'partial', checks }
}

export async function readWind(args: string[], run: Run = runCli, reference?: LocalClose): Promise<Receipt> {
  const valid = validWind(args)
  const action = valid ? args.join(':') : 'invalid'
  const receipt = (outcome: Outcome, calls = 1): Receipt => ({
    provider: 'wind', action, receivedAt: new Date().toISOString(), outcome, calls,
  })
  if (!valid) return receipt('invalid', 0)
  const [, startDate, endDate, group] = args
  const requested = group === 'equity' ? equity : group === 'market' ? market : [...market, ...overseas]
  const params = { metricCodes: requested.map(([, code]) => code), startDate, endDate }
  try {
    const result = await run(['scripts/cli.mjs', 'call', 'economic_get_indicator_series', JSON.stringify(params)])
    if (result.code === 'ENOENT' || result.code === 'EACCES') return receipt('unavailable', 0)
    if (result.killed || result.code === 'ETIMEDOUT') return receipt('timeout')
    let data: unknown
    try { data = JSON.parse(result.stdout) } catch { return receipt(result.code === 0 ? 'invalid' : 'failed') }
    if (!object(data)) return receipt('invalid')
    if (result.code !== 0 || data.ok === false || data.isError || data.error || data.code != null || data.errorCode != null
      || (data.status != null && data.status !== 200)) return receipt(failure(data))
    return { ...receipt('ok'), ...inspect(data.metrics, requested, startDate, endDate, reference) }
  } catch {
    return receipt('failed')
  }
}
