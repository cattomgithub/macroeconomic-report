// Verify a dated BLS release delivered as HTML or text. No model calls or publishing.
import { existsSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { isatty } from 'node:tty'

const months = 'January February March April May June July August September October November December'.split(' ')
const monthsBefore = (period, n) => {
  const d = new Date(period + '-01T00:00:00Z')
  d.setUTCMonth(d.getUTCMonth() - n)
  return d.toISOString().slice(0, 7)
}
const month = period => months[Number(period.slice(5)) - 1]
function requireMatch(ok) {
  if (!ok) throw new Error('check_manually')
}

export function archive(event, date) {
  requireMatch(['US-CPI', 'US-NFP'].includes(event) && /^20\d\d-\d\d-\d\d$/.test(date) &&
    Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date)
  const [yyyy, mm, dd] = date.split('-')
  const name = event === 'US-CPI' ? 'cpi' : 'empsit'
  return 'https://www.bls.gov/news.release/archives/' + name + '_' + mm + dd + yyyy + '.htm'
}

// Only the dated BLS release gets contact information. Never pass it to mirrors or the study path.
async function requestArchive(event, date, period, contact, request) {
  const url = archive(event, date)
  requireMatch(/^20\d\d-(0[1-9]|1[0-2])$/.test(period) && period < date.slice(0, 7))
  requireMatch(contact === '' || (contact.length <= 254 &&
    /^[a-zA-Z0-9._+-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/.test(contact)))
  const headers = { 'User-Agent': 'macroeconomic-report/0.1 (personal study' +
    (contact ? '; contact: ' + contact : '') + ')' }
  return request(url, { headers, redirect: 'error', signal: AbortSignal.timeout(20000) })
}

export async function fetchArchive(event, date, period, contact = '', request = fetch) {
  const response = await requestArchive(event, date, period, contact, request)
  if (response.status !== 200) throw new Error('http_' + response.status)
  return parseRelease(event, date, period, await response.text())
}

// Do not print an error page. It can contain client identifiers or reflected request data.
export async function diagnoseArchive(event, date, period, contact = '', request = fetch) {
  const source = archive(event, date)
  const response = await requestArchive(event, date, period, contact, request)
  const { status } = response
  const meta = { source, at: new Date().toISOString(), status }
  if (status === 403 || status === 429) {
    const text = (await response.text().catch(() => '')).slice(0, 8192)
    const reference = text.match(/\bReference\s+#([a-f0-9]{1,12}\.[a-f0-9]{1,16}\.\d{9,11}\.[a-f0-9]{1,16})\b/i)?.[1]
    const retry = response.headers.get('retry-after')
    return { ...meta, outcome: 'pending_sync', reason: status === 429 ? 'rate_limited' : 'access_denied',
      reference: reference ?? null, retryAfterSeconds: /^\d{1,8}$/.test(retry) ? Number(retry) : null,
      automaticRetry: false }
  }
  if (status !== 200) return { ...meta, outcome: 'pending_sync', automaticRetry: false }
  try {
    const release = parseRelease(event, date, period, await response.text())
    return { ...meta, outcome: 'release_parsed', release }
  } catch {
    return { ...meta, outcome: 'check_manually' }
  }
}

function one(text, pattern) {
  const matches = [...text.matchAll(pattern)]
  requireMatch(matches.length === 1)
  return matches[0].slice(1)
}

function cpiLead(text, period) {
  requireMatch(text.includes('CONSUMER PRICE INDEX - ' + month(period).toUpperCase() + ' ' + period.slice(0, 4)))
  const [direction, amount, label] = one(text,
    /Consumers \(CPI-U\) (increased|decreased) (\d+\.\d) percent on a seasonally adjusted basis in ([A-Za-z]+)/g)
  requireMatch(label === month(period))
  return (direction === 'increased' ? 1 : -1) * Number(amount)
}

function cpi(text, period) {
  const name = month(period)
  const year = period.slice(0, 4)
  const parts = text.split(/Table A\. Percent changes in CPI for All Urban Consumers \(CPI-U\): U\.S\. city average/i)
  requireMatch(parts.length === 2)
  const table = parts[1].replaceAll('|', ' ').replace(/\s+/g, ' ')
  const header = table.slice(0, table.indexOf('All items'))
  requireMatch(/Seasonally adjusted changes from preceding month/i.test(header) &&
    /Un-?\s*adjusted\s+12-mos\.\s+ended/i.test(header) &&
    new RegExp('ended ' + name.slice(0, 3) + '\\.? ' + year + '\\b').test(header))
  function values(row) {
    const [columns] = one(table, new RegExp('(?:^| )' + row + ' ((?:[-+.0-9]+ ){7}[-+.0-9]+)(?= |$)(?! [+-]?\\d+\\.\\d\\b)', 'g'))
    const cells = columns.split(' ').slice(-3)
    requireMatch(cells.every(s => /^[+-]?\d+\.\d$/.test(s)))
    return cells.map(Number)
  }
  const [prev, mom, yoy] = values('All items')
  const [prevCore, coreMom, coreYoy] = values('All items less food and energy')
  // The lead is a separate check on the sign and column positions of Table A.
  requireMatch(cpiLead(text, period) === mom)
  return { unit: '%', seasonalMoM: { headline: mom, core: coreMom, previousHeadline: prev, previousCore: prevCore },
    unadjustedYoY: { headline: yoy, core: coreYoy } }
}

function jobs(text, period) {
  requireMatch(text.toUpperCase().includes('THE EMPLOYMENT SITUATION - ' + month(period).toUpperCase() + ' ' + period.slice(0, 4)))
  const leads = [...text.matchAll(/Total nonfarm payroll employment (increased|decreased) by ([\d,]+) in ([A-Za-z]+)/g)]
  const [lead] = leads
  requireMatch(lead && lead[3] === month(period) && leads.every(m => m[0] === lead[0]))
  const persons = s => {
    const n = Number(s.replaceAll(',', ''))
    requireMatch(/^[+-]?\d{1,3}(?:,\d{3})*$/.test(s) && Number.isSafeInteger(n))
    return n
  }
  const changes = [...text.matchAll(/(?:change in total nonfarm payroll employment|change) for ([A-Za-z]+) was revised (up|down) by ([\d,]+), from ([+-]?[\d,]+) to ([+-]?[\d,]*\d)\b/gi)]
  requireMatch(changes.length === 2)
  const revisions = changes.map(([, label, direction, amount, old, current], i) => {
    const p = monthsBefore(period, 2 - i)
    const before = persons(old), after = persons(current)
    requireMatch(month(p) === label && after - before === (direction === 'up' ? 1 : -1) * persons(amount))
    return { period: p, before, after, unit: '人' }
  })
  return { unit: '人', payrollChange: persons(lead[2]) * (lead[1] === 'increased' ? 1 : -1), revisions }
}

function readHeader(event, date, period, raw) {
  const source = archive(event, date)
  requireMatch(/^20\d\d-(0[1-9]|1[0-2])$/.test(period) && period < date.slice(0, 7))
  const text = raw.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&(?:mdash|ndash);|[−–—]|--/g, '-').replace(/\s+/g, ' ')
  const ids = [...new Set(text.match(/USDL-\d\d-\d{4}/g))]
  const [year, mm, dd] = date.split('-')
  const weekday = new Date(date).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })
  const releaseTime = '8:30 a.m. (ET) ' + weekday + ', ' + months[+mm - 1] + ' ' + Number(dd) + ', ' + year
  requireMatch(ids.length === 1 && ids[0].startsWith('USDL-' + year.slice(2) + '-') &&
    (text.includes('embargoed until ' + releaseTime) ||
      text.includes('embargoed until ' + ids[0] + ' ' + releaseTime)))
  return { text, metadata: { event, date, period, source, releaseId: ids[0], time: '08:30',
    zone: 'America/New_York', timeBasis: 'embargo', consensus: null } }
}

