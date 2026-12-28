import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { validPeriod } from '../../data/store.ts'
import { indexIndicators } from './indices.ts'
import { checkId, details, gold, ismSeries, move, supplementalSeries, wtiFeb, type WindSeries as Series } from './windCatalog.ts'
import type { Check, CheckDay, Outcome, Receipt } from './types.ts'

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

const groups: Record<string, Series[]> = {
  market, equity, cn: equity.filter(([id]) => indexIndicators.some(i => i.id === id)),
  metals: [[checkId(gold), gold.symbol, gold.name, gold.source, gold.unit], ...market.filter(([id]) => id === 'metals.copper')],
  ism: ismSeries,
  supplement: supplementalSeries,
  credit: supplementalSeries.filter(([id]) => details.get(id)?.basis === 'credit'),
  shipping: supplementalSeries.filter(([id]) => details.get(id)?.basis === 'shipping'),
  commodities: supplementalSeries.filter(([id]) => ['active','continuous'].includes(details.get(id)!.basis)),
}
const requestedSeries = (group?: string) => group === undefined ? [...market, ...overseas] : groups[group]
export const windSeriesCount = (action: string, group?: string) => action === 'edb' ? requestedSeries(group).length : 1
export const monthEnd = (day: string) => new Date(Date.parse(day) + 86400000).getUTCDate() === 1
type LocalClose = (metric: string, period: string) => { id: number, value: number } | undefined
// Only for the two local indices. Preserve every strict mismatch.
const twoDecimals = new Intl.NumberFormat('en-US', {
  useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 2, roundingMode: 'halfExpand',
})

function comparisonNote(points: CheckDay[]) {
  if (points.some(p => p.comparison === 'different' && !p.sameAtTwoDecimals)) return 'sample_differs_from_local_closes'
  if (points.some(p => p.comparison === 'missing_vendor')) return 'wind_closes_incomplete'
  if (points.some(p => p.comparison === 'missing_local')) return 'local_closes_incomplete'
  if (points.some(p => p.comparison === 'different')) return 'sample_matches_at_two_decimals'
  return 'sample_equals_local_closes'
}

function compareCloses(metric: string, start: string, end: string, reference: LocalClose,
  values: Map<string, number>) {
  const points: CheckDay[] = []
  for (let t = Date.parse(start); t <= Date.parse(end); t += 86400000) {
    const day = new Date(t).toISOString().slice(0,10)
    const local = reference(metric,day)
    const value = values.get(day)
    if (local) {
      const comparison = value === undefined ? 'missing_vendor' : local.value === value ? 'equal' : 'different'
      const point: CheckDay = { day, comparison, referenceId: local.id }
      if (value !== undefined && comparison === 'different') {
        point.sameAtTwoDecimals = twoDecimals.format(local.value) === twoDecimals.format(value)
      }
      points.push(point)
    } else if (value !== undefined) points.push({ day, comparison: 'missing_local' })
  }
  return points
}

function noteFor(metric: string, unit: string | null) {
  if (ismSeries.some(([id]) => id === metric)) return 'survey_unit_and_vintage_unverified'
  const detail = details.get(metric)
  if (detail) return detail.note
  return unit === null ? 'unit_and_time_unverified' :
    metric === 'metals.copper' ? 'cash_settlement_time_unverified' : 'close_time_unverified'
}

export function validWindCheck(c: Check, group?: string, action = 'edb') {
  if (action === 'settlement') return group === 'clg27' && c.metric === wtiFeb.metric && c.symbol === wtiFeb.symbol &&
    c.note === wtiFeb.note && c.kind === 'settlement' && c.delay === 'unknown' && !!c.points
  if (action === 'move') return group === undefined && c.metric === checkId(move) && c.symbol === move.symbol &&
    c.note === move.note && c.kind === 'series' && c.delay === 'unknown' && !!c.points
  if (group !== undefined && !Object.hasOwn(groups,group)) return false
  const entry = requestedSeries(group).find(([metric, code]) => c.metric === metric && c.symbol === code)
  if (!entry || c.kind !== 'series' || c.delay !== 'unknown' ||
    ((group === 'cn' || group === 'metals' || group === 'ism' || details.has(c.metric)) && !c.points)) return false
  if (group === 'ism' && c.points?.some(p => !monthEnd(p.day))) return false
  const local = indexIndicators.some(i => i.id === c.metric)
  if (c.points?.some(p => p.comparison !== undefined)) {
    // Earlier receipts retained strict differences even when rounded diagnostics matched.
    const priorStrict = c.note === 'sample_differs_from_local_closes' && c.points.some(p => p.comparison === 'different')
    return local && c.points.every(p => p.comparison !== undefined) && (priorStrict || c.note === comparisonNote(c.points))
  }
  if (local && !c.points && ['sample_equals_local_closes','sample_differs_from_local_closes','local_closes_incomplete']
    .includes(c.note ?? '')) return true
  return c.note === noteFor(c.metric, entry[4])
}

