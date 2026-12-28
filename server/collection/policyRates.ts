import type { Indicator, Release, Source } from '../data/types.ts'
import { validPeriod } from '../data/store.ts'
import { localDate, validateMonth } from './csv.ts'
import { htmlDocument } from './documents.ts'
import { fetchPdfText } from './pdfText.ts'

export const policyRateSources: Source[] = [
  { id: 'fomc', name: 'Federal Open Market Committee', usage: '美联储会议声明与同期实施说明交叉核对，记录决议日及执行日。' },
  { id: 'ecb-policy', name: 'European Central Bank, monetary policy decisions',
    usage: '欧洲中央银行政策决定和官方利率表。本项目摘录会议利率，另行计算政策利差。' },
  { id: 'boj-policy', name: 'Bank of Japan, monetary policy releases',
    usage: '日本银行货币政策决定。项目摘编无担保隔夜拆借利率操作目标，保留原稿出处。' },
]

const terms = {
  dimension: '货币流动性', frequency: '会议', change: '利率水平', unit: '%', adjustment: '不适用',
  annualized: false, level: 'S', validFrom: null,
} as const
const fed = { ...terms, family: 'US-FFR', sourceId: 'fomc', economy: '美国' }
const ecb = { ...terms, family: 'EA-RATES', sourceId: 'ecb-policy', economy: '欧元区' }
const boj = { ...terms, family: 'JP-RATE', sourceId: 'boj-policy', economy: '日本' }
export const policyRateIndicators: Indicator[] = [
  { ...fed, id: 'us.ffr.lower', name: '联邦基金目标区间下限', basis: 'FOMC 目标区间下端，按决议日并列明执行日' },
  { ...fed, id: 'us.ffr.upper', name: '联邦基金目标区间上限', basis: 'FOMC 目标区间上端，按决议日并列明执行日' },
  { ...ecb, id: 'ea.dfr', name: '存款便利利率 DFR', basis: '存款便利利率，按决议日并列明生效日' },
  { ...ecb, id: 'ea.mro', name: '主要再融资利率', basis: '主要再融资操作固定利率，按决议日并列明生效日' },
  { ...boj, id: 'jp.policy_rate', name: '日银政策利率', basis: '无担保隔夜拆借利率目标附近水平，按会议决议日' },
]

const fedRoot = 'https://www.federalreserve.gov'
const ecbRoot = 'https://www.ecb.europa.eu'
const bojRoot = 'https://www.boj.or.jp'
const fedZone = 'America/New_York'
const ecbZone = 'Europe/Berlin'
const bojZone = 'Asia/Tokyo'
const calendar = fedRoot + '/monetarypolicy/fomccalendars.htm'
const ecbHistory = ecbRoot + '/stats/policy_and_exchange_rates/key_ecb_interest_rates/html/index.en.html'
const ecbTitle = 'Monetary policy decisions'
const fedPath = (day: string) => '/newsevents/pressreleases/monetary' + day.replaceAll('-', '') + 'a'
const bojPath = (day: string) => '/en/mopo/mpmdeci/mpr_' + day.slice(0, 4) + '/k' + day.replaceAll('-', '').slice(2) + 'a.pdf'
const clean = (s: string) => s.replace(/[‐‑]/g, '-').replace(/\s+/g, ' ').trim()
const monthName = new Intl.DateTimeFormat('en', { month: 'long', timeZone: 'UTC' })
const months = Array.from({ length: 12 }, (_, i) => monthName.format(Date.UTC(2000, i, 1)))

function check(ok: unknown): asserts ok {
  if (!ok) throw Error('check_manually')
}

function one(doc: Document, selector: string) {
  const nodes = doc.querySelectorAll(selector)
  check(nodes.length === 1)
  return clean(nodes[0].textContent)
}

