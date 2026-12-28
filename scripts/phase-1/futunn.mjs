// Direct MCP transport only. No model turn, trading, account tools, or token access.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { pathToFileURL } from 'node:url'

const symbol = 'HK.00700'
const probes = [
  ['quote_market_state', { code_list: [symbol] }],
  ['quote_cur_kline', { symbol, ktype: 1, num: 2, autype: 0 }],
  ['quote_economic_calendar_search', { keyword: 'CPI', search_type: 1, limit: 5 }],
]
const pmiProbe = [probes[2][0], { keyword: 'PMI', search_type: 1, limit: 30 }]
const windowProbes = [probes[0], ['quote_market_snapshot', { code_list: [symbol] }], probes[1]]
const calendarTools = [probes[2][0], 'quote_economic_calendar_hot', 'quote_macro_indicator_history']
const selections = {
  futunn: probes,
  'futunn-auth': [probes[0]],
  'futunn-market': probes.slice(0, 2),
  'futunn-pmi': [pmiProbe],
  'futunn-pmi-study': [pmiProbe],
  'futunn-window': windowProbes,
}
// NBS 2026 release calendar. A match is a candidate, never evidence of the actual release time.
const pmiScheduled = Date.parse('2026-12-31T09:30:00+08:00')

export function payload(response) {
  if (!response || response.isError || response.error) return null
  let body = response.structuredContent
  if (!body && response.content?.length === 1) {
    try { body = JSON.parse(response.content[0].text) } catch { return null }
  }
  return body?.ret_code === 0 && !body.error && body.data && typeof body.data === 'object' ? body.data : null
}

const hkDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Hong_Kong' })
const dateCode = ms => Number(hkDate.format(ms).replaceAll('-', ''))
const invalid = () => ({ result: 'check_manually' })
const minuteHK = ms => (Math.floor(ms / 60000) + 8 * 60) % 1440

export function readMarket(data) {
  const rows = data.market_state_list
  if (!Array.isArray(rows) || rows.length !== 1 || rows[0]?.code !== symbol) return null
  const row = rows[0]
  return ['MORNING', 'AFTERNOON', 'REST', 'CLOSED'].includes(row.market_state) ? row : null
}

function sessionAt(state, first, receivedAt) {
  if (['CLOSED', 'REST'].includes(state.market_state)) return 'outside_session'
  // Only compare bars and a receipt in one continuous HK trading section. Do not measure overnight gaps.
  const continuous = state.market_state === 'MORNING'
    ? minuteHK(first) >= 9 * 60 + 30 && minuteHK(receivedAt) < 12 * 60
    : state.market_state === 'AFTERNOON' && minuteHK(first) >= 13 * 60 && minuteHK(receivedAt) < 16 * 60
  const sameSection = continuous && state.time_date === dateCode(receivedAt) &&
    dateCode(first) === state.time_date && Array.isArray(state.trade_section) && state.trade_section.some(s =>
      Number.isSafeInteger(s?.begin_timestamp) && s.begin_timestamp >= 1e9 &&
      Number.isSafeInteger(s.end_timestamp) && s.end_timestamp < 1e10 &&
      s.begin_timestamp * 1000 <= first && receivedAt < s.end_timestamp * 1000 &&
      dateCode(s.begin_timestamp * 1000) === state.time_date && dateCode(s.end_timestamp * 1000) === state.time_date)
  return sameSection ? 'in_session' : 'unmatched_session'
}

export function observeSnapshot(state, data, receivedAt) {
  const rows = data?.snapshot_list
  if (!Number.isSafeInteger(receivedAt) || state?.code !== symbol || !Array.isArray(rows) ||
      rows.length !== 1 || rows[0]?.code !== symbol) return invalid()
  const t = rows[0].update_time
  if (!Number.isSafeInteger(t) || t < 1e12 || t > receivedAt) return invalid()
  const window = sessionAt(state, t, receivedAt)
  return { result: window === 'unmatched_session' ? 'check_manually' : 'snapshot_observed',
    window, updatedAt: new Date(t).toISOString(), snapshotAgeMs: window === 'in_session' ? receivedAt - t : null,
    feedDelayVerified: false }
}

