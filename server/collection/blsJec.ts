import type { Observation, Release } from '../data/types.ts'
import { zone } from './blsCalendar.ts'
import { htmlDocument } from './documents.ts'

// Independent congressional compilation, never a substitute for the BLS archive.
const url = 'https://www.jec.senate.gov/wp-content/uploads/Monthly-Employment-Update-website.html'

function evidence(period: string, observations: Observation[], at: string, supplied: boolean): Release {
  return {
    family: 'US-NFP', period, sourceId: 'jec', vintage: 'jec', url, zone, observations,
    locator: '美国国会联合经济委员会，就业月表 1–3，仅作旁证' + (supplied ? '（提供的文本）' : ''),
    plannedAt: null, releasedAt: null, timeBasis: 'retrieval', firstSeenAt: at, knownAt: at,
  }
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('check_manually')
}

function monthly(period: string, back: number) {
  check(/^20\d\d-(0[1-9]|1[012])$/.test(period))
  const d = new Date(Date.UTC(+period.slice(0, 4), +period.slice(5) - 1 - back, 1))
  const label = (month: 'short' | 'long') => d.toLocaleString('en-US', { timeZone: 'UTC', month, year: 'numeric' })
  return { period: d.toISOString().slice(0, 7), name: label('long'), short: label('short') }
}

function parse(period: string, raw: string, supplied: boolean) {
  const [now, prior, earlier] = [0, 1, 2].map(n => monthly(period, n))
  check(typeof raw === 'string' && raw.length <= 8_388_608)
  const doc = htmlDocument(raw)
  const clean = (s: string) => s.replace(/\s+/g, ' ').replace(/−/g, '-').trim()
  const text = clean(doc.body.textContent)
  check(text.includes(now.name + ' | Released') && text.includes('Bureau of Labor Statistics')
    && text.includes('monthly figures are seasonally adjusted'))
  const rows = Array.from(doc.querySelectorAll('table'), table =>
    Array.from(table.rows, tr => Array.from(tr.cells, cell => clean(cell.textContent))))
  function row(marker: string, name: string, revisions = false) {
    const tables = rows.filter(table => table.some(r => r[0] === marker))
    check(tables.length === 1)
    const [header, ...table] = tables[0]
    const columns = revisions ? ['1st', '2nd', '3rd'] : [now.short, prior.short, 'M/M change']
    check(columns.every((label, i) => header[i + 1] === label))
    const matches = table.slice(table.findIndex(r => r[0] === marker)).filter(r => r[0] === name)
    check(matches.length === 1)
    return matches[0]
  }
  function jobs(s: string) {
    check(/^[+-]?\d+K$/.test(s))
    const value = Number(s.slice(0, -1)) * 1000
    check(Number.isSafeInteger(value))
    return value
  }
  function count(label: string) {
    const [, current, previous, delta] = row('Payroll jobs', label)
    check([current, previous].every(v => /^\d+\.\d{3}M$/.test(v)))
    const change = jobs(delta)
    check(Math.round((parseFloat(current) - parseFloat(previous)) * 1e6) === change)
    return change
  }
  function rate(marker: string, name: string, indicatorId: string): Observation {
    const [, current, previous, delta] = row(marker, name)
    check([current, previous].every(v => /^\d+\.\d%$/.test(v) && parseFloat(v) <= 100))
    check(/^[+-]?\d+\.\dpp$/.test(delta) && Math.round((parseFloat(current) - parseFloat(previous)) * 10) === parseFloat(delta) * 10)
    return { indicatorId, period, value: parseFloat(current), previous: parseFloat(previous), before: null }
  }
  const total = count('Nonfarm')
  const priv = count('Private')
  const revisions = (name: string) => row('Nonfarm jobs added', name, true)
  check(total === priv + count('Government') && total === jobs(revisions(now.name)[1]))
  const last = revisions(prior.name)
  const older = revisions(earlier.name)
  const [, wage, prevWage] = row('All employees', 'Hourly earnings')
  check([wage, prevWage].every(v => /^\$\d+\.\d\d$/.test(v)))
  const indicatorId = 'us.payrolls.change'
  return evidence(period, [
    { indicatorId, period, value: total, previous: jobs(last[2]), before: null },
    { indicatorId, period: earlier.period, value: jobs(older[3]), previous: null, before: jobs(older[2]) },
    { indicatorId, period: prior.period, value: jobs(last[2]), previous: null, before: jobs(last[1]) },
    rate('Unemployment', 'Official rate (U-3)', 'us.unemployment'),
    rate('Labor force participation rate', '16 years and over', 'us.participation'),
    { indicatorId: 'us.payrolls.private', period, value: priv, previous: null, before: null },
    { indicatorId: 'us.hourly_earnings', period, value: +wage.slice(1), previous: +prevWage.slice(1), before: null },
  ], new Date().toISOString(), supplied)
}

export function parseJecJobs(period: string, raw: string): Release {
  return parse(period, raw, true)
}

export async function fetchJecJobs(period: string, request: typeof fetch = fetch): Promise<Release> {
  monthly(period, 0)
  const res = await request(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) })
    .catch(() => { throw new Error('read_failed') })
  if (res.status !== 200) throw new Error('http_' + res.status)
  check(/^text\/html\b/i.test(res.headers.get('content-type') ?? '') && Number(res.headers.get('content-length')) <= 8_388_608)
  return parse(period, await res.text().catch(() => { throw new Error('read_failed') }), false)
}

// Publicly indexed October edition. The site rotates the file. No received-at timestamp was available.
export const jecSample: Release[] = [{
  ...evidence('2026-10', [
    { indicatorId: 'us.payrolls.change', period: '2026-10', value: 165000, previous: 60000, before: null },
    { indicatorId: 'us.payrolls.change', period: '2026-08', value: 186000, previous: null, before: 133000 },
    { indicatorId: 'us.payrolls.change', period: '2026-09', value: 60000, previous: null, before: 29000 },
    { indicatorId: 'us.unemployment', period: '2026-10', value: 4.1, previous: 4.2, before: null },
    { indicatorId: 'us.participation', period: '2026-10', value: 61.9, previous: 61.8, before: null },
    { indicatorId: 'us.payrolls.private', period: '2026-10', value: 159000, previous: null, before: null },
    { indicatorId: 'us.hourly_earnings', period: '2026-10', value: 38, previous: 37.86, before: null },
  ], '2026-12-27T19:04:13.704Z', true),
  locator: 'JEC 2026 年 10 月就业月表 1–3，公开索引核对时刻，仅作旁证', firstSeenAt: null,
}]