function date(s: string) {
  const normalized = s.replace(/^([A-Z][a-z]+) (\d{1,2}), /, '$2 $1 ')
  const m = /^(\d{1,2}) ([A-Z][a-z]+) (20\d\d)$/.exec(normalized)
  check(m)
  const month = months.indexOf(m[2]) + 1
  const result = m[3] + '-' + String(month).padStart(2, '0') + '-' + m[1].padStart(2, '0')
  check(validPeriod(result))
  return result
}

function target(month: string, zone: string) {
  validateMonth(month)
  check(/^20/.test(month))
  const today = localDate(zone, new Date().toISOString())
  if (month > today.slice(0, 7)) throw Error('not_due')
  return today
}

// Read only URLs built below from the dated, official directories. A missing
// linked document is a pending release, not a reason to try another edition.
async function page(url: string, request: typeof fetch) {
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) })
    .catch(() => { throw Error('read_failed') })
  if (response.status !== 200) throw Error('http_' + response.status)
  const limit = 1_048_576
  check(response.body && /^text\/html\b/i.test(response.headers.get('content-type') ?? '')
    && Number(response.headers.get('content-length')) <= limit)
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for await (const chunk of response.body) {
      size += chunk.byteLength
      if (size > limit) break
      chunks.push(chunk)
    }
  } catch { throw Error('read_failed') }
  check(size && size <= limit)
  return htmlDocument(Buffer.concat(chunks).toString('utf8'))
}

function decision(source: Pick<Indicator, 'family' | 'sourceId'>, zone: string, period: string, url: string, locator: string,
  seen: string, values: [string, number][], releasedAt: string | null = null): Release {
  check(validPeriod(period) && period.length === 10 && period <= localDate(zone, seen)
    && (!releasedAt || releasedAt <= seen))
  return {
    family: source.family, sourceId: source.sourceId, zone, period, vintage: 'release', url, locator,
    plannedAt: null, releasedAt, timeBasis: releasedAt ? 'embargo' : 'retrieval', firstSeenAt: seen, knownAt: seen,
    observations: values.map(([indicatorId, value]) => ({ indicatorId, period, value, previous: null, before: null })),
  }
}

// A single meeting decision may mention other rates and minority proposals.
// Compare the adopted target with the accompanying directive to the Desk.
function fraction(s: string) {
  const m = /^(?:(\d{1,2})-)?(1\/4|1\/2|3\/4)$/.exec(s)
  if (m) return Number(m[1] ?? 0) + Number(m[2][0]) / Number(m[2][2])
  check(/^\d{1,2}(?:\.\d{1,3})?$/.test(s))
  return Number(s)
}

function fedDecision(day: string, statement: Document, note: Document): Release {
  const path = fedPath(day)
  const title = one(note, 'h3')
  check(one(statement, 'h3.title') === 'Federal Reserve issues FOMC statement'
    && date(one(statement, '.article__time')) === day && date(one(note, '.article__time')) === day
    && title.startsWith('Implementation Note issued ') && date(title.slice('Implementation Note issued '.length)) === day
    && statement.querySelector('a[href="' + path + '1.htm"]') && note.querySelector('a[href="' + path + '.htm"]'))
  const time = /^For release at 2:00 p\.m\. (EST|EDT)$/.exec(one(statement, '.releaseTime'))
  check(time)
  const at = new Date(day + 'T14:00:00' + (time[1] === 'EST' ? '-05:00' : '-04:00'))
  check(new Intl.DateTimeFormat('en-GB', { timeZone: fedZone, hour: '2-digit' }).format(at) === '14')
  const ranges = [...clean(statement.body.textContent).matchAll(
    /Committee decided to (?:maintain|raise|lower) the target range for the federal funds rate (?:by [\d/.-]+ percentage points? )?(?:at|to) ([\d/.-]+) to ([\d/.-]+) percent\b/g)]
  const directs = [...clean(note.body.textContent).matchAll(
    /Effective ([A-Za-z]+ \d{1,2}, 20\d\d), the Federal Open Market Committee directs the Desk to: ?Undertake open market operations as necessary to maintain the federal funds rate in a target range of ([\d/.-]+) to ([\d/.-]+) percent\./g)]
  check(ranges.length === 1 && directs.length === 1)
  const effective = date(directs[0][1])
  const lower = fraction(ranges[0][1]), upper = fraction(ranges[0][2])
  check(effective >= day && lower < upper && lower === fraction(directs[0][2]) && upper === fraction(directs[0][3]))
  return fedRelease(day, effective, at.toISOString(), new Date().toISOString(), lower, upper)
}

