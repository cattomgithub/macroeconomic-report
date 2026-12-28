// Runs inside the signed-in user's ephemeral Aqua session. Only the receipt crosses SSH.
import { pathToFileURL } from 'node:url'
import { payload, readQuote } from '../phase-1/futunn.mjs'

const assets = {
  'equity.hsi': ['HK.800000', 'Asia/Hong_Kong'],
  'equity.sse': ['SH.000001', 'Asia/Shanghai'],
  'equity.csi300': ['SH.000300', 'Asia/Shanghai'],
  'equity.sp500': ['US..SPX', 'America/New_York'],
  'equity.nasdaq': ['US..IXIC', 'America/New_York'],
  'vol.vix': ['US..VIX', 'America/New_York'],
  'equity.nikkei225': ['JP..N225', 'Asia/Tokyo'],
  'equity.topix': ['JP..TOPIX', 'Asia/Tokyo'],
  // No verified FX session cutoff or local K-line timezone. Only state/snapshot.
  'fx.usdcnh': ['FX.USDCNH', null],
}
const markets = { us_index: 'US', jp_nikkei_index: 'JP', global_index: 'GI' }
export const symbols = Object.freeze({
  ...Object.fromEntries(Object.entries(assets).map(([metric, [symbol]]) => [metric, symbol])),
  ...Object.fromEntries(Object.entries(markets).map(([key, market]) => ['futu.' + key, market])),
})
const states = new Set(['AUCTION', 'MAAUCTION', 'WAITING_OPEN', 'MORNING', 'REST', 'AFTERNOON', 'CLOSED', 'PRE_MARKET_BEGIN',
  'PRE_MARKET_END', 'AFTER_HOURS_BEGIN', 'AFTER_HOURS_END', 'FUTU_SWITCH_DATE', 'HK_CAS', 'CLOSE_AUCTION',
  'STIB_AFTER_HOURS_WAIT', 'STIB_AFTER_HOURS_BEGIN', 'STIB_AFTER_HOURS_END',
  'NIGHT_OPEN', 'NIGHT_END', 'FUTURE_DAY_OPEN', 'FUTURE_DAY_BREAK', 'FUTURE_DAY_CLOSE', 'FUTURE_DAY_WAIT_OPEN',
  'FUTURE_NIGHT_WAIT', 'FUTURE_AFTERNOON', 'FUTURE_SWITCH_DATE', 'FUTURE_OPEN', 'FUTURE_BREAK', 'FUTURE_BREAK_OVER', 'FUTURE_CLOSE',
  'AFTERNOON_END', 'OVERNIGHT_BEGIN', 'OVERNIGHT_END', 'OVERNIGHT', 'NIGHT', 'TRADE_AT_LAST', 'TRADE_AUCTION'])
const skippedReasons = ['invalid_symbol', 'unsupported', 'permission_denied']
const levels = ['LV1', 'LV2', 'LV3', 'SF', 'NONE']
export const knownState = (kind, state) => kind === 'permission' ? levels.includes(state) :
  kind === 'state' && states.has(state)
export const dailyLimit = 5
const localDate = (ms, timeZone) => new Intl.DateTimeFormat('sv-SE', { timeZone }).format(ms)
export const marketToday = (metric, ms) => Object.hasOwn(assets, metric) &&
  assets[metric][1] && localDate(ms, assets[metric][1])
const validDay = day => typeof day === 'string' && /^20\d\d-\d\d-\d\d$/.test(day) &&
  Number.isFinite(Date.parse(day)) && new Date(day).toISOString().startsWith(day)
const asDay = n => Number.isInteger(n) ? String(n).replace(/^(20\d\d)(\d\d)(\d\d)$/, '$1-$2-$3') : null
const positive = value => Number.isFinite(value) && value > 0
const observed = (ms, now) => Number.isSafeInteger(ms) && ms >= 1e12 && ms <= now

export function validQuery(kind, metrics) {
  return metrics.every(id => id === 'equity.sse' || id === 'equity.csi300') && validReceiptQuery(kind, metrics)
}

