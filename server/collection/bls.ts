import { archive, parseRelease } from '../../scripts/phase-1/bls.mjs'
import type { Observation, Release } from '../data/types.ts'
import { blsCalendar, checkEmbargo, embargoAt, zone } from './blsCalendar.ts'
import { htmlDocument } from './documents.ts'

export async function fetchBlsText(family: 'US-CPI' | 'US-NFP', date: string, period: string, request: typeof fetch) {
  checkEmbargo(date, period)
  const response = await request(archive(family, date), {
    headers: { 'User-Agent': 'macroeconomic-report/0.1 (personal study)' },
    redirect: 'error', signal: AbortSignal.timeout(20_000),
  }).catch(() => { throw new Error('read_failed') })
  if (response.status !== 200) throw new Error('http_' + response.status)
  if (Number(response.headers.get('content-length')) > 4_194_304) throw new Error('check_manually')
  return response.text().catch(() => { throw new Error('read_failed') })
}

export function blsBody(raw: string) {
  if (!raw || typeof raw !== 'string' || raw.length > 4_194_304) throw new Error('check_manually')
  const doc = htmlDocument(raw)
  for (const br of doc.querySelectorAll('br')) br.replaceWith(' ')
  for (const element of doc.querySelectorAll('td, th, caption, p, h1, h2, h3, pre, div')) element.append(' ')
  return { doc, text: doc.body.textContent.replace(/[−–—]/g, '-').replace(/\s+/g, ' ') }
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('check_manually')
}

function headerMatches(cell: string, period: string, back: number) {
  const date = new Date(Date.UTC(+period.slice(0, 4), +period.slice(5) - 1 - back, 1))
  const month = date.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })
  const match = /^([A-Za-z]+)\.?\s*(\d{4})(?:\s*\(p\))?$/.exec(cell)
  return match && +match[2] === date.getUTCFullYear()
    && [month, month.slice(0, 3), ...(month === 'September' ? ['Sept'] : [])].includes(match[1])
}

// Scope all fields to the two seasonally adjusted summary tables. Detail tables
// repeat labels for other populations, frequencies and adjustment bases.
function summary(doc: Document, title: string, period: string) {
  const clean = (value: string) => value.replace(/\s+/g, ' ').trim().replace(/[−–—]/g, '-')
  const tables = Array.from(doc.querySelectorAll('table')).filter(t => clean(t.caption?.textContent ?? '').startsWith(title))
  if (!tables.length) return []
  check(tables.length === 1)
  const [header, ...rows] = Array.from(tables[0].rows, tr => Array.from(tr.cells, cell => clean(cell.textContent)))
  check(header?.[0] === 'Category' && [12, 2, 1, 0].every((back, i) => headerMatches(header[i + 1], period, back)))
  return rows
}

function one(rows: string[][], name: string) {
  const matches = rows.filter(r => r[0] === name)
  check(matches.length <= 1)
  return matches[0]
}

const householdTitle = 'Summary table A. Household data, seasonally adjusted'
const establishmentTitle = 'Summary table B. Establishment data, seasonally adjusted'
const industryTitle = 'EMPLOYMENT BY SELECTED INDUSTRY (Over-the-month change, in thousands)'
const earningsTitle = 'HOURS AND EARNINGS ALL EMPLOYEES'

