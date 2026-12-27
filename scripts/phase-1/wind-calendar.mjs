// One Beijing calendar day per invocation. --normalize accepts a business array, never an RPC envelope.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseEnv } from 'node:util'

const endpoint = 'https://mcp.windalice.com/vserver_edb_data/mcp/'
const tools = { indicators: 'economic_query_indicator_releases', events: 'economic_query_financial_events' }
const beijing = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' })

function validDay(day) {
  return /^20\d\d-\d\d-\d\d$/.test(day) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
}

export function timestamp(value) {
  if (typeof value !== 'string' || !validDay(value.slice(0, 10)) ||
      !/^.{10}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(value)) return NaN
  return Date.parse(value)
}

async function globalKey() {
  const moduleUrl = pathToFileURL(join(homedir(), '.codex/skills/wind-mcp-skill/scripts/mcp.mjs'))
  const { credentialSummary } = await import(moduleUrl.href)
  const { source, location } = credentialSummary()
  if (source !== 'global' || location !== join(homedir(), '.wind-aifinmarket/config')) return null
  return parseEnv(readFileSync(location, 'utf8')).WIND_API_KEY
}

function requireValid(ok) {
  if (!ok) throw Error()
}

function label(value, required = false) {
  if (!required && (value == null || (typeof value === 'string' && !value.trim()))) return null
  requireValid(typeof value === 'string' && value.trim() && value.length <= 512 && !/[\u0000-\u001f]/.test(value))
  return value
}

// Never overwrite the dated release. A historical calendar can expose both revised levels and revised priors.
function compareRelease(rows, country, day) {
  if (country !== '美国' || !['2026-04-03', '2026-04-10'].includes(day)) return
  const releases = JSON.parse(readFileSync(new URL('../../docs/phase-1/releases.json', import.meta.url), 'utf8'))
  const event = day === '2026-04-03' ? 'US-NFP' : 'US-CPI'
  const release = releases.find(r => r.event === event && r.date === day)
  const payroll = event === 'US-NFP'
  const codes = payroll ? ['G0000070'] : ['G0000032', 'G0000027', 'G0000034', 'G0000029']
  const comparisons = codes.map((code, i) => {
    const selected = rows.filter(r => r.edbIndexCode === code)
    const row = selected[0]
    if (selected.length !== 1 || row.dataDate !== release.period || row.frequency !== '月' ||
        row.unit !== (payroll ? '千人' : '%') || row.present === null || row.previous === null ||
        Date.parse(row.publishDateTime) !== Date.parse(day + 'T08:30:00-04:00')) return { code, result: 'unverified' }
    const original = release.observations[i]
    const scale = payroll ? 1000 : 1
    const presentMatches = row.present * scale === original.value
    const previousMatches = row.previous * scale === original.previous
    return { code, presentMatches, previousMatches, result: presentMatches && previousMatches ? 'consistent' : 'different' }
  })
  return { event, source: release.source, comparisons, useAsFirstRelease: false }
}

function reading(value) {
  requireValid(value == null || Number.isFinite(value))
  return value ?? null
}

function rowFor(item, kind, country, date) {
  requireValid(item?.publishDate === date && (item.country == null || item.country === country))
  const time = item.publishDateTime ?? null
  if (time !== null) {
    requireValid(typeof time === 'string' && validDay(time.slice(0, 10)) &&
      /^.{10}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(time) &&
      beijing.format(new Date(time)) === date)
  }
  const common = { country, publishDate: date, publishDateTime: time, importanceLevels: label(item.importanceLevels) }
  if (kind === 'events') {
    return { ...common, eventId: label(item.eventId), eventName: label(item.eventName, true) }
  }
  const forecast = reading(item.forecast)
  return { ...common, edbIndexCode: label(item.edbIndexCode, true), indicatorName: label(item.indicatorName, true),
    dataDate: label(item.dataDate), frequency: label(item.frequency), source: label(item.source), unit: label(item.unit),
    present: reading(item.present), previous: reading(item.previous), forecast,
    forecastKind: forecast === null ? null : 'vendor_forecast', consensus: null }
}