export function observeBars(state, data, receivedAt) {
  const bars = data?.kline_list
  if (!Number.isSafeInteger(receivedAt) || state?.code !== symbol || !Array.isArray(bars) || bars.length !== 2 || !bars.every(b =>
    b?.code === symbol && Number.isSafeInteger(b.time_key) && b.time_key >= 1e12 &&
    b.time_key <= receivedAt && b.time_key % 60000 === 0 && b.date === dateCode(b.time_key) &&
    Number.isFinite(b.close_price))) return invalid()
  const [first, last] = bars.map(b => b.time_key)
  if (last - first !== 60000 || bars[0].date !== bars[1].date) return invalid()
  const window = sessionAt(state, first, receivedAt)
  return { result: window === 'unmatched_session' ? 'check_manually' : 'bars_observed',
    window, times: [first, last].map(t => new Date(t).toISOString()),
    lastBarAgeMs: window === 'in_session' ? receivedAt - last : null, feedDelayVerified: false }
}

const numeric = x => (typeof x === 'number' && Number.isFinite(x)) ||
  (typeof x === 'string' && /^[+-]?\d+(?:\.\d+)?%?$/.test(x.trim()))
const absent = x => x == null || (typeof x === 'string' && !x.trim())
const provided = x => !absent(x) && !/^(?:-+|N\/A|null)$/i.test(String(x).trim())

// Futu search returns highlighted labels, not EDB IDs. Map only recognized series and adjustments.
const crossQueries = { pmi: 'PMI', cpi: 'CPI', nfp: 'Nonfarm', fomc: 'FOMC' }
const countries = { pmi: '中国', cpi: '美国', nfp: '美国', fomc: '美国' }
const beijing = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' })