function extras(household: string[][], establishment: string[][], period: string, payrolls: number[]): Observation[] {
  const observations: Observation[] = []
  for (const [name, indicatorId] of [['Unemployment rate', 'us.unemployment'], ['Participation rate', 'us.participation']]) {
    const r = one(household, name)
    if (!r || r[4] === '-') continue
    check(r.length === 6 && /^\d+\.\d$/.test(r[4]) && +r[4] <= 100)
    const previous = r[3] === '-' ? null : +r[3]
    if (previous !== null) {
      check(/^\d+\.\d$/.test(r[3]) && previous <= 100 && /^[+-]?\d+\.\d$/.test(r[5])
        && Math.round((+r[4] - previous) * 10) === +r[5] * 10)
    }
    observations.push({ indicatorId, period, value: +r[4], previous, before: null })
  }

  const section = establishment.findIndex(r => r[0] === industryTitle)
  if (section !== -1) {
    const total = establishment[section + 1]
    const priv = establishment[section + 2]
    check(total?.length === 5 && total[0] === 'Total nonfarm'
      && payrolls.every((n, i) => /^[+-]?\d+$/.test(total[i + 2]) && +total[i + 2] * 1000 === n))
    if (priv?.[0] === 'Total private' && priv[4] !== '-') {
      check(priv.length === 5 && /^[+-]?\d+$/.test(priv[4]) && (priv[3] === '-' || /^[+-]?\d+$/.test(priv[3])))
      observations.push({ indicatorId: 'us.payrolls.private', period, value: +priv[4] * 1000,
        previous: priv[3] === '-' ? null : +priv[3] * 1000, before: null })
    }
  }
  const earnings = establishment.findIndex(r => r[0] === earningsTitle)
  if (earnings !== -1 && establishment[earnings + 1]?.[0] === 'Total private') {
    const wage = one(establishment.slice(earnings + 2, earnings + 4), 'Average hourly earnings')
    if (wage && wage[4] !== '-') {
      check(wage.length === 5 && /^\$\d+\.\d\d$/.test(wage[4]) && (wage[3] === '-' || /^\$\d+\.\d\d$/.test(wage[3])))
      observations.push({ indicatorId: 'us.hourly_earnings', period, value: +wage[4].slice(1),
        previous: wage[3] === '-' ? null : +wage[3].slice(1), before: null })
    }
  }
  return observations
}

function jobs(date: string, period: string, raw: string, supplied: boolean): Release {
  const releasedAt = checkEmbargo(date, period)
  const { doc, text } = blsBody(raw)
  // Normalize only explicit signed numbers. "Changed little" alone never means zero.
  const normalized = text
    .replace(/Total nonfarm payroll employment (rose|grew|fell|declined) by /g, (_, verb) =>
      'Total nonfarm payroll employment ' + (['rose', 'grew'].includes(verb) ? 'increased' : 'decreased') + ' by ')
    .replace(/Total nonfarm payroll employment (?:was (?:essentially )?unchanged|changed little) in (\w+) \(([+-])([\d,]+)\)/g,
      (_, month, sign, n) => `Total nonfarm payroll employment ${sign === '-' ? 'decreased' : 'increased'} by ${n} in ${month}`)
  const parsed = parseRelease('US-NFP', date, period, normalized)
  check('payrollChange' in parsed && parsed.revisions.length === 2)
  const [earlier, prior] = parsed.revisions
  const extra = extras(summary(doc, householdTitle, period), summary(doc, establishmentTitle, period), period, [earlier.after, prior.after, parsed.payrollChange])
  const indicatorId = 'us.payrolls.change'
  const seen = new Date().toISOString()
  return {
    family: 'US-NFP', period, vintage: 'initial', sourceId: 'bls', url: parsed.source,
    locator: parsed.releaseId + '，首段、往期修订段' + (extra.length ? '及季调摘要表' : '') + (supplied ? '（提供的原稿文本）' : ''),
    zone, timeBasis: 'embargo', releasedAt, firstSeenAt: seen, knownAt: seen,
    plannedAt: blsCalendar.find(plan => plan.family === 'US-NFP' && plan.period === period)?.plannedAt ?? null,
    observations: [
      { indicatorId, period, value: parsed.payrollChange, previous: prior.after, before: null },
      ...parsed.revisions.map(r => ({ indicatorId, period: r.period, value: r.after, previous: null, before: r.before })),
      ...extra,
    ],
  }
}

export function parseNfp(date: string, period: string, raw: string): Release {
  return jobs(date, period, raw, true)
}