export function parseRelease(event, date, period, raw) {
  const { text, metadata } = readHeader(event, date, period, raw)
  return { ...metadata, ...(event === 'US-CPI' ? cpi(text, period) : jobs(text, period)) }
}

// Compare prose with HTML Table A independently of the PDF's table layout.
function cpiNarrative(text, period) {
  const name = month(period), previous = month(monthsBefore(period, 1))
  const mom = cpiLead(text, period)
  const [prev, prevMonth] = one(text, /seasonally adjusted basis in \w+,? after rising (\d+\.\d) percent in (\w+)/g)
  const [annual] = one(text, /Over the last 12 months, the all items index increased (\d+\.\d) percent before seasonal adjustment\./g)
  const [core, coreMonth] = one(text, /The index for all items less food and energy rose (\d+\.\d) percent in (\w+)/g)
  const [yoy, end, prior, priorEnd] = one(text,
    /The all items index rose (\d+\.\d) percent for the 12 months ending (\w+)(?:, after rising (\d+\.\d) percent for the 12 months ending (\w+))?\./g)
  const [coreYoY, priorCore, priorCoreEnd] = one(text,
    /The all items less food and energy index rose (\d+\.\d) percent over the year(?:, following a (\d+\.\d)[ -]percent increase over the 12 months ending (\w+))?\./g)
  requireMatch(coreMonth === name && end === name && annual === yoy && prevMonth === previous)
  // November 2026 omits both prior annual rates. Missing comparators must never become zeros.
  requireMatch((!prior && !priorCore) || (priorEnd === previous && priorCoreEnd === previous))
  return { mom, prev: +prev, core: +core, yoy: +yoy, coreYoY: +coreYoY,
    prior: prior ? +prior : null, priorCore: priorCore ? +priorCore : null }
}

