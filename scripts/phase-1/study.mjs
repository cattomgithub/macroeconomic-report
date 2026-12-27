// Standalone, on-demand personal study. Never import this output into model evidence.
// Compare monthly levels in memory. Batch output contains counts, never raw downloads.
import { pathToFileURL } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'

const series = {
  'US-CPI': ['CPIAUCSL', 'CPILFESL', 'CPIAUCNS', 'CPILFENS'],
  'US-NFP': ['PAYEMS'],
}

function requireValid(ok) {
  if (!ok) throw new Error('check_manually')
}

function offset(period, months) {
  const d = new Date(period + '-01T00:00:00Z')
  d.setUTCMonth(d.getUTCMonth() - months)
  return d.toISOString().slice(0, 7)
}

export function readLevels(csv, event, period, vintage, includePrevious = true) {
  requireValid(/^20\d\d-(0[1-9]|1[0-2])$/.test(period))
  const [first, ...lines] = csv.trim().split(/\r?\n/)
  const labels = series[event].map(s => vintage ? s + '_' + vintage.replaceAll('-', '') : s)
  requireValid(first === ['observation_date', ...labels].join(','))
  const rows = new Map()
  for (const line of lines) {
    const [date, ...cells] = line.split(',')
    requireValid(/^\d{4}-(0[1-9]|1[0-2])-01$/.test(date) && cells.length === labels.length)
    if (vintage) requireValid(date <= vintage)
    const p = date.slice(0, 7)
    if (p > period || p < offset(period, event === 'US-CPI' ? 13 : 1)) continue
    requireValid(!rows.has(p))
    rows.set(p, cells)
  }
  function value(i, months) {
    const cell = rows.get(offset(period, months))?.[i]
    requireValid(cell && /^\d+(\.\d+)?$/.test(cell) && Number.isFinite(+cell) && +cell > 0)
    return Number(cell)
  }
  if (event === 'US-NFP') {
    const delta = (value(0, 0) - value(0, 1)) * 1000
    requireValid(Number.isSafeInteger(delta))
    return [delta]
  }
  function change(i, n, base = 0) {
    const tenths = (value(i, base) / value(i, base + n) - 1) * 1000
    // Rounding at a half-tenth is ambiguous for published, rounded index levels.
    requireValid(Math.abs(Math.abs(tenths % 1) - 0.5) > 1e-8)
    return Math.round(tenths) / 10
  }
  const current = [change(0, 1), change(2, 12), change(1, 1), change(3, 12)]
  // An absent comparator for last month's YoY need not invalidate this month's four rates.
  return includePrevious ? current.concat(change(0, 1, 1), change(2, 12, 1), change(1, 1, 1), change(3, 12, 1)) : current
}

// Benchmarks are BLS releases, never a combined series of later revisions.
const cases = [
  ['US-CPI', '2026-03', '2026-04-10', [0.9, 3.3, 0.2, 2.6, 0.3, 2.4, 0.2, 2.5]],
  ['US-NFP', '2026-03', '2026-04-03', [178000]],
  ['US-NFP', '2026-03', '2026-05-08', [185000]],
  ['US-NFP', '2026-03', '2026-06-05', [214000]],
  ['US-CPI', '2026-11', '2026-12-10', [-0.1, 3.7, 0.2, 2.9]],
  ['US-CPI', '2026-03', null, [0.9, 3.3, 0.2, 2.6, 0.3, 2.4, 0.2, 2.5]],
]

export function studyCase(event, period, asOf) {
  requireValid(Object.hasOwn(series, event) && /^20\d\d-(0[1-9]|1[0-2])$/.test(period))
  const vintage = asOf === 'latest' ? null : asOf
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/New_York' })
  requireValid(period < today.slice(0, 7) && (vintage === null ||
    (/^20\d\d-\d\d-\d\d$/.test(vintage) && Number.isFinite(Date.parse(vintage)) &&
     new Date(vintage).toISOString().slice(0, 10) === vintage && vintage <= today && period < vintage.slice(0, 7))))
  return [event, period, vintage, null]
}

export async function study(request = fetch, emit = console.log, delay = pause, selected = cases) {
  let success = true
  for (const [i, [event, period, vintage, expected]] of selected.entries()) {
    if (i) await delay(2000)
    const ids = series[event]
    const url = new URL(vintage ? 'https://alfred.stlouisfed.org/graph/alfredgraph.csv' :
      'https://fred.stlouisfed.org/graph/fredgraph.csv')
    url.searchParams.set('id', ids.join(','))
    if (vintage) url.searchParams.set('vintage_date', ids.map(() => vintage).join(','))
    url.searchParams.set('cosd', offset(period, event === 'US-CPI' ? 13 : 1) + '-01')
    url.searchParams.set('coed', period + '-01')
    const row = { event, period, vintage, source: vintage ? 'BLS via ALFRED' : 'BLS via FRED',
      at: new Date().toISOString(), eligibleForModel: false, confirmsRelease: false }
    const start = performance.now()
    try {
      const res = await request(url, { redirect: 'error', signal: AbortSignal.timeout(20000) })
      row.status = res.status
      requireValid(res.ok && /^(application|text)\/csv\b/i.test(res.headers.get('content-type')))
      const actual = readLevels(await res.text(), event, period, vintage, expected?.length === 8)
      if (expected) {
        row.matched = expected.filter((v, i) => actual[i] === v).length
        row.checked = expected.length
        row.result = row.matched === row.checked ? 'consistent' : 'difference'
        if (row.result === 'difference') success = false
      } else {
        row.result = 'series_only'
        row.derived = event === 'US-CPI' ? {
          unit: '%', seasonalMoM: { headline: actual[0], core: actual[2] },
          unadjustedYoY: { headline: actual[1], core: actual[3] },
        } : { unit: '人', seasonalPayrollChange: actual[0] }
      }
    } catch {
      row.result = 'check_manually'
    }
    row.ms = Math.round(performance.now() - start)
    emit(JSON.stringify(row))
    if (row.result === 'check_manually') return false
  }
  return success
}

if (process.argv[1] && (process.argv[1] === '-' || import.meta.url === pathToFileURL(process.argv[1]).href)) {
  const [mode, ...args] = process.argv.slice(2)
  try {
    requireValid(mode === '--personal-study' && [0, 3].includes(args.length))
    if (!await study(fetch, console.log, pause, args.length ? [studyCase(...args)] : cases)) process.exitCode = 1
  } catch {
    console.error('Usage: node study.mjs --personal-study [US-CPI|US-NFP YYYY-MM YYYY-MM-DD|latest]')
    process.exitCode = 2
  }
}