function codeFor(kind, row) {
  const title = String(row.event_text ?? '').replace(/<\/?em>/gi, '').replace(/\s+/g, ' ').trim()
    .replace(/^U\.S\. /i, 'US ')
  if (kind === 'pmi') {
    if (!/^(China|CN|CHN|中国|中國)$/i.test(row.country)) return
    if (/^(?:China(?:'s)? )?(?:Official|NBS) Manufacturing PMI$/i.test(title) ||
        /^(?:中国|中國)?(?:官方|国家统计局|國家統計局)(?:制造业|製造業)PMI$/i.test(title)) return 'M0017126'
    return
  }
  if (!/^(United States|US|USA|美国|美國)$/i.test(row.country)) return
  if (kind === 'fomc') {
    if (/^The Federal Reserve's FOMC announces its interest[- ]rate decision\.?$/i.test(title) ||
        /^(?:美国)?美联储(?:FOMC)?公布利率决议$/.test(title)) return 'fomc_decision'
    return
  }
  if (kind === 'nfp') {
    if (/^(?:US )?Seasonally Adjusted Nonfarm Payrolls$/i.test(title) ||
        /^(?:美国|美國)?(?:季调后非农就业人口变动|季調後非農就業人口變動)$/.test(title)) return 'G0000070'
    return
  }
  if (kind !== 'cpi') return
  const mom = title.match(/^(?:US )?Seasonally Adjusted (Core )?CPI Month-(?:over|on)-Month(?: Rate)?$/i)
  if (mom) return mom[1] ? 'G0000034' : 'G0000032'
  const yoy = title.match(/^(?:US )?Unadjusted (Core )?CPI Year-(?:over|on)-Year(?: Rate)?$/i)
  if (yoy) return yoy[1] ? 'G0000029' : 'G0000027'
}

// A display indicator ID and an OpenAPI macro series ID belong to different namespaces.
// Retain only the public series number, never an arbitrary URL or query parameters.
function detailId(raw) {
  if (typeof raw !== 'string' || !URL.canParse(raw)) return null
  const link = new URL(raw)
  const ids = link.searchParams.getAll('indicatorId')
  return link.origin === 'https://news.futunn.com' && !link.username && !link.password &&
    link.pathname === '/new-calendar/detail' && ids.length === 1 && /^[1-9]\d{0,8}$/.test(ids[0]) ? Number(ids[0]) : null
}

const unitNames = new Map([
  ['%', '%'], ['千人', '千人'], ['万人', '万人'], ['萬人', '万人'], ['10,000 people', '万人'],
  ['人', '人'], ['点', '点'], ['百分点', '百分点'],
])

export function projectCalendar(rows, kind, day) {
  if (!Array.isArray(rows) || rows.length > 30 || !Object.hasOwn(crossQueries, kind)) throw Error('invalid_page')
  const observations = []
  for (const r of rows) {
    if (!Number.isSafeInteger(r?.event_time) || r.event_time < 1e9 || r.event_time >= 1e10) throw Error('invalid_time')
    const time = r.event_time * 1000
    if (beijing.format(time) !== day) continue
    const edbIndexCode = codeFor(kind, r)
    if (!edbIndexCode) continue
    if (kind === 'fomc') {
      observations.push({ eventType: edbIndexCode, country: '美国', eventAt: new Date(time).toISOString() })
      continue
    }
    const values = [r.previous, r.predictive, r.announce]
    const units = new Set()
    if (provided(r.unit)) units.add(String(r.unit).trim())
    const [previous, forecast, present] = values.map(x => {
      if (!provided(x)) return null
      if (!numeric(x)) throw Error('invalid_number')
      if (String(x).trim().endsWith('%')) units.add('%')
      const n = Number(String(x).trim().replace(/%$/, ''))
      if (!Number.isFinite(n)) throw Error('invalid_number')
      return n
    })
    const [unit] = units
    const indicatorId = detailId(r.detail_url)
    // An event date is never a substitute for the reporting month, including around New Year.
    const dataDate = /^20\d\d-(0[1-9]|1[0-2])$/.test(r.report_period) ? r.report_period : null
    observations.push({ edbIndexCode, country: countries[kind], eventAt: new Date(time).toISOString(),
      ...(indicatorId ? { indicatorId } : {}),
      ...(provided(r.unit) && (units.size !== 1 || !unitNames.has(unit)) ? { unknownUnit: true } : {}),
      ...(provided(r.report_period) && !dataDate ? { unknownPeriod: true } : {}),
      dataDate, unit: units.size === 1 ? unitNames.get(unit) ?? null : null,
      previous, forecast, present })
  }
  return observations
}

// Use the designated, independently verified macro IDs. Do not borrow a nearby month's reading.
export const macroIds = { M0017126: 1003000042, G0000070: 1003000006, G0000027: 1003000002, G0000029: 1003000001 }

export function matchHistory(row, records) {
  const id = macroIds[row.edbIndexCode]
  if (!id || !Array.isArray(records)) return
  const stamp = new Date(Date.parse(row.eventAt) + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' ')
  const hits = records.filter(r => r?.release_time === stamp)
  if (hits.length !== 1) return
  const [r] = hits
  if (!/^20\d\d-(0[1-9]|1[0-2])-01$/.test(r.data_time) || !['PERCENT', 'VALUE', 'INDEX'].includes(r.unit_type)) return
  const evidence = { indicatorId: id, dataDate: r.data_time.slice(0, 7), unitType: r.unit_type, eventAt: row.eventAt }
  // Only PMI shares a verified point scale with this history feed. Keep its separate forecast visible.
  if (id === 1003000042 && r.unit_type === 'VALUE') {
    for (const [key, x] of [['previous', r.previous_value], ['forecast', r.predict_value], ['present', r.value]]) {
      if (x == null) evidence[key] = null
      else if (!numeric(x) || !(Number(x) >= 0 && Number(x) <= 100)) return
      else evidence[key] = Number(x)
    }
  }
  return evidence
}

// Auxiliary calls are optional. No extra page scan, no retry on a tool or business error.
export async function enrichCalendar(pages, kind, day, call, now = Date.now) {
  const rows = pages.flatMap(p => p.observations)
  if (kind === 'fomc' || !rows.length) return
  const get = async (tool, args) => {
    const data = payload(await call(tool, args))
    if (!Array.isArray(data)) throw Error('unavailable')
    return data
  }
  try {
    if (kind !== 'pmi' && rows.some(r => !r.unit)) {
      const hot = projectCalendar(await get('quote_economic_calendar_hot', {
        date: day.replaceAll('-', ''), limit: 20, timezone: 'Asia/Shanghai',
      }), kind, day)
      const observedAt = new Date(now()).toISOString()
      for (const row of rows) {
        const hits = hot.filter(h => h.edbIndexCode === row.edbIndexCode && h.eventAt === row.eventAt)
        if (hits.length !== 1 || !hits[0].unit) continue
        const [hit] = hits
        if (row.indicatorId && hit.indicatorId && row.indicatorId !== hit.indicatorId) continue
        row.hot = { unit: hit.unit, eventAt: hit.eventAt, observedAt }
      }
    }
    for (const row of rows) {
      if (row.dataDate || !macroIds[row.edbIndexCode]) continue
      const next = new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10)
      const records = await get('quote_macro_indicator_history', {
        indicator_id: macroIds[row.edbIndexCode], time: next, max_count: 3,
      })
      const history = matchHistory(row, records)
      if (history) row.history = { ...history, observedAt: new Date(now()).toISOString() }
    }
  } catch {
    for (const page of pages) page.enrichmentIncomplete = true
  }
}

export async function searchCalendar(kind, day, call, emit, now = Date.now) {
  const seen = new Set()
  let next
  for (let page = 1; page <= 3; page++) {
    const args = { keyword: crossQueries[kind], limit: 30, search_type: kind === 'fomc' ? 3 : 1,
      ...(next ? { next_key: next } : {}) }
    const reply = await call(args)
    const receivedAt = new Date(now()).toISOString()
    const data = payload(reply)
    const observations = projectCalendar(data, kind, day)
    const pagination = reply.structuredContent?.pagination
    const cursor = pagination?.next_key
    const later = data.some(r => beijing.format(r.event_time * 1000) > day)
    const more = !later && data.length && pagination?.has_more === true
    const follow = more && page < 3 && typeof cursor === 'string' && cursor.length > 0 &&
      cursor.length <= 20 && !seen.has(cursor)
    emit({ tool: 'quote_economic_calendar_search', result: 'calendar_observed', receivedAt, page,
      observations, truncated: Boolean(more && !follow) })
    if (!follow) break
    seen.add(cursor)
    next = cursor
  }
}

// Opt-in only. Project a single unannounced official candidate, never raw titles, IDs or arbitrary URLs.
function candidateValues(row) {
  function points(value) {
    if (!numeric(value) || /%/.test(value)) return null
    const n = Number(value)
    return n >= 0 && n <= 100 ? n : null
  }
  const forecast = points(row.predictive), previous = points(row.previous)
  if (forecast === null || previous === null) return null
  return { forecast, previous, provider: 'futunn', eventAt: new Date(pmiScheduled).toISOString(),
    status: 'provider_forecast_only', surveyVerified: false }
}

export function observeCalendar(rows, receivedAt, pmi = false, personalStudy = false) {
  if (!Number.isSafeInteger(receivedAt) || !Array.isArray(rows) || !rows.length || rows.length > (pmi ? 30 : 5) ||
      !rows.every(r => Number.isSafeInteger(r?.event_time) && r.event_time >= 1e9 && r.event_time < 1e10)) {
    return invalid()
  }
  // Do not combine fields across events, or input calendar values into the official sample.
  const future = rows.filter(r => receivedAt < r.event_time * 1000 && absent(r.announce))
  const before = future.filter(r => numeric(r.predictive))
  const result = { result: 'calendar_observed', rows: rows.length, futureUnannounced: future.length,
    forecastBeforeEvent: before.length, consensus: null, eligibleForModel: false }
  if (pmi) {
    const scheduled = future.filter(r => r.event_time * 1000 === pmiScheduled)
    const manufacturing = scheduled.filter(r => {
      const label = String(r.event_text ?? '')
      return /^(中国|中國|中国大陆|CN|CHN|China|Mainland China|中国内地)$/i.test(r.country) &&
        /制造业|製造業|\bmanufacturing\b/i.test(label) && /PMI|采购经理|採購經理/i.test(label) &&
        !/非\s*(制造业|製造業)|综合|綜合|财新|財新|non[\s-]*manufacturing|composite|services|caixin|s&p|ratingdog/i.test(label)
    })
    result.scheduledMatches = scheduled.length
    result.manufacturingMatches = manufacturing.length
    if (manufacturing.length === 1) {
      const [r] = manufacturing
      result.candidate = {
        hasDecember: /12月|十二月|\bdec(?:ember)?\b/i.test(r.event_text),
        hasOfficialLabel: /官方|国家统计局|國家統計局|\b(?:NBS|official)\b/i.test(r.event_text),
        hasForecast: numeric(r.predictive), hasPrevious: numeric(r.previous), hasUnit: provided(r.unit),
        hasSurveyTime: provided(r.survey_time), hasSource: provided(r.source), hasDetailLink: provided(r.detail_url),
      }
      if (personalStudy && result.candidate.hasOfficialLabel) result.personalStudy = candidateValues(r)
    }
  }
  return result
}

export function summarize(response) {
  if (!response || response.isError || response.error) return { result: 'tool_error' }
  const fields = new Set(), times = new Set(), states = new Set()
  function visit(x, key = '') {
    if (Array.isArray(x)) return x.forEach(v => visit(v, key))
    if (x && typeof x === 'object') {
      for (const [k, v] of Object.entries(x)) visit(v, k)
      return
    }
    if (typeof x === 'string' && /^[{\[]/.test(x.trim())) {
      try { visit(JSON.parse(x)); return } catch { return }
    }
    if (/^(previous|predictive|announce|pre_value|actual|revised|forecast|consensus|revised_previous|event_time|predictive_time|forecast_time|survey_time|source|is_delay|delay|market_state|time_key|time|timestamp|data_date|data_time|timezone)$/.test(key)) {
      if (x !== '' && x != null) fields.add(key)
    }
    if (/^(time|time_key|timestamp|data_time)$/.test(key) &&
        /^(\d{10}|\d{13}|\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d)$/.test(String(x))) times.add(String(x))
    if (key === 'market_state' && /^[A-Z_0-9]{1,32}$/.test(String(x))) states.add(String(x))
  }
  visit(response)
  return { result: fields.size ? 'fields_observed' : 'check_manually', fields: [...fields].sort(),
    times: [...times].sort().slice(-2), states: [...states].slice(0, 2) }
}

export function accessStatus(entry, mode) {
  const names = Object.keys(entry?.tools ?? {})
  const allowed = mode === 'futunn-window' ? windowProbes : probes
  const restricted = mode === 'futunn-cross'
    ? names.includes(probes[2][0]) && names.every(t => calendarTools.includes(t))
    : names.length === allowed.length && allowed.every(([tool]) => names.includes(tool))
  const authenticated = entry?.authStatus === 'oAuth' || entry?.authStatus === 'oauth'
  const stopped = !entry ? 'server_not_listed' : !authenticated ? 'oauth_unconfirmed' :
    !restricted ? 'unexpected_tools' : undefined
  return { authenticated, tools: names.length, restricted, stopped }
}

// A single, ephemeral Phase 3 read. Never enable a caller-supplied MCP tool.
export async function readQuote(kind, args) {
  const names = { daily: 'quote_cur_kline', state: 'quote_market_state',
    snapshot: 'quote_market_snapshot', permission: 'quote_permissions' }
  if (!Object.hasOwn(names, kind)) throw Error('invalid_quote')
  return check('futunn-p2', kind, undefined, { tool: names[kind], args })
}

async function check(mode, kind, day, quote) {
  const cli = ['app-server']
  if (quote) {
    cli.push('-c', 'mcp_servers.futunn.enabled_tools=' + JSON.stringify([quote.tool]))
  } else if (mode === 'futunn-window') {
    cli.push('-c', 'mcp_servers.futunn.enabled_tools=' + JSON.stringify(windowProbes.map(([tool]) => tool)))
  } else if (mode === 'futunn-cross') {
    cli.push('-c', 'mcp_servers.futunn.enabled_tools=' + JSON.stringify(calendarTools))
  }
  const child = spawn('codex', cli, { stdio: ['pipe', 'pipe', 'ignore'] })
  const lines = createInterface({ input: child.stdout })
  let id = 0
  const pending = new Map()
  const stop = () => {
    for (const resolve of pending.values()) resolve(null)
    pending.clear()
  }
  child.on('error', stop)
  child.stdin.on('error', stop)
  lines.on('close', stop)
  lines.on('line', line => {
    try {
      const reply = JSON.parse(line)
      pending.get(reply.id)?.(reply.result)
      pending.delete(reply.id)
    } catch { /* Ignore non-protocol output. */ }
  })
  const request = (method, params) => new Promise(resolve => {
    if (child.exitCode !== null || child.stdin.destroyed) return resolve(null)
    pending.set(++id, resolve)
    child.stdin.write(JSON.stringify({ method, params, id }) + '\n')
  })
  const timer = setTimeout(() => { stop(); child.kill() }, 60000)
  try {
    await request('initialize', { clientInfo: { name: 'macro_probe', version: '0.1.0' }, capabilities: { experimentalApi: true } })
    child.stdin.write(JSON.stringify({ method: 'initialized' }) + '\n')
    const thread = await request('thread/start', { ephemeral: true, approvalPolicy: 'never', sandbox: 'read-only', cwd: process.cwd() })
    const threadId = thread?.thread?.id, server = 'futunn'
    if (!threadId) throw Error()
    const list = await request('mcpServerStatus/list', { threadId, serverName: server, detail: 'toolsAndAuthOnly' })
    const entry = list?.data?.find(x => x.name === server)
    if (quote) {
      if (!entry) return { stopped: 'unavailable' }
      if (!['oAuth', 'oauth'].includes(entry.authStatus)) return { stopped: 'auth' }
      const names = Object.keys(entry.tools ?? {})
      if (names.length !== 1 || names[0] !== quote.tool) return { stopped: 'unavailable' }
      const reply = await request('mcpServer/tool/call', { threadId, server,
        tool: quote.tool, arguments: quote.args })
      return { reply }
    }
    const access = accessStatus(entry, mode)
    console.log(JSON.stringify(access))
    if (access.stopped) { process.exitCode = 1; return }
    if (mode === 'futunn-cross') {
      const pages = []
      const call = (tool, args) => {
        if (!Object.hasOwn(entry.tools, tool)) throw Error('unsupported')
        return request('mcpServer/tool/call', { threadId, server, tool, arguments: args })
      }
      await searchCalendar(kind, day, args => call(probes[2][0], args), page => pages.push(page))
      await enrichCalendar(pages, kind, day, call)
      for (const page of pages) console.log(JSON.stringify(page))
      return
    }
    let state
    for (const [tool, args] of selections[mode]) {
      const start = performance.now()
      const reply = await request('mcpServer/tool/call', { threadId, server, tool, arguments: args })
      const receivedAt = Date.now(), ms = Math.round(performance.now() - start)
      const data = payload(reply)
      if (!data) {
        console.log(JSON.stringify({ tool, ms, stopped: 'tool_or_business_error' }))
        process.exitCode = 1
        return
      }
      let result
      if (tool === 'quote_market_state') {
        state = readMarket(data)
        result = state ? { result: 'state_observed', state: state.market_state } : invalid()
      } else if (tool === 'quote_market_snapshot') {
        result = observeSnapshot(state, data, receivedAt)
      } else if (tool === 'quote_cur_kline') {
        result = observeBars(state, data, receivedAt)
      } else {
        result = observeCalendar(data, receivedAt, args.keyword === 'PMI', mode === 'futunn-pmi-study')
      }
      const fields = summarize(data).fields
      console.log(JSON.stringify({ tool, receivedAt: new Date(receivedAt).toISOString(), ms, fields, ...result }))
      if (result.result === 'check_manually') {
        process.exitCode = 1
        if (tool !== 'quote_market_snapshot') break
      }
    }
  } finally {
    clearTimeout(timer)
    child.kill()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2] ?? 'futunn'
  const [, , , kind, day] = process.argv
  if (mode === 'futunn-cross') {
    if (process.argv.length !== 5 || !Object.hasOwn(crossQueries, kind) || !/^20\d\d-\d\d-\d\d$/.test(day) ||
        !Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day) process.exit(2)
  } else if (!Object.hasOwn(selections, mode) || process.argv.length > 3) process.exit(2)
  try { await check(mode, kind, day) } catch {
    console.log(JSON.stringify({ outcome: 'check_manually' }))
    process.exitCode = 1
  }
}