function fedRelease(day: string, effective: string, at: string, seen: string, lower: number, upper: number) {
  const url = fedRoot + fedPath(day)
  return decision(fed, fedZone, day, url + '.htm', 'FOMC 目标区间，执行日 ' + effective + '，核对 ' + url + '1.htm',
    seen, [['us.ffr.lower', lower], ['us.ffr.upper', upper]], at)
}

export async function fetchFedRates(month: string, request: typeof fetch = fetch): Promise<Release[]> {
  const today = target(month, fedZone)
  const directory = await page(calendar, request)
  const days = new Set<string>()
  for (const link of directory.querySelectorAll('a[href]')) {
    const m = /^\/newsevents\/pressreleases\/monetary(20\d\d)(\d\d)(\d\d)a\.htm$/.exec(link.getAttribute('href')!)
    if (!m || clean(link.textContent) !== 'HTML' || m[1] + '-' + m[2] !== month) continue
    const day = month + '-' + m[3]
    check(validPeriod(day))
    if (day <= today) days.add(day)
  }
  const rows = []
  for (const day of days) {
    const url = fedRoot + fedPath(day)
    rows.push(fedDecision(day, await page(url + '.htm', request), await page(url + '1.htm', request)))
  }
  return rows
}

// For an unchanged decision, verify the last effective rate triplet as of
// the meeting. Reading today's first row would leak later policy changes.
function effectiveAsOf(history: Document, day: string, rates: number[]) {
  const table = history.querySelector<HTMLTableElement>('main table')
  check(table && table.rows.length > 2 && table.rows[1].cells.length === 5
    && Array.from(table.rows[0].cells, c => clean(c.textContent)).join('|') ===
    'Date (with effect from)|Deposit facility|Main refinancing operations|Marginal lending facility')
  check(clean(table.rows[1].cells[2].textContent).startsWith('Fixed rate tenders'))
  let previous = ''
  for (const tr of table.tBodies[0].rows) {
    const cells = Array.from(tr.cells, c => clean(c.textContent))
    const dateCell = tr.cells[1]?.cloneNode(true) as Element | undefined
    dateCell?.querySelectorAll('sup').forEach(note => note.remove())
    const d = /^(\d{1,2}) ([A-Za-z]+)\.?$/.exec(clean(dateCell?.textContent ?? ''))
    check(cells.length === 6 && d)
    const month = months.find(m => m === d[2] || m.slice(0, 3) === d[2])
    const when = date(d[1] + ' ' + month + ' ' + cells[0])
    check(!previous || when < previous)
    previous = when
    if (when > day) continue
    check(cells[4] === '-' && [2, 3, 5].every((col, i) => /^-?\d{1,2}\.\d{2}$/.test(cells[col]) && +cells[col] === rates[i]))
    return when
  }
  throw Error('check_manually')
}