export function validWind(args: string[]) {
  return args[0] === 'edb' && args[3] === 'cn' && validWindAction(args)
}

// Old receipts must remain verifiable even for groups no longer collected.
export function validWindAction(args: string[]) {
  const [action, start, end, group] = args
  if (![start, end].every(s => validPeriod(s) && s.length === 10) || start > end ||
    end >= new Date().toISOString().slice(0, 10)) return false
  const span = (Date.parse(end) - Date.parse(start)) / 86400000
  if (action === 'edb' && group === 'ism') return args.length === 4 && monthEnd(start) && monthEnd(end) && span <= 31
  if (span > 6) return false
  if (action === 'settlement') return args.length === 4 && group === 'clg27' &&
    start >= '2026-12-01' && end <= '2027-01-20'
  return (action === 'edb' && (args.length === 3 || (args.length === 4 && Object.hasOwn(groups,group))))
    || (action === 'move' && args.length === 3)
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

function inspectTrend(data: Row, start: string, end: string, settlement: boolean): Pick<Receipt, 'outcome' | 'checks'> {
  const item = settlement ? wtiFeb : move
  if (data.windCode !== item.symbol || data.securityName !== item.name || data.hasMore !== false ||
    (settlement && (data.tradeCurrency !== wtiFeb.currency || data.startDate !== start || data.endDate !== end)) ||
    !object(data.series) || !Array.isArray(data.dates)) return { outcome: 'invalid' }
  const values = data.series[settlement ? wtiFeb.field : '收盘价(元)']
  if (!Array.isArray(values) || values.length !== data.dates.length || values.length > 8) return { outcome: 'invalid' }
  const seen = new Set<string>()
  for (const [i, stamp] of data.dates.entries()) {
    if (typeof stamp !== 'string' || !/^\d{8}$/.test(stamp)) return { outcome: 'invalid' }
    const day = stamp.slice(0,4) + '-' + stamp.slice(4,6) + '-' + stamp.slice(6)
    if (!validPeriod(day) || day > end || seen.has(day)) return { outcome: 'invalid' }
    // A non-trading start can cause the trend tool to prepend a prior bar.
    if (day < start) continue
    const raw = values[i]
    const n = typeof raw === 'string' && /^-?\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : raw
    if (!Number.isFinite(n) || (!settlement && n <= 0)) return { outcome: 'invalid' }
    seen.add(day)
  }
  if (!seen.size) return { outcome: 'empty' }
  const days = [...seen].sort()
  return { outcome: 'ok', checks: [{ metric: settlement ? wtiFeb.metric : checkId(move), symbol: item.symbol,
    kind: settlement ? 'settlement' : 'series',
    count: days.length, first: days[0], last: days.at(-1), delay: 'unknown', note: item.note,
    points: days.map(day => ({day})) }] }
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
    const detail = details.get(metric)
    const monthly = requested === ismSeries
    // Keep zero/negative energy settlements distinct from absent or non-numeric cells.
    const signed = detail?.basis === 'credit' || detail?.target.startsWith('oil.') || detail?.target === 'gas.ttf'
    if (meta.name !== name || meta.source !== source || meta.freq !== (monthly ? '月' : detail?.frequency ?? '日') || (meta.unit ?? null) !== unit
      || (detail?.currency && meta.currency !== detail.currency)
      || (metric === 'metals.copper' && meta.currency !== '美元')
      || !Array.isArray(date) || !Array.isArray(value) || date.length !== value.length || date.length > 7
      || !value.every(n => Number.isFinite(n) && (monthly ? n >= 0 && n <= 100 : signed || n > 0))
      || !date.every(s => typeof s === 'string' && /^\d{8}$/.test(s)) || new Set(date).size !== date.length) {
      invalid = true
      continue
    }
    const days = date.map(s => s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6))
    if (days.some(day => !validPeriod(day) || day < start || day > end || (monthly && !monthEnd(day)))) {
      invalid = true
      continue
    }
    let points: CheckDay[]
    let note = noteFor(metric,unit)
    if (reference && indexIndicators.some(i => i.id === metric)) {
      // Include each locally known close, even when the supplier dropped a
      // date. Keep only the comparison and pinned local version, never prices.
      points = compareCloses(metric,start,end,reference,new Map(days.map((d,i) => [d,value[i]])))
      note = comparisonNote(points)
    } else {
      points = days.toSorted().map(day => ({day}))
    }
    if (!points.length) continue
    days.sort()
    checks.push({ metric, symbol, kind: 'series', count: days.length,
      ...(days.length && { first: days[0], last: days.at(-1) }), delay: 'unknown', note, points })
  }
  // An omitted symbol must not leave an older successful comparison in force.
  if (reference) {
    for (const [metric,symbol] of requested) {
      if (seen.has(symbol) || !indexIndicators.some(i => i.id === metric)) continue
      const points = compareCloses(metric,start,end,reference,new Map())
      if (points.length) checks.push({ metric, symbol, kind: 'series', count: 0, delay: 'unknown',
        note: 'wind_closes_incomplete', points })
    }
  }
  if (!checks.length) return { outcome: invalid ? 'invalid' : 'empty' }
  const incomplete = (requested === ismSeries && checks.some(c => c.first !== start || c.last !== end)) ||
    checks.some(c => c.points?.some(p => p.comparison && p.comparison !== 'equal' &&
    !(p.comparison === 'different' && p.sameAtTwoDecimals === true)))
  return { outcome: checks.length === requested.length && !incomplete ? 'ok' : 'partial', checks }
}

