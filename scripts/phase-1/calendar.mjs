// Wind owns the calendar. Futu only cross-checks matching rows after the primary call succeeds.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { isatty } from 'node:tty'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { probe as wind, timestamp } from './wind-calendar.mjs'
import { comparableScale, resolveBasis } from './futuBasis.mjs'
import { pmiExpectation } from './pmi-expectation.mjs'

// EDB codes distinguish headline/core, seasonal adjustment and change interval.
const series = {
  M0017126: ['中国', '%', 'pmi'],
  G0000070: ['美国', '千人', 'nfp'],
  G0000032: ['美国', '%', 'cpi'], G0000027: ['美国', '%', 'cpi'],
  G0000034: ['美国', '%', 'cpi'], G0000029: ['美国', '%', 'cpi'],
}
const readings = ['previous', 'forecast', 'present']
const supported = row => Object.hasOwn(series, row.edbIndexCode) &&
  series[row.edbIndexCode][0] === row.country && row.publishDateTime != null
const fomc = row => row.country === '美国' && row.publishDateTime != null &&
  /^(?:\d{1,2}月)?美联储(?:FOMC)?公布利率决议(?:和经济预期摘要)?$/.test(row.eventName)

export function shouldCrossCheck(primary) {
  return primary.result === 'matched' && (primary.kind === 'indicators' ? primary.rows.some(supported) :
    primary.kind === 'events' && primary.rows.some(fomc))
}

function valid(condition) {
  if (!condition) throw Error('invalid_evidence')
}

function instant(value) {
  const time = timestamp(value)
  valid(Number.isFinite(time))
  return time
}

function observations(input, now, kind) {
  let records
  if (typeof input === 'string') {
    try { records = [JSON.parse(input)] } catch { records = input.trim().split(/\r?\n/).map(line => JSON.parse(line)) }
  } else records = [input]
  const result = []
  let found = false, truncated = false, enrichmentIncomplete = false
  for (const record of records) {
    if (record?.stopped || record?.authenticated === false || record?.outcome === 'check_manually') return null
    valid(record && !record.error)
    if (record.tool !== 'quote_economic_calendar_search') {
      valid(record.authenticated === true && record.restricted === true)
      continue
    }
    valid(record.result == null || record.result === 'calendar_observed')
    truncated ||= record.truncated === true
    enrichmentIncomplete ||= record.enrichmentIncomplete === true
    const receivedAt = record.receivedAt
    valid(instant(receivedAt) <= now)
    let rows = record.observations
    // Previous futunn-pmi-study output never established the period or unit.
    if (!rows && record.personalStudy?.provider === 'futunn' && record.manufacturingMatches === 1 &&
        record.candidate?.hasOfficialLabel === true && record.personalStudy.status === 'provider_forecast_only') {
      const { eventAt, previous, forecast } = record.personalStudy
      rows = [{ eventAt, previous, forecast, edbIndexCode: 'M0017126', country: '中国' }]
    }
    valid(Array.isArray(rows))
    found = true
    for (const row of rows) {
      const { country, edbIndexCode, eventAt, dataDate = null, unit = null } = row
      if (kind === 'events') {
        valid(row.eventType === 'fomc_decision' && country === '美国')
        result.push({ time: instant(eventAt), eventAt, receivedAt })
        continue
      }
      valid(typeof edbIndexCode === 'string' && Object.hasOwn(series, edbIndexCode) && country === series[edbIndexCode][0])
      valid(dataDate === null || (typeof dataDate === 'string' && /^20\d\d-(0[1-9]|1[0-2])$/.test(dataDate)))
      valid(unit === null || ['%', '千人', '人', '万人', '点', '百分点'].includes(unit))
      valid(readings.every(field => row[field] == null || Number.isFinite(row[field])))
      valid(row.present == null || instant(receivedAt) >= instant(eventAt))
      const basis = resolveBasis({ ...row, receivedAt }, now)
      result.push({ edbIndexCode, country, eventAt, time: instant(eventAt), receivedAt, ...basis,
        previous: row.previous ?? null, forecast: row.forecast ?? null, present: row.present ?? null })
    }
  }
  valid(found)
  return { rows: result, truncated, enrichmentIncomplete }
}