async function ecbDecision(day: string, url: string, doc: Document, request: typeof fetch): Promise<Release> {
  check(one(doc, 'main h1') === ecbTitle && date(one(doc, 'main .ecb-publicationDate')) === day
    && doc.querySelector('link[rel="canonical"]')?.getAttribute('href') === url)
  const headers = [...doc.querySelectorAll('main h2')].filter(h => clean(h.textContent) === 'Key ECB interest rates')
  check(headers.length === 1 && headers[0].nextElementSibling?.tagName === 'P')
  const section = clean(headers[0].nextElementSibling.textContent)
  // The September 2024 framework decision states DFR and MRO separately.
  // Earlier decisions list MRO, marginal lending and DFR, in that order.
  if (day === '2024-09-12') {
    const split = /Accordingly, the deposit facility rate will be decreased to (\d\.\d{2})%\. The interest rates on the main refinancing operations and the marginal lending facility will be decreased to (\d\.\d{2})% and (\d\.\d{2})% respectively\. The changes will take effect from (\d+ September 2024)\.$/.exec(section)
    check(split && date(split[4]) === '2024-09-18' && Math.round((+split[2] - +split[1]) * 100) === 15 &&
      Math.round((+split[3] - +split[2]) * 100) === 25)
    return ecbRelease(day,url,date(split[4]),new Date().toISOString(),+split[1],+split[2])
  }
  const oldOrder = day < '2024-09-12'
  const parts = section.split(oldOrder
    ? /\bthe interest rate on the main refinancing operations and the interest rates on the marginal lending facility and the deposit facility will /i
    : /\bthe interest rates on the deposit facility, the main refinancing operations and the marginal lending facility will /i)
  check(parts.length === 2)
  const m = /^(remain unchanged at|be increased to|be decreased to|be reduced to) (-?\d{1,2}\.\d{2})%, (-?\d{1,2}\.\d{2})% and (-?\d{1,2}\.\d{2})% respectively(?:, with effect from (\d{1,2} [A-Za-z]+ 20\d\d))?\.$/.exec(parts[1])
  check(m)
  const rates = oldOrder ? [+m[4], +m[2], +m[3]] : [+m[2], +m[3], +m[4]]
  const unchanged = m[1] === 'remain unchanged at'
  check(rates[0] <= rates[1] && rates[1] <= rates[2] && unchanged === !m[5])
  const effective = unchanged ? effectiveAsOf(await page(ecbHistory, request), day, rates) : date(m[5])
  check(unchanged || effective >= day)
  return ecbRelease(day, url, effective, new Date().toISOString(), rates[0], rates[1])
}

function ecbRelease(day: string, url: string, effective: string, seen: string, dfr: number, mro: number) {
  return decision(ecb, ecbZone, day, url, 'Key ECB interest rates，存款便利与主要再融资操作，生效日 ' + effective
    + (effective < day ? '，维持不变，核对 ' + ecbHistory : ''), seen, [['ea.dfr', dfr], ['ea.mro', mro]])
}

export async function fetchEcbRates(month: string, request: typeof fetch = fetch): Promise<Release[]> {
  const today = target(month, ecbZone)
  const year = month.slice(0, 4)
  const directory = await page(ecbRoot + '/press/govcdec/mopo/' + year + '/html/index_include.en.html', request)
  const links = new Map<string, string>()
  for (const dt of directory.querySelectorAll('dt[isodate]')) {
    const day = dt.getAttribute('isodate')!
    if (!day.startsWith(month + '-') || day > today) continue
    const link = dt.nextElementSibling?.querySelector('.title a[href]')
    if (!link || clean(link.textContent) !== ecbTitle) continue
    const path = link.getAttribute('href')!
    const prefix = '/press/pr/date/' + year + '/html/ecb.mp' + day.replaceAll('-', '').slice(2) + '~'
    check(day === date(clean(dt.textContent)) && path.startsWith(prefix) && /^[a-f0-9]{10}\.en\.html$/.test(path.slice(prefix.length))
      && !links.has(day))
    links.set(day, ecbRoot + path)
  }
  const rows = []
  for (const [day, url] of links) rows.push(await ecbDecision(day, url, await page(url, request), request))
  return rows
}