// Retain the symbol and session rules needed to replay historical receipts.
export function validReceiptQuery(kind, metrics) {
  if (kind === 'permission') return metrics.length === 0
  if (!metrics.length || new Set(metrics).size !== metrics.length ||
      !metrics.every(m => typeof m === 'string' && Object.hasOwn(assets, m))) return false
  if (kind === 'daily') return metrics.length === 1 && !!assets[metrics[0]][1]
  return kind === 'state' || kind === 'snapshot'
}

function businessError(body) {
  const code = body?.error?.code
  if (body?.ret_code === -9 || code === 'permission_denied') return 'permission'
  if ([-11, -12, -13].includes(body?.ret_code) || ['quota_unavailable', 'rate_limited'].includes(code)) return 'rate_limited'
  if ([-12006, -12102].includes(body?.ret_code) || code === 'missing_uid') return 'auth'
  if ([-7, -8].includes(body?.ret_code)) return 'unavailable'
  return 'failed'
}

function validate(ok) {
  if (!ok) throw Error('invalid_futu_response')
}

function permission(data, now) {
  if (data.open_api_granted === false) return { outcome: 'permission' }
  validate(data.open_api_granted === true && observed(data.updated_at * 1000, now) &&
    Number.isInteger(data.updated_at) && Array.isArray(data.markets))
  const checks = []
  for (const [key, market] of Object.entries(markets)) {
    const matches = data.markets.filter(m => m.market === market)
    if (!matches.length) continue
    validate(matches.length === 1 && Array.isArray(matches[0].items))
    const rows = matches[0].items.filter(i => i.key === key)
    if (!rows.length) continue
    const [row] = rows
    validate(rows.length === 1 && row.category === 'index' && levels.includes(row.level))
    checks.push({ metric: 'futu.' + key, symbol: market, kind: 'permission', count: 1,
      at: new Date(data.updated_at * 1000).toISOString(), state: row.level, delay: 'unknown', note: 'entitlement_only' })
  }
  const outcome = !checks.length ? 'empty' : checks.length === Object.keys(markets).length ? 'ok' : 'partial'
  return { outcome, checks }
}

function daily(metric, list, now) {
  validate(Array.isArray(list) && list.length <= dailyLimit)
  const [symbol, zone] = assets[metric], today = marketToday(metric, now)
  const dates = []
  let previous = ''
  for (const bar of list) {
    const day = asDay(bar.date)
    validate(bar.code === symbol && validDay(day) && day > previous && day <= today &&
      observed(bar.time_key, now) && localDate(bar.time_key, zone) === day && positive(bar.close_price))
    previous = day
    if (day < today) dates.push(day)
  }
  const note = list.length === dates.length ? 'prior_local_days' : 'current_day_excluded'
  const check = { metric, symbol, kind: 'daily', count: dates.length, delay: 'unknown', note }
  if (!dates.length) return { outcome: 'empty', checks: [check] }
  return { outcome: list.length < dailyLimit ? 'partial' : 'ok',
    checks: [{ ...check, first: dates[0], last: dates.at(-1), points: dates.map(day => ({day})) }] }
}