// Offline excerpts from the two dated BLS formats. The caller must verify both origins.
export function compareCopies(event, date, period, { html, pdf }) {
  const source = archive(event, date)
  requireMatch(html?.url === source && pdf?.url === source.replace(/\.htm$/, '.pdf') &&
    typeof html.text === 'string' && typeof pdf.text === 'string' && html.text !== pdf.text)
  const original = readHeader(event, date, period, html.text)
  const copy = readHeader(event, date, period, pdf.text)
  requireMatch(isDeepStrictEqual(original.metadata, copy.metadata))
  const release = original.metadata
  if (event === 'US-CPI') {
    Object.assign(release, cpi(original.text, period))
    const a = cpiNarrative(original.text, period)
    requireMatch(isDeepStrictEqual(a, cpiNarrative(copy.text, period)))
    const m = release.seasonalMoM, y = release.unadjustedYoY
    requireMatch(a.mom === m.headline && a.prev === m.previousHeadline && a.core === m.core &&
      a.yoy === y.headline && a.coreYoY === y.core)
    Object.assign(y, { previousHeadline: a.prior, previousCore: a.priorCore })
  } else {
    const payroll = jobs(original.text, period)
    requireMatch(isDeepStrictEqual(payroll, jobs(copy.text, period)))
    Object.assign(release, payroll)
  }
  return { outcome: 'copies_agree', provenance: 'caller_supplied', confirmsFirstRelease: false,
    pdfSource: pdf.url, release }
}

// A local PDF is evidence supplied by the operator. Its printed date is not a retrieval timestamp.
export function checkPdfText(event, date, period, raw, samples = []) {
  const { text, metadata } = readHeader(event, date, period, raw)
  const { source: expectedArchive, ...header } = metadata
  const sample = samples.find(s => s.event === event && s.period === period && s.date === date)
  let data
  if (event === 'US-CPI') {
    const r = cpiNarrative(text, period)
    // The PDF's Table A may be a raster image. Do not infer a previous core MoM from other cells.
    data = { unit: '%', seasonalMoM: { headline: r.mom, core: r.core, previousHeadline: r.prev, previousCore: null },
      unadjustedYoY: { headline: r.yoy, core: r.coreYoY, previousHeadline: r.prior, previousCore: r.priorCore } }
  } else data = jobs(text, period)
  const release = { ...header, ...data }
  let comparison = 'no_reference'
  if (sample) {
    const paired = { ...release, source: expectedArchive }
    const agrees = matchesSample(paired, sample, { allowMissingPreviousCore: true })
    comparison = agrees ? 'available_fields_match' : 'different'
  }
  return { outcome: comparison === 'different' ? 'check_manually' : 'copy_parsed', comparison,
    provenance: 'local_pdf', expectedArchive, confirmsFirstRelease: false, directAccessVerified: false, release }
}