function compareDecision(primary, evidence) {
  const decisions = primary.rows.filter(fomc)
  const item = { eventType: 'fomc_decision', publishDateTime: decisions[0].publishDateTime,
    windCount: decisions.length, futunnCount: evidence.length }
  if (!evidence.length) return { ...item, result: 'no_match' }
  if (decisions.length !== 1 || evidence.length !== 1) return { ...item, result: 'ambiguous' }
  const [record] = evidence
  return { ...item, result: 'compared', futunn: { eventAt: record.eventAt, receivedAt: record.receivedAt },
    timeResult: instant(item.publishDateTime) === record.time ? 'equal' : 'different' }
}

function compare(row, primary, futu, now) {
  const { edbIndexCode, publishDateTime, dataDate, unit } = row
  const time = instant(publishDateTime)
  const same = r => r.edbIndexCode === edbIndexCode && r.country === row.country
  const candidates = futu.filter(r => same(r) && r.time === time)
  const item = { edbIndexCode, publishDateTime, dataDate, unit }
  if (!candidates.length) return { ...item, result: 'no_match' }
  if (candidates.length !== 1 || primary.rows.filter(r => same(r) && Date.parse(r.publishDateTime) === time).length !== 1) {
    return { ...item, result: 'ambiguous' }
  }
  const [candidate] = candidates
  const gaps = [...candidate.gaps]
  if (!dataDate || !candidate.dataDate) gaps.push('period_missing')
  else if (dataDate !== candidate.dataDate) gaps.push('period_mismatch')
  const scale = comparableScale(edbIndexCode, candidate.unit, unit)
  if (!unit || !candidate.unit) gaps.push('unit_missing')
  else if (!scale || unit !== series[edbIndexCode][1]) gaps.push('unit_mismatch')
  if (row.frequency !== '月') gaps.push('frequency_unverified')
  // A receipt time supplied by a caller cannot be inferred from local normalization time.
  const windTime = primary.receivedAt ? instant(primary.receivedAt) : null
  if (windTime !== null && (windTime > now || (windTime < time && row.present != null))) gaps.push('wind_timing_conflict')
  const beforeEvent = {
    wind: windTime === null ? null : windTime < time && row.present === null,
    futunn: instant(candidate.receivedAt) < time && candidate.present === null,
  }
  const fields = {}
  for (const field of readings) {
    const a = row[field], b = candidate[field]
    const normalized = scale && b != null ? b * scale : null
    let result = a === normalized ? 'equal' : 'different'
    if (a == null || b == null) result = 'missing'
    else if (gaps.length) result = 'not_comparable'
    else if (field === 'forecast') {
      if (!beforeEvent.futunn || beforeEvent.wind === false) result = 'after_event'
      else if (beforeEvent.wind === null) result = 'time_unverified'
      else if (candidate.evidence.forecastConflict) result = 'source_conflict'
    }
    fields[field] = { wind: a, futunn: b, result }
    if (!gaps.length && scale !== 1 && b != null) {
      fields[field].futunnInWindUnit = normalized
    }
  }
  const comparable = Object.values(fields).some(f => ['equal', 'different'].includes(f.result))
  return { ...item, result: comparable ? 'compared' : 'candidate_only', gaps, beforeEvent, fields,
    futunn: { receivedAt: candidate.receivedAt, eventAt: candidate.eventAt,
      dataDate: candidate.dataDate, unit: candidate.unit, evidence: candidate.evidence } }
}

export function combineCalendar(primary, evidence, now = Date.now()) {
  const attach = (result, rows = []) => ({ ...primary, primary: 'wind',
    crossCheck: { source: 'futunn', result, rows } })
  if (primary.result !== 'matched') return attach('skipped_primary')
  if (!shouldCrossCheck(primary)) return attach('not_applicable')
  if (evidence === undefined) return attach('not_requested')
  if (evidence === null) return attach('unavailable')
  try {
    const futu = observations(evidence, now, primary.kind)
    if (!futu) return attach('unavailable')
    const rows = primary.kind === 'events' ? [compareDecision(primary, futu.rows)] :
      primary.rows.filter(supported).map(r => compare(r, primary, futu.rows, now))
    const status = ['compared', 'ambiguous', 'candidate_only'].find(s => rows.some(r => r.result === s))
    const output = attach(status ?? 'no_match', rows)
    if (futu.truncated) output.crossCheck.truncated = true
    if (futu.enrichmentIncomplete) output.crossCheck.enrichmentIncomplete = true
    return output
  } catch { return attach('invalid_evidence') }
}

function macRead(script, args) {
  const path = fileURLToPath(new URL(script, import.meta.url))
  const r = spawnSync('/bin/sh', [path, ...args], { encoding: 'utf8', timeout: 100000,
    stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 8 * 1024 * 1024 })
  if (r.error || r.status !== 0) throw Error('unavailable')
  return r.stdout
}