function normalize(groups, kind, country, date) {
  const field = kind === 'indicators' ? 'ecoIndexBeanList' : 'events'
  requireValid(Array.isArray(groups) && groups.every(g => typeof g?.country === 'string' && g.country.trim()))
  // China queries can include other regional groups. Never merge them or deduplicate by event time.
  const exact = groups.filter(g => g.country === country)
  requireValid(exact.every(g => Array.isArray(g[field])))
  const rows = exact.flatMap(g => g[field].map(item => rowFor(item, kind, country, date)))
  const result = rows.length ? 'matched' : groups.length && !exact.length ? 'no_exact_group' : 'empty'
  const record = { result, count: rows.length, rows }
  if (kind === 'indicators' && rows.length) record.releaseCheck = compareRelease(rows, country, date)
  return record
}

// Consume only the reply with this request's id. Wind can leave an SSE connection open.
async function rpcReply(response, id) {
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (type === 'application/json') return response.json()
  requireValid(type === 'text/event-stream' && response.body)
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let buffer = '', bytes = 0
  function parseEvent(block) {
    const data = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5)).join('\n')
    if (!data.trim()) return
    const message = JSON.parse(data)
    if (message?.id === id) return message
  }
  for await (const chunk of response.body) {
    bytes += chunk.length
    requireValid(bytes <= 8 * 1024 * 1024)
    buffer += decoder.decode(chunk, { stream: true }).replaceAll('\r', '')
    let end
    while ((end = buffer.indexOf('\n\n')) !== -1) {
      const reply = parseEvent(buffer.slice(0, end))
      if (reply) return reply
      buffer = buffer.slice(end + 2)
    }
  }
  return parseEvent(buffer + decoder.decode())
}

function failure(status, fallback) {
  if (status === 401) return 'auth'
  if (status === 403) return 'permission'
  if (status === 429) return 'rate_limited'
  return fallback
}

export async function probe(args = [], { request = fetch, credential = globalKey, stdin = () => readFileSync(0, 'utf8') } = {}) {
  const [mode, kind, country, date] = args
  if (args.length !== 4 || !['--personal-study', '--normalize'].includes(mode) ||
      !Object.hasOwn(tools, kind) || !['中国', '美国'].includes(country) || !validDay(date)) return { result: 'usage' }

  const offline = mode === '--normalize'
  const record = { kind, country, date, source: 'Wind Alice 万得金融数据服务',
    provenance: offline ? 'caller_supplied' : 'wind_mcp', confirmsFirstRelease: false, consensus: null }
  const start = performance.now()
  let stage = 'check_manually'
  try {
    if (offline) {
      return Object.assign(record, normalize(JSON.parse(stdin()), kind, country, date))
    }
    stage = 'auth'
    const key = await credential()
    requireValid(typeof key === 'string' && /^[\x21-\x7e]+$/.test(key))
    const id = randomUUID()
    stage = 'network_error'
    const response = await request(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { Authorization: 'Bearer ' + key, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call',
        params: { name: tools[kind], arguments: { startDate: date, endDate: date, countries: [country] } } }),
    })
    record.status = response.status
    if (response.status !== 200) {
      record.result = failure(response.status, 'http_error')
      return record
    }
    stage = 'invalid_rpc'
    const packet = await rpcReply(response, id)
    record.receivedAt = new Date().toISOString()
    requireValid(packet?.jsonrpc === '2.0' && packet.id === id)
    if (packet.error) {
      record.result = 'rpc_error'
      return record
    }
    const result = packet.result
    if (result?.isError) {
      record.result = failure(Number(result.structuredContent?.code), 'tool_error')
      return record
    }
    const text = result?.content?.[0]?.text
    requireValid(typeof text === 'string')
    stage = 'check_manually'
    const groups = JSON.parse(text)
    requireValid(!JSON.stringify(groups).includes(JSON.stringify(key).slice(1, -1)))
    return Object.assign(record, normalize(groups, kind, country, date))
  } catch (error) {
    record.result = error?.name === 'TimeoutError' ? 'timeout' : stage
    return record
  } finally {
    record.ms = Math.round(performance.now() - start)
    if (offline) record.normalizedAt = new Date().toISOString()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const record = await probe(process.argv.slice(2))
  if (record.result === 'usage') {
    console.error('Usage: node scripts/phase-1/wind-calendar.mjs --personal-study|--normalize indicators|events 中国|美国 YYYY-MM-DD')
    process.exitCode = 2
  } else {
    console.log(JSON.stringify(record))
    if (!['matched', 'empty', 'no_exact_group'].includes(record.result)) process.exitCode = 1
  }
}