// The existing macOS Codex runtime bundles pdfplumber. No download, installed package or PDF content is logged.
function readPdf(event) {
  requireMatch(!isatty(0) && ['US-CPI', 'US-NFP'].includes(event))
  const bundled = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3')
  const script = [
    'import io,sys',
    'import pdfplumber',
    'data=sys.stdin.buffer.read(16*1024*1024+1)',
    'if len(data)>16*1024*1024 or not data.startswith(b"%PDF-"): sys.exit(1)',
    'with pdfplumber.open(io.BytesIO(data), pages=list(range(1,int(sys.argv[1])+1))) as pdf:',
    ' for p in pdf.pages: print(p.extract_text())',
  ].join('\n')
  const child = spawnSync(existsSync(bundled) ? bundled : 'python3',
    ['-I', '-B', '-c', script, event === 'US-CPI' ? '1' : '3'],
    { stdio: ['inherit', 'pipe', 'ignore'], encoding: 'utf8', timeout: 20000, maxBuffer: 1024 * 1024 })
  requireMatch(child.status === 0 && child.stdout)
  return child.stdout
}

export function matchesSample(parsed, sample, { allowMissingPreviousCore = false } = {}) {
  if (!['source', 'event', 'date', 'period', 'time', 'zone', 'timeBasis'].every(k => parsed[k] === sample[k]) ||
      !sample.locator.startsWith(parsed.releaseId + '，')) return false
  if (parsed.event === 'US-NFP') return parsed.payrollChange === sample.observations[0].value &&
    JSON.stringify(parsed.revisions) === JSON.stringify(sample.revisions)
  const { seasonalMoM: m, unadjustedYoY: y } = parsed
  return [m.headline, y.headline, m.core, y.core].every((v, i) => v === sample.observations[i].value) &&
    m.previousHeadline === sample.observations[0].previous &&
    ((allowMissingPreviousCore && m.previousCore === null) || m.previousCore === sample.observations[2].previous) &&
    (!Object.hasOwn(y, 'previousHeadline') || (y.previousHeadline === sample.observations[1].previous &&
      y.previousCore === sample.observations[3].previous))
}

if (process.argv[1] && (process.argv[1] === '-' ? import.meta.main : import.meta.url === pathToFileURL(process.argv[1]).href)) {
  const [mode, event, date, period] = process.argv.slice(2)
  try {
    let result
    if (mode === 'pdf') {
      requireMatch(process.argv.length === 6)
      const samples = JSON.parse(readFileSync(new URL('../../docs/phase-1/releases.json', import.meta.url), 'utf8'))
      result = checkPdfText(event, date, period, readPdf(event), samples)
      if (result.outcome !== 'copy_parsed') process.exitCode = 1
    } else if (mode === 'compare') {
      const pair = JSON.parse(readFileSync(0, 'utf8'))
      result = compareCopies(event, date, period, pair)
    } else if (mode === 'stdin') {
      result = parseRelease(event, date, period, readFileSync(0, 'utf8'))
    } else if (mode === 'fetch' || mode === 'diagnose') {
      const flag = process.argv[6]
      requireMatch(process.argv.length === 6 || (process.argv.length === 7 && flag === '--contact-stdin' && !isatty(0)))
      const email = flag ? readFileSync(0, 'utf8').trim() : ''
      requireMatch(!flag || email)
      result = mode === 'fetch' ? await fetchArchive(event, date, period, email) :
        await diagnoseArchive(event, date, period, email)
      if (mode === 'diagnose' && result.outcome !== 'release_parsed') process.exitCode = 1
    } else throw new Error('check_manually')
    console.log(JSON.stringify({ mode, at: new Date().toISOString(), ...result }))
  } catch (err) {
    const local = mode === 'compare' || mode === 'pdf'
    const error = local ? 'check_manually' :
      /^(http_\d{3}|check_manually)$/.test(err.message) ? err.message : 'read_failed'
    console.log(JSON.stringify({ error, outcome: local ? 'check_manually' : 'pending_sync' }))
    process.exitCode = 1
  }
}