const change = 'Change in the Guideline for Money Market Operations'
const julyChange = change + ' and Decision on the Plan for the Reduction of the Purchase Amount of Japanese Government Bonds'
const statement = 'Statement on Monetary Policy'
export function parseBojRate(day: string, raw: string, seen: string): Release {
  // In July 2024 the same paper also specified a JGB purchase plan.
  const text = day === '2024-07-31' ? clean(raw).replace(julyChange,change) : clean(raw)
  const header = /^([A-Za-z]+ \d{1,2}, 20\d\d) Bank of Japan (Change in the Guideline for Money Market Operations|Statement on Monetary Policy) /.exec(text)
  check(header && date(header[1]) === day)
  const parts = text.split(' to set the following guideline for money market operations for the intermeeting period: ')
  check(parts.length === 2 && /At the Monetary Policy Meeting (?:\(MPM\) )?held today, the Policy Board of the Bank of Japan decided(?:, by (?:an? [0-9]-[0-9] majority vote|a unanimous vote),| unanimously)?$/.test(parts[0]))
  const vote = /^(?:\[Note(?: 1)?\] )?The Bank will encourage the uncollateralized overnight call rate to remain at around (\d{1,2}(?:\.\d{1,3})?) percent\./.exec(parts[1])
  check(vote)
  const dates = [...text.matchAll(/The new guideline for money market operations will be effective from ([A-Za-z]+ \d{1,2}, 20\d\d)\./g)]
  check(dates.length === (header[2] === change ? 1 : 0))
  const effective = dates.length ? date(dates[0][1]) : null
  check(effective === null || effective >= day)
  return bojRelease(day, effective, seen, +vote[1])
}

function bojRelease(day: string, effective: string | null, seen: string, value: number) {
  return decision(boj, bojZone, day, bojRoot + bojPath(day), '决议第 1 页，无担保隔夜拆借利率目标附近水平'
    + (effective ? '，生效日 ' + effective : '，未另列生效日'), seen, [['jp.policy_rate', value]])
}

export async function fetchBojRates(month: string, request: typeof fetch = fetch): Promise<Release[]> {
  const today = target(month, bojZone)
  const year = month.slice(0, 4)
  const directory = await page(bojRoot + '/en/mopo/mpmdeci/state_' + year + '/index.htm', request)
  const days = new Map<string, string>()
  for (const link of directory.querySelectorAll('tr td a[href]')) {
    const title = clean(link.textContent).replace(/ \[PDF [\d,]+KB\]$/, '')
    if (title !== change && title !== statement && !(month === '2024-07' && title === julyChange)) continue
    const url = link.getAttribute('href')!
    const m = /\/k(\d{2})(\d{2})(\d{2})a\.(?:pdf|htm)$/.exec(url)
    if (!m || '20' + m[1] + '-' + m[2] !== month) continue
    const day = month + '-' + m[3]
    const label = clean(link.closest('tr')!.cells[0].textContent)
    const name = months[+m[2] - 1]
    const short = name === 'September' ? 'Sept.' : name.slice(0, 3) + '.'
    const pdf = bojPath(day)
    const wrapper = pdf.replace('/mpr_', '/state_').replace('.pdf', '.htm')
    check(validPeriod(day) && [pdf, wrapper].includes(url) && [name, short].some(s => label === s + ' ' + +m[3] + ', ' + year))
    if (day <= today) days.set(day, url)
  }
  const rows = []
  for (const [day, path] of days) {
    // Early 2026 directory rows link to an HTML landing page, not the PDF.
    if (path.endsWith('.htm')) {
      const notice = await page(bojRoot + path, request)
      check(notice.querySelector('main a[href="' + bojPath(day) + '"]'))
    }
    const text = await fetchPdfText(bojRoot + bojPath(day), 1, request)
    if (text) rows.push(parseBojRate(day, text, new Date().toISOString()))
  }
  return rows
}

// Direct observations from the three published decisions. Times denote
// verification in this project, not the time the news first reached markets.
export const policyRateSample: Release[] = [
  fedRelease('2026-12-09', '2026-12-10', '2026-12-09T19:00:00.000Z', '2026-12-28T06:08:09.295Z', 4, 4.25),
  ecbRelease('2026-12-17', ecbRoot + '/press/pr/date/2026/html/ecb.mp261217~97b834c192.en.html',
    '2026-12-23', '2026-12-28T06:08:11.776Z', 2.75, 2.90),
  bojRelease('2026-12-18', '2026-12-21', '2026-12-28T06:08:14.415Z', 1.5),
]