type Reference = (metric: string, period: string, asOf: string) => ReturnType<LocalClose>

export async function readWind(args: string[], run: Run = runCli, reference?: Reference): Promise<Receipt> {
  if (!validWind(args)) return { provider: 'wind', action: 'invalid', receivedAt: new Date().toISOString(),
    outcome: 'invalid', calls: 0 }
  return windReceipt(args, run, reference)
}

export async function windReceipt(args: string[], run: Run,
  reference?: Reference): Promise<Receipt> {
  const valid = validWindAction(args)
  const action = valid ? args.join(':') : 'invalid'
  const receipt = (outcome: Outcome, calls = 1): Receipt => ({
    provider: 'wind', action, receivedAt: new Date().toISOString(), outcome, calls,
  })
  if (!valid) return receipt('invalid', 0)
  const [method, startDate, endDate, group] = args
  const requested = method === 'edb' ? requestedSeries(group) : []
  const tool = method === 'edb' ? 'economic_get_indicator_series' : 'securities_get_trend'
  const params = method === 'edb' ? { metricCodes: requested.map(([, code]) => code), startDate, endDate }
    : { windCode: method === 'move' ? move.symbol : wtiFeb.symbol, startDate, endDate }
  try {
    const result = await run(['scripts/cli.mjs', 'call', tool, JSON.stringify(params)])
    if (result.code === 'ENOENT' || result.code === 'EACCES') return receipt('unavailable', 0)
    if (result.killed || result.code === 'ETIMEDOUT') return receipt('timeout')
    let data: unknown
    try { data = JSON.parse(result.stdout) } catch { return receipt(result.code === 0 ? 'invalid' : 'failed') }
    if (!object(data)) return receipt('invalid')
    if (result.code !== 0 || data.ok === false || data.isError || data.error || data.code != null || data.errorCode != null
      || (data.status != null && data.status !== 200)) return receipt(failure(data))
    // Use the same cutoff as the archive, including any local edition that
    // arrived while the vendor call was in flight.
    const captured = receipt('ok')
    const lookup: LocalClose | undefined = reference && ((id,day) => reference(id,day,captured.receivedAt))
    return { ...captured, ...(method === 'edb' ? inspect(data.metrics, requested, startDate, endDate, lookup)
      : inspectTrend(data, startDate, endDate, method === 'settlement')) }
  } catch {
    return receipt('failed')
  }
}
