import type { Indicator, Release } from '../data/types.ts'
import { csvRows, localDate } from './csv.ts'
import { htmlDocument } from './documents.ts'

const origin = 'https://www.esri.cao.go.jp'
const archive = '/en/sna/data/sokuhou/files/'
const files = '/jp/sna/data/data_list/sokuhou/files/'
const zone = 'Asia/Tokyo'
const base = {
  family: 'JP-GDP', sourceId: 'esri', economy: '日本', dimension: '增长景气', frequency: '季',
  level: 'A', validFrom: null, annualized: false,
} as const
const contribution = { ...base, unit: '百分点', adjustment: '季调', change: '环比贡献' }
const share = { ...base, unit: '%', adjustment: '未季调', change: '现价占比' }

export const jpGdpIndicators: Indicator[] = [
  { ...contribution, id: 'jp.gdp.domestic', name: '内需贡献', basis: '对实际 GDP 季调环比的贡献' },
  { ...contribution, id: 'jp.gdp.external', name: '外需贡献', basis: '净出口对实际 GDP 季调环比的贡献' },
  { ...share, id: 'jp.gdp.consumption', name: '私人消费占比', basis: '当季现价私人最终消费支出占名义 GDP 比例' },
  { ...share, id: 'jp.gdp.investment', name: '企业设备投资占比', basis: '当季现价民间企业设备投资占名义 GDP 比例' },
]

const quarterNames = ['Jan.-Mar.', 'Apr.-Jun.', 'Jul.-Sep.', 'Oct.-Dec.']
const quarters = ['1-3.', '4-6.', '7-9.', '10-12.']
const clock = () => new Date().toISOString()
type Stage = 'first' | 'second' | 'second.revised'

// ESRI switched benchmarks between the two releases for the same quarter.
export function jpGdpBenchmark(period: string, vintage: string) {
  return period < '2025-Q3' || (period === '2025-Q3' && vintage.split('.')[0] === 'first') ? 2015 : 2020
}

// Dates in the ESRI quarterly release schedules. Only these carry a planned clock time.
const dates: Record<string, [string, string]> = {
  '2026-Q1': ['2026-05-19','2026-06-08'], '2026-Q2': ['2026-08-17','2026-09-08'],
  '2026-Q3': ['2026-11-16','2026-12-08'], '2026-Q4': ['2027-02-15','2027-03-09'],
}
function plan(period: string, stage: Stage) {
  if (stage === 'second.revised') return null
  const day = dates[period]?.[stage === 'first' ? 0 : 1]
  return day ? new Date(day + 'T08:50:00+09:00').toISOString() : null
}
export { plan as jpGdpPlan }

function check(ok: unknown): asserts ok {
  if (!ok) throw Error('check_manually')
}

async function read(path: string, request: typeof fetch) {
  const url = origin + path
  const csv = path.endsWith('.csv')
  const limit = csv ? 65_536 : 512 * 1024
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) })
    .catch(() => { throw Error('read_failed') })
  if (response.status !== 200) throw Error('http_' + response.status)
  check(!response.redirected && (!response.url || response.url === url) &&
    Number(response.headers.get('content-length')) <= limit &&
    (csv ? /^(?:text|application)\/csv\b/i : /^text\/html\b/i).test(response.headers.get('content-type') ?? ''))
  const bytes = await response.arrayBuffer().catch(() => { throw Error('read_failed') })
  check(bytes.byteLength <= limit)
  for (const encoding of csv ? ['utf-8', 'shift_jis'] : ['utf-8']) {
    try { return new TextDecoder(encoding, { fatal: true }).decode(bytes) }
    catch { continue }
  }
  throw Error('check_manually')
}

function locate(period: string, stage: Stage) {
  const year = period.slice(0, 4)
  const key = period.slice(2, 4) + period[6]
  const dir = year + '/qe' + key + (stage === 'first' ? '/' : '_2/')
  const suffix = stage === 'second.revised' ? 'r' : ''
  return {
    label: quarterNames[+period[6] - 1] + year,
    menu: archive + dir + 'gdemenuea' + suffix + '.html',
    table: (name: string) => files + dir + 'tables/' + name + key + (stage === 'first' ? '1' : '2') + suffix + '.csv',
  }
}

const clean = (text: string) => text.replace(/\s+/g, ' ').trim()
const monthNames = 'January February March April May June July August September October November December'.split(' ')