// pdfplumber concatenates some labels. Preserve line and column boundaries,
// and check the two year/month headers before reusing the HTML cell checks.
// This is an offline comparison only. It returns no ingestible Release.
export function checkNfpPdfText(date: string, period: string, text: string) {
  const primary = parseNfp(date, period, text)
  const lines = text.replace(/[−–—]/g, '-').split(/\r?\n/).map(s => s.trim()).filter(Boolean)
  const compact = (s: string) => s.replace(/\s+/g, '')
  const markers = lines.map(compact)
  function section(title: string) {
    const i = markers.indexOf(compact(title))
    check(i >= 0 && markers.lastIndexOf(compact(title)) === i)
    return i
  }
  const a = section(householdTitle), b = section(establishmentTitle)
  const industry = section('EMPLOYMENT BY SELECTED INDUSTRY')
  const earnings = section('HOURS AND EARNINGS')
  check(a < b && b < industry && industry < earnings && markers[industry + 1] === '(Over-the-monthchange,inthousands)'
    && markers[earnings + 1] === 'ALLEMPLOYEES' && markers[earnings + 2] === 'Totalprivate')
  const dates = [12, 2, 1, 0].map(back => new Date(Date.UTC(+period.slice(0, 4), +period.slice(5) - 1 - back, 1)))
  const years = dates.map(d => d.getUTCFullYear()).join('')
  const months = dates.map(d => d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }) + '.')
  const previous = months[2] + dates[2].getUTCFullYear(), current = months[3] + dates[3].getUTCFullYear()
  const header = (start: number, end: number) => markers.slice(start, end).join('').replaceAll('Sept.', 'Sep.')
  check(header(a + 1, a + 7) === '[Numbersinthousands]Changefrom:' + months.join('') + 'Category' + previous + '-' + years + current)
  check(header(b + 1, industry) === months.join('') + 'Category' + years.slice(0, 12) + 'p' + years.slice(12) + 'p')
  function cells(start: number, end: number, name: string) {
    const rows = lines.slice(start, end).map(line => line.split(/\.{3,}/)).filter(
      row => row.length === 2 && compact(row[0]) === compact(name))
    check(rows.length === 1)
    return [name, ...rows[0][1].trim().split(/\s+/)]
  }
  const demography = ['Participation rate', 'Unemployment rate'].map(name => cells(a + 7, b, name))
  const business = [[industryTitle], cells(industry + 2, industry + 3, 'Total nonfarm'),
    cells(industry + 3, industry + 4, 'Total private'), [earningsTitle], ['Total private'],
    cells(earnings + 3, earnings + 5, 'Average hourly earnings')]
  const [now, earlier, prior] = primary.observations
  const other = extras(demography, business, period, [earlier.value, prior.value, now.value])
  check(other.length === 4)
  return { period, date, releaseId: primary.locator.split('，')[0], confirmsRelease: false,
    observations: [now, earlier, prior, ...other] }
}

export async function fetchNfp(date: string, period: string, request: typeof fetch = fetch): Promise<Release> {
  return jobs(date, period, await fetchBlsText('US-NFP', date, period, request), false)
}

// Replay only. An indexed excerpt is not a downloaded or authenticated first release.
export const blsSample: Release[] = [
  {
    family: 'US-NFP', period: '2026-10', vintage: 'indexed', sourceId: 'bls', zone,
    url: archive('US-NFP', '2026-11-06'),
    locator: 'USDL-26-1632，公开索引中的摘要表 A、B 及修订段，与 JEC 月表交叉核对，未取得完整原稿',
    timeBasis: 'embargo', releasedAt: embargoAt('2026-11-06'), plannedAt: null,
    firstSeenAt: null, knownAt: embargoAt('2026-11-06'),
    observations: [
      { indicatorId: 'us.payrolls.change', period: '2026-10', value: 165000, previous: 60000, before: null },
      { indicatorId: 'us.payrolls.change', period: '2026-08', value: 186000, previous: null, before: 133000 },
      { indicatorId: 'us.payrolls.change', period: '2026-09', value: 60000, previous: null, before: 29000 },
      { indicatorId: 'us.unemployment', period: '2026-10', value: 4.1, previous: 4.2, before: null },
      { indicatorId: 'us.participation', period: '2026-10', value: 61.9, previous: 61.8, before: null },
      { indicatorId: 'us.payrolls.private', period: '2026-10', value: 159000, previous: 78000, before: null },
      { indicatorId: 'us.hourly_earnings', period: '2026-10', value: 38, previous: 37.86, before: null },
    ],
  },
  {
    family: 'US-CPI', period: '2026-11', vintage: 'release', sourceId: 'bls', zone,
    url: archive('US-CPI', '2026-12-10'), locator: 'USDL-26-1764，第一阶段已核首段和表 A',
    timeBasis: 'embargo', releasedAt: embargoAt('2026-12-10'), plannedAt: null,
    firstSeenAt: null, knownAt: embargoAt('2026-12-10'),
    observations: [
      { indicatorId: 'us.cpi.mom', period: '2026-11', value: -0.1, previous: 0.4, before: null },
      { indicatorId: 'us.cpi.yoy', period: '2026-11', value: 3.7, previous: null, before: null },
      { indicatorId: 'us.core_cpi.mom', period: '2026-11', value: 0.2, previous: 0.3, before: null },
      { indicatorId: 'us.core_cpi.yoy', period: '2026-11', value: 2.9, previous: null, before: null },
    ],
  },
]