async function fromMac(args, { readMac = macRead, now = Date.now, crossTarget } = {}) {
  const [, host, kind, country, day] = args
  if (args.length !== 5 || !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(host) ||
      !['events', 'indicators'].includes(kind) || !['中国', '美国'].includes(country) ||
      !/^20\d\d-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day)) ||
      new Date(day).toISOString().slice(0, 10) !== day) return { result: 'usage' }
  const region = country === '中国' ? 'cn' : 'us'
  let raw
  try {
    raw = await readMac('./mac-source.sh', [host, 'calendar', kind, region, day])
  } catch {
    return combineCalendar({ kind, country, date: day, result: 'primary_unavailable', confirmsFirstRelease: false,
      consensus: null })
  }
  const receivedAt = new Date(now()).toISOString()
  const primary = await wind(['--normalize', kind, country, day], { stdin: () => raw })
  primary.provenance = 'wind_mcp_via_ssh'
  primary.receivedAt = receivedAt
  if (!shouldCrossCheck(primary)) return combineCalendar(primary)
  const targets = kind === 'events' ? ['fomc'] : new Set(primary.rows.filter(supported).map(r => series[r.edbIndexCode][2]))
  const evidence = []
  for (const target of targets) {
    if (crossTarget && target !== crossTarget) continue
    try {
      const data = await readMac('./mac-session.sh', [host, 'futunn-cross', target, day])
      evidence.push(data.trim())
    } catch {
      return combineCalendar(primary, null)
    }
  }
  return combineCalendar(primary, evidence.join('\n'), now())
}

async function queryCalendar(args, options) {
  if (args[0] === '--mac') return fromMac(args, options)
  const [mode, , , , flag, file] = args
  if (args.length !== 4 && !(args.length === 6 && flag === '--cross-check' &&
      file && (file !== '-' || mode === '--personal-study'))) return { result: 'usage' }
  const primary = await wind(args.slice(0, 4), options)
  if (primary.result === 'usage') return primary
  let evidence
  if (file && shouldCrossCheck(primary)) {
    try {
      const read = options.readCrossCheck ?? (path =>
        path === '-' && options.stdin ? options.stdin() : readFileSync(path === '-' ? 0 : path, 'utf8'))
      evidence = (await read(file, primary)) ?? null
    } catch { evidence = null }
  }
  return combineCalendar(primary, evidence, options.now?.() ?? Date.now())
}

// Calendar readings can be revised. Keep the frozen reference alongside, never update it from live data.
export async function probe(args = [], options = {}) {
  const record = await queryCalendar(args, options)
  if (record.kind !== 'indicators' || record.country !== '中国' || record.result !== 'matched') return record
  const matches = record.rows.filter(r => r.edbIndexCode === 'M0017126')
  const [row] = matches
  if (matches.length !== 1 || row.unit !== '%' || row.frequency !== '月' || row.source !== '国家统计局' ||
      !/^20\d\d-(0[1-9]|1[0-2])$/.test(row.dataDate)) return record
  const file = new URL('../../docs/phase-1/pmi-' + row.dataDate + '-observation.json', import.meta.url)
  try {
    const snapshot = JSON.parse(readFileSync(file, 'utf8'))
    const expectation = pmiExpectation(snapshot, { now: options.now?.() ?? Date.now() })
    if (expectation && expectation.period === row.dataDate && timestamp(snapshot.publishAt) === timestamp(row.publishDateTime)) {
      record.pmiExpectation = expectation
    } else record.pmiExpectationStatus = 'unverified_snapshot'
  } catch (error) {
    if (error.code !== 'ENOENT') record.pmiExpectationStatus = 'unverified_snapshot'
  }
  return record
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  const needsPipe = args[0] === '--normalize' || args.at(-1) === '-'
  const record = needsPipe && isatty(0) ? { result: 'usage' } : await probe(args)
  if (record.result === 'usage') {
    console.error('Usage: node calendar.mjs --mac SSH_ALIAS indicators|events 中国|美国 YYYY-MM-DD | --personal-study|--normalize indicators|events 中国|美国 YYYY-MM-DD [--cross-check FILE|-]')
    process.exitCode = 2
  } else {
    console.log(JSON.stringify(record))
    if (!['matched', 'empty', 'no_exact_group'].includes(record.result) ||
        record.crossCheck.result === 'invalid_evidence') process.exitCode = 1
  }
}