function issueDate(doc: Document, period: string, stage: Stage) {
  const { label, menu } = locate(period, stage)
  const name = stage === 'first' ? 'First' : 'Second'
  const revised = stage === 'second.revised' ? ' (Revised)' : ''
  // The archive omits spaces before a few quarter labels and parentheses in 2024.
  const title = ('Quarterly Estimates of GDP for ' + label + ' (The ' + name + ' preliminary Estimates' + revised + ')')
    .replace(/\s/g, '')
  const links = [...doc.querySelectorAll('td a')].filter(e => e.textContent.replace(/\s/g, '') === title || e.getAttribute('href') === menu)
  if (!links.length) return null
  const link = links[0]
  const note = period === '2025-Q3' && stage === 'second'
    ? '*The Benchmark Year Revision of 2020 is introduced from this release.' : ''
  const benchmark = '(Benchmark year=' + jpGdpBenchmark(period, stage) + ')' + note
  check(links.length === 1 && link.textContent.replace(/\s/g, '') === title && link.getAttribute('href') === menu &&
    link.closest('td')!.textContent.replace(/\s/g, '') === title + benchmark.replace(/\s/g, ''))
  const stamp = clean(link.closest('tr')?.cells[0]?.textContent ?? '')
  const parts = /^([A-Z][a-z]+) (\d{1,2}), (20\d\d)$/.exec(stamp)
  check(parts)
  const month = monthNames.findIndex(m => m === parts[1] || m.slice(0, 3) === parts[1]) + 1
  const day = parts[3] + '-' + String(month).padStart(2, '0') + '-' + parts[2].padStart(2, '0')
  check(Number.isFinite(Date.parse(day)) && new Date(day).toISOString().startsWith(day)
    && day.slice(0, 7) > period.slice(0, 5) + String(+period[6] * 3).padStart(2, '0'))
  return day
}

// The year is printed only on Q1 rows. Reject a missing, duplicate or reordered
// quarter, and reject a later vintage that happens to contain the target row.
function data(period: string, text: string, title: string, unit: string) {
  const rows = csvRows(text)
  check(rows.length >= 9 && rows[1][0] === title && rows[1].includes(unit)
    && rows[2][1] === '国内総生産(支出側)' && rows[5][1] === 'GDP(Expenditure Approach)')
  const body = rows.slice(7).filter(r => r[0] && !r[0].startsWith('＊'))
  check(body.length >= 2)
  const first = Number(body[0][0].slice(0, 4))
  for (const [i, row] of body.entries()) {
    const year = first + Math.floor(i / 4)
    check(row[0].replace(/\s/g, '') === (i % 4 === 0 ? year + '/' : '') + quarters[i % 4])
    if (i === body.length - 1) check(period === year + '-Q' + (i % 4 + 1))
  }
  return { rows, current: body.at(-1)!, previous: body.at(-2)! }
}

function value(text: string) {
  check(/^-?(?:\d{1,6}|\d{1,3}(?:,\d{3})+)\.\d$/.test(text.trim()))
  const n = Number(text.replaceAll(',', ''))
  check(Number.isFinite(n))
  return n === 0 ? 0 : n
}

function figures(contributions: string[], rates: string[], amounts: string[]) {
  const qoq = value(contributions[1]), domestic = value(contributions[22]), external = value(contributions[11])
  const annualized = value(rates[1])
  // Both reported growth rates are rounded independently. Use the rounding
  // interval solely to check consistency, never to fill a missing release.
  const bound = (p: number) => 100 * ((1 + p / 100) ** 4 - 1)
  check(Math.abs(domestic + external - qoq) <= 0.100001 && qoq > -100 &&
    annualized >= bound(qoq - 0.05) - 0.05 && annualized <= bound(qoq + 0.05) + 0.05)
  const nominal = value(amounts[1])
  const ratio = (index: number) => {
    const component = value(amounts[index])
    check(nominal > 0 && component >= 0 && component < nominal)
    return 100 * component / nominal
  }
  return { qoq, annualized, domestic, external, consumption: ratio(2), investment: ratio(6) }
}

export function parseJpGdpTables(period: string, contributionCsv: string, annualizedCsv: string, nominalCsv: string,
  stage: Stage = 'second') {
  // The 2015-benchmark sheet prints (%) even for the contribution columns.
  // ESRI explicitly labels this table as contributions in both languages.
  const old = jpGdpBenchmark(period, stage) === 2015
  const c = data(period, contributionCsv,
    'Real, Seasonally Adjusted Series (Contributions to Quarter-to-Quarter Percent Change in GDP)',
    old ? '(%)' : period === '2025-Q3' ? '(%pt)' : '(%,%pt)')
  if (old) check(c.rows[0][0] === '実質季節調整系列(寄与度)')
  const a = data(period, annualizedCsv, 'Real, Seasonally Adjusted Series (Quarter-to-Quarter Percent Change, Annualized)', '(%)')
  const n = data(period, nominalCsv, 'Nominal, Original Series', '(Billion Yen)')
  check(c.rows[2][22] === '国内需要' && c.rows[5][22] === 'DomesticDemand'
    && c.rows[3][11] === '純輸出' && c.rows[6][11] === 'Net Exports'
    && n.rows[2][2] === '民間最終消費支出' && n.rows[5][2] === 'PrivateConsumption'
    && n.rows[2][6] === '民間企業設備' && n.rows[5][6] === 'Private Non-Resi.Investment')
  return {
    current: figures(c.current, a.current, n.current),
    previous: figures(c.previous, a.previous, n.previous),
  }
}