function batch(kind, metrics, data, skipped, now) {
  const list = kind === 'state' ? data.market_state_list : data.snapshot_list
  validate(Array.isArray(list) && Array.isArray(skipped) && list.length + skipped.length <= metrics.length)
  const requested = new Set(metrics.map(m => assets[m][0]))
  for (const r of [...list, ...skipped]) validate(requested.delete(r.code))
  const checks = metrics.map(metric => {
    const [symbol, zone] = assets[metric]
    const check = { metric, symbol, kind, count: 0, delay: 'unknown' }
    const row = list.find(r => r.code === symbol)
    if (!row) {
      const skip = skipped.find(r => r.code === symbol)
      validate(!skip || skippedReasons.includes(skip.reason))
      return { ...check, note: skip?.reason ?? 'missing' }
    }
    if (kind === 'state') {
      if (row.market_state === 'NONE' || (states.has(row.market_state) && row.time_date == null)) {
        return { ...check, note: 'state_unavailable' }
      }
      const day = asDay(row.time_date)
      validate(states.has(row.market_state) && validDay(day))
      // A session label can be ahead of the local clock overnight.
      // Without an exchange session mapping, leave it unclassified.
      if (zone && day > localDate(now, zone)) return { ...check, note: 'state_unavailable' }
      return { ...check, count: 1, state: row.market_state, first: day, last: day, note: 'market_only' }
    }
    if (row.update_time === 0) return { ...check, note: 'no_update' }
    const ms = row.update_time
    validate(observed(ms, now) && positive(row.last_price) && !row.equity_valid && !row.trust_valid &&
      !row.option_valid && !row.wrt_valid && !row.future_valid)
    const day = row.data_date == null || row.data_date === '' ? zone && localDate(ms, zone) : row.data_date
    if (day !== null) validate(validDay(day) && (zone ? localDate(ms, zone) === day :
      day >= localDate(ms - 12 * 3600000, 'UTC') && day <= localDate(ms + 14 * 3600000, 'UTC')))
    // Do not infer feed latency from a timestamp, a successful call or the account's entitlement.
    const delay = row.is_delay === true ? 'delayed' : row.is_delay === false ? 'realtime' : 'unknown'
    return { ...check, count: 1, at: new Date(ms).toISOString(), ...(day && { first: day, last: day }), delay,
      note: row.suspension === true ? 'suspended' : day ? 'snapshot_only' : 'date_unknown' }
  })
  const outcome = checks.some(c => c.note === 'permission_denied') ? 'permission'
    : checks.every(c => c.count) ? 'ok' : checks.some(c => c.count) ? 'partial' : 'empty'
  return { outcome, checks }
}

export async function probeQuote(kind, metrics, invoke = readQuote, now = Date.now) {
  if (!validQuery(kind, metrics)) throw Error('invalid_futu_query')
  return quoteReceipt(kind, metrics, invoke, now)
}

export async function quoteReceipt(kind, metrics, invoke, now = Date.now) {
  if (!validReceiptQuery(kind, metrics)) throw Error('invalid_futu_query')
  const codes = metrics.map(m => assets[m][0])
  const args = kind === 'permission' ? {} : kind === 'daily' ? { symbol: codes[0], ktype: 2, autype: 0, num: dailyLimit }
    : { code_list: codes }
  const base = { provider: 'futu', action: metrics.length === 1 ? kind + ':' + metrics[0] : kind }
  let result
  try { result = await invoke(kind, args) } catch {
    return { ...base, receivedAt: new Date(now()).toISOString(), calls: 1, outcome: 'unavailable' }
  }
  const ms = now(), receivedAt = new Date(ms).toISOString()
  if (result?.stopped) return { ...base, receivedAt, calls: 0, outcome: result.stopped === 'auth' ? 'auth' : 'unavailable' }
  const receipt = { ...base, receivedAt, calls: 1 }
  try {
    const reply = result?.reply
    if (reply?.error) return { ...receipt, outcome: businessError(reply) }
    const data = payload(reply)
    let body = reply?.structuredContent
    if (!body && reply?.content?.length === 1) body = JSON.parse(reply.content[0].text)
    if (!data) return { ...receipt, outcome: businessError(body) }
    const denied = [body.skipped, data.skipped].some(items => Array.isArray(items) &&
      items.some(s => s?.reason === 'permission_denied' && codes.includes(s.code)))
    const skipped = body.skipped ?? data.skipped ?? []
    if (denied && kind !== 'snapshot') return { ...receipt, outcome: 'permission' }
    let summary
    try {
      validate(kind === 'snapshot' || (Array.isArray(skipped) && !skipped.length))
      summary = kind === 'permission' ? permission(data, ms) : kind === 'daily'
        ? daily(metrics[0], data.kline_list, ms) : batch(kind, metrics, data, skipped, ms)
    } catch {
      return { ...receipt, outcome: denied ? 'permission' : 'invalid' }
    }
    if (denied && summary.outcome !== 'permission') return { ...receipt, outcome: 'permission' }
    return { ...receipt, ...summary }
  } catch { return { ...receipt, outcome: 'invalid' } }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , kind, names] = process.argv
  const metrics = names == null ? [] : names.split(',')
  if (process.argv.length > 4 || !validQuery(kind, metrics)) process.exit(2)
  console.log(JSON.stringify(await probeQuote(kind, metrics)))
}
