import type { Observation, Release } from '../data/types.ts'
import { blsCalendar, zone } from './blsCalendar.ts'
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
  const [now, prior] = [0, 1].map(n => monthly(period, n))
  check(typeof raw === 'string' && raw.length <= 8_388_608)
  const doc = htmlDocument(raw)
  const clean = (s: string) => s.replace(/\s+/g, ' ').replace(/−/g, '-').trim()
  const text = clean(doc.body.textContent)
  check(text.includes(reportHeading('US-NFP', period).heading) && text.includes('Bureau of Labor Statistics')
    && text.includes('monthly figures are seasonally adjusted'))
  const rows = Array.from(doc.querySelectorAll('table'), table =>
    Array.from(table.rows, tr => Array.from(tr.cells, cell => clean(cell.textContent))))
  return employment(period, supplied, (marker, name, revisions) => {
    const tables = rows.filter(table => table.some(r => r[0] === marker))
    check(tables.length === 1)
    const [header, ...table] = tables[0]
    const columns = revisions ? ['1st', '2nd', '3rd'] : [now.short, prior.short, 'M/M change']
    check(columns.every((label, i) => header[i + 1] === label))
    const matches = table.slice(table.findIndex(r => r[0] === marker)).filter(r => r[0] === name)
    check(matches.length === 1)
    return matches[0]
  })
}

function employment(period: string, supplied: boolean, row: (marker: string, name: string, revisions?: boolean) => string[]) {
  const [now, prior, earlier] = [0, 1, 2].map(n => monthly(period, n))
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

export const jecDirectory = 'https://www.jec.senate.gov/pages_rep/republicans/data/'
const uploads = 'https://www.jec.senate.gov/wp-content/uploads/'
export const jecReports = {
  'US-NFP': uploads + 'Monthly-Employment-Update-PDF.pdf',
  'US-CPI': uploads + 'Monthly-Inflation-Update-PDF.pdf',
}

function between(text: string, from: string, to: string) {
  const start = text.indexOf(from)
  const end = text.indexOf(to, start + from.length)
  check(start >= 0 && start === text.lastIndexOf(from) && end > start)
  return text.slice(start + from.length, end).trim()
}

// Read table 1 only. Table 2 repeats CPI labels alongside Cleveland Fed model estimates.
function inflation(period: string, text: string) {
  const [now, prior, year] = [0, 1, 12].map(n => monthly(period, n))
  const data = between(text, 'Table 1. Consumer Price Index inflation', 'Table 2.')
  check(data.startsWith(now.short + ' ' + prior.short) && data.includes(year.short)
    && text.includes('Core CPI-U excludes food and energy'))
  const monthlyRows = between(data, 'Month-over-month inflation', 'Year-over-year inflation')
  const annualRows = data.split('Year-over-year inflation')
  check(annualRows.length === 2)
  const observations: Observation[] = []
  for (const [i, rows] of [monthlyRows, annualRows[1].trim()].entries()) {
    const label = i ? year : prior
    const prose = between(text.split('Table 1.')[0], 'From ' + label.name + ' to ' + now.name + ':', i ? 'Note:' : 'From ' + year.name)
    const matches = [...rows.matchAll(/(?:^|pp )(Core )?Consumer Price Index ([+-]?\d+\.\d{2})% ([+-]?\d+\.\d{2})% ([+-]?\d+\.\d{2})pp/g)]
    // Require full row labels. Food and energy labels share the same suffix.
    check(matches.length === 2 && matches[0].index === 0 && !matches[0][1] && matches[1][1])
    for (const [k, match] of matches.entries()) {
      const value = Number(match[2]), previous = Number(match[3])
      const description = (k ? 'Core' : 'Headline') + ' CPI-U inflation was ' + match[2] + ' percent.'
      check(prose.includes(description) && Math.abs(value - previous - Number(match[4])) <= 0.010001)
      observations.push({ indicatorId: (k ? 'us.core_cpi.' : 'us.cpi.') + (i ? 'yoy' : 'mom'),
        period, value, previous, before: null })
    }
  }
  return observations
}

function employmentPdf(period: string, text: string) {
  const header = monthly(period, 0).short + ' ' + monthly(period, 1).short + ' M/M change'
  const labor = between(text, 'Table 1. Labor Indicators', 'Table 2.')
  const earnings = between(text, 'Table 2. Earnings Indicators', 'Table 3.')
  const revisions = between(text, 'Table 3. Revisions', 'Table 4.')
  check(labor.startsWith(header) && earnings.startsWith(header) && revisions.startsWith('1st 2nd 3rd Net revision'))
  const jobs = revisions.split('Nonfarm jobs added ')
  check(jobs.length === 2)
  const sections = new Map([
    ['Payroll jobs', between(labor, 'Payroll jobs', 'Unemployment')],
    ['Unemployment', between(labor, 'Unemployment', 'Labor force participation rate')],
    ['Labor force participation rate', between(labor, 'Labor force participation rate', 'Prime age')],
    ['All employees', between(earnings, 'All employees', 'Weekly earnings')],
    ['Nonfarm jobs added', jobs[1]],
  ])
  return employment(period, true, (marker, name, revision) => {
    const part = sections.get(marker)
    check(part && part.split(name + ' ').length === 2)
    const fields = part.split(name + ' ')[1].split(' ')
    if (revision) {
      const n = [0, 1, 2].findIndex(back => monthly(period, back).name === name) + 1
      check(n > 0 && fields.slice(0, n).every(x => /^[+-]?\d+K$/.test(x)))
      if (n > 1) check(/^[+-]?\d+K$/.test(fields[n]) && parseInt(fields[n]) === parseInt(fields[n - 1]) - parseInt(fields[0]))
    }
    return [name, ...fields.slice(0, 3)]
  }).observations
}

function reportHeading(family: keyof typeof jecReports, period: string) {
  const plan = blsCalendar.find(p => p.family === family && p.period === period)
  check(plan?.plannedAt && Date.now() >= Date.parse(plan.plannedAt))
  const date = new Date(plan.date).toLocaleDateString('en-US', { month: 'long', day: '2-digit', year: 'numeric', timeZone: 'UTC' })
  return { heading: monthly(period, 0).name + ' | Released ' + date, date: plan.date }
}

// The Congressional PDF URLs roll forward. Never bind a stale report to a
// requested month. The date printed on it is not our own discovery time.
export function parseJecReport(family: keyof typeof jecReports, period: string, raw: string,
  origin: 'pdf' | 'index' = 'pdf'): Release {
  check(Object.hasOwn(jecReports, family) && raw.length <= 1_048_576)
  const text = raw.replace(/\s+/g, ' ').replace(/[−–]/g, '-').trim()
  const { heading, date } = reportHeading(family, period)
  const jobs = family === 'US-NFP'
  check(text.startsWith((jobs ? 'Employment Situation ' : '') + heading + ' ')
    && text.includes('Source: Bureau of Labor Statistics;') && text.includes('JEC Republicans calculations')
    && text.includes('monthly figures are seasonally adjusted'))
  const observations = jobs ? employmentPdf(period, text) : inflation(period, text)
  return {
    ...evidence(period, observations, new Date().toISOString(), true), family, url: jecReports[family],
    locator: '美国国会联合经济委员会，' + (jobs ? '就业月报表 1–3' : '通胀月报表 1') +
      '，' + date + (origin === 'index' ? '（公开 PDF 索引文本）' : '（本地 PDF）') + '，仅作旁证',
  }
}