type Values = ReturnType<typeof figures>
function release(period: string, vintage: Stage, day: string, seen: string,
  current: Values, previous: Values, before?: Values): Release {
  const { menu, table } = locate(period, vintage)
  const names = ['kiyo-jk', 'nritu-jk', 'gaku-mg'].map(n => table(n).split('/').at(-1))
  return {
    family: 'JP-GDP', sourceId: 'esri', period, vintage, url: origin + menu, zone,
    locator: day + '，' + jpGdpBenchmark(period, vintage) + ' 年基准，支出法 GDP，' + names.join('、') + '，当季占比按名义原系列计算' +
      (period === '2025-Q3' && vintage === 'second' ? '，由本版换基，初报不可直接比较' : '') +
      (vintage === 'second.revised' ? '，二次速报修订' : ''),
    plannedAt: plan(period, vintage), releasedAt: null, firstSeenAt: seen, knownAt: seen, timeBasis: 'retrieval',
    observations: (Object.keys(current) as (keyof Values)[]).map(key => ({
      indicatorId: 'jp.gdp.' + key, period, value: current[key], previous: previous[key], before: before?.[key] ?? null,
    })),
  }
}

// 本项目摘编自日本内阁府 ESRI 两次速报。占比由各自名义原系列计算。
const firstQ3 = {
  qoq: 0, annualized: -0.1, domestic: 0.6, external: -0.6,
  consumption: 100 * 89993.4 / 168693.3, investment: 100 * 32724.2 / 168693.3,
}
export const jpGdpSample = [
  release('2026-Q3', 'first', '2026-11-16', '2026-12-28T06:09:27.300Z', firstQ3, {
    qoq: 0.4, annualized: 1.7, domestic: -0.2, external: 0.6,
    consumption: 100 * 89205.8 / 170273.3, investment: 100 * 29993.4 / 170273.3,
  }),
  release('2026-Q3', 'second', '2026-12-08', '2026-12-28T06:09:28.075Z', {
    qoq: -0.2, annualized: -0.8, domestic: 0.5, external: -0.7,
    consumption: 100 * 90981.8 / 170414.2, investment: 100 * 33236.1 / 170414.2,
  }, {
    qoq: 0.6, annualized: 2.2, domestic: -0.3, external: 0.8,
    consumption: 100 * 90008.8 / 171753.3, investment: 100 * 30412.5 / 171753.3,
  }, firstQ3),
]

export async function fetchJpGdp(period: string, request: typeof fetch = fetch): Promise<Release[]> {
  check(/^20\d\d-Q[1-4]$/.test(period))
  const year = period.slice(0, 4)
  const today = localDate(zone, clock())
  if (period.slice(0, 5) + String(+period[6] * 3).padStart(2, '0') >= today.slice(0, 7)
    || (plan(period, 'first') ?? '') > clock()) throw Error('not_due')
  const doc = htmlDocument(await read(archive + year + '/toukei_' + year + '.html', request))
  check(doc.querySelector('h1')?.textContent.trim() === 'Quarterly Estimates of GDP - Release Archive - ' + year)
  const issued = { first: issueDate(doc, period, 'first'), second: issueDate(doc, period, 'second'),
    'second.revised': issueDate(doc, period, 'second.revised') }
  check(!issued.second || (issued.first && issued.first < issued.second))
  check(!issued['second.revised'] || (issued.second && issued.second < issued['second.revised']))
  const rows: Release[] = []
  let preceding: Values | undefined
  for (const stage of ['first', 'second', 'second.revised'] as const) {
    const day = issued[stage]
    if (!day || day > today || (plan(period, stage) ?? '') > clock()) break
    const { menu, table, label } = locate(period, stage)
    const page = htmlDocument(await read(menu, request))
    const number = stage === 'first' ? '1st' : '2nd'
    const revised = stage === 'second.revised' ? ' (Revised)' : ''
    check(clean(page.querySelector('h1')?.textContent ?? '') === label + ' (The ' + number + ' preliminary' + revised + ')')
    const paths = ['kiyo-jk', 'nritu-jk', 'gaku-mg'].map(table)
    for (const path of paths) check(page.querySelectorAll('a[href="' + path + '"]').length === 1)
    const { current, previous } = parseJpGdpTables(period, await read(paths[0], request),
      await read(paths[1], request), await read(paths[2], request), stage)
    const before = rows.length && jpGdpBenchmark(period, rows.at(-1)!.vintage) === jpGdpBenchmark(period, stage)
      ? preceding : undefined
    rows.push(release(period, stage, day, clock(), current, previous, before))
    preceding = current
  }
  return rows
}
