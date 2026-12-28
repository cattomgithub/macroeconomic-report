import { localDate } from '../collection/csv.ts'
import { htmlDocument, xmlDocument } from '../collection/documents.ts'
import { instant, validPeriod } from '../data/store.ts'

export type BulletinLead = { key: string, period: string, url: string, firstSeenAt: string }
export type Bulletin = BulletinLead & { title: string, impact: string, releasedAt: string | null }

export class BulletinError extends Error {
  readonly verified: Bulletin[]
  readonly pending: BulletinLead[]
  constructor(code: string, verified: Bulletin[] = [], pending: BulletinLead[] = []) {
    super(code)
    this.verified = verified
    this.pending = pending
  }
}

const feed = 'https://www.federalreserve.gov/feeds/press_monetary.xml'
const fedPath = /^https:\/\/www\.federalreserve\.gov\/newsevents\/pressreleases\/monetary(20\d{6})[a-z]\.htm$/
const zone = 'America/New_York'
const day = new Intl.DateTimeFormat('en-US', { timeZone: zone, dateStyle: 'long' })
const time = new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })

const formats = {
  xml: { limit: 128 * 1024, types: ['text/xml', 'application/xml', 'application/rss+xml'] },
  html: { limit: 512 * 1024, types: ['text/html'] },
  json: { limit: 1024 * 1024, types: ['application/json'] },
}

// The caller must validate the exact source path before retrieving a linked article.
export async function downloadBulletin(url: string, request: typeof fetch, type: keyof typeof formats = 'html') {
  const allowed = type === 'xml' ? url === feed : type === 'json'
    ? url === 'https://ofac.treasury.gov/recent-actions/index.json'
    : fedPath.test(url) || /^https:\/\/ofac\.treasury\.gov\/recent-actions\/20\d{6}(?:_\d{1,4})?\/$/.test(url)
  if (!allowed) throw new BulletinError('invalid_bulletin_url')
  const response = await request(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(15_000),
    headers: { 'User-Agent': 'MacroeconomicReport/1.0 (personal RSS reader)' } })
    .catch(() => { throw new BulletinError('bulletin_read_failed') })
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {})
    throw new BulletinError('http_' + response.status)
  }
  const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  const { limit, types } = formats[type]
  const invalid = type === 'html' ? 'bulletin_unverified' : 'bulletin_invalid_feed'
  if (response.redirected || (response.url && response.url !== url) || !response.body
    || !types.includes(mime ?? '')
    || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel().catch(() => {})
    throw new BulletinError(invalid)
  }
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for await (const chunk of response.body) {
      size += chunk.byteLength
      if (size > limit) break
      chunks.push(chunk)
    }
    if (size && size <= limit) return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
  } catch { throw new BulletinError('bulletin_read_failed') }
  throw new BulletinError(invalid)
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim()
function one(node: ParentNode, selector: string) {
  const matches = node.querySelectorAll(selector)
  if (matches.length !== 1) throw Error('invalid_document')
  return clean(matches[0].textContent)
}

// Narrow action verbs and corroborating facts, not a keyword count. Only
// our own summaries of the verified action and its direct scope leave here.
const actions = [
  {
    key: 'FED-SWAPS', title: '多家央行协调加强美元流动性供应',
    impact: '涉及美联储与其他央行的美元流动性互换安排。',
    headline: /^coordinated central bank action to enhance the provision of U\.S\. dollar liquidity$/i,
    opening: /^The Bank of [\w, ]{1,150}Federal Reserve\b.{0,130}are (?:today )?announcing a coordinated action to enhance .{0,200}liquidity swap line/i,
    evidence: /have agreed to (?:increase the frequency|lower the pricing)/i,
  },
  {
    key: 'FED-TEMP-SWAPS', title: '美联储宣布设立临时美元流动性互换安排',
    impact: '涉及参与临时互换安排的央行及美元融资市场。',
    headline: /^Federal Reserve announces (?:the )?establishment of temporary U\.S\. dollar liquidity arrangements with other central banks$/i,
    opening: /^The Federal Reserve (?:on \w+ )?announced (?:the )?establishment of temporary U\.S\. dollar liquidity arrangements \(swap lines\) with /i,
    evidence: /facilities will support the provision of U\.S\. dollar liquidity/i,
  },
  {
    key: 'FED-DEPOSIT-FUNDING', title: '美联储宣布向合资格存款机构提供额外融资',
    impact: '新融资安排面向符合条件的存款机构，涉及抵押贷款支持。',
    headline: /^Federal Reserve Board announces it will make available additional funding to eligible depository institutions\b/i,
    opening: /^(?:To [\w -]{1,140}, )?the Federal Reserve Board (?:on \w+ )?announced it will make available additional funding to eligible depository institutions\b/i,
    evidence: /creation of a new .{1,75}Program\b.{0,70}offering loans\b.{1,400}as collateral/i,
  },
  ...[
    { key: 'FED-CPFF', name: 'Commercial Paper Funding', title: '美联储宣布设立商业票据融资便利',
      impact: '涉及商业票据发行人的流动性支持。', scope: /liquidity backstop to .{0,100}issuers of commercial paper/i },
    { key: 'FED-PDCF', name: 'Primary Dealer Credit', title: '美联储宣布设立一级交易商信贷便利',
      impact: '涉及一级交易商的隔夜和定期融资。', scope: /will offer overnight and term funding/i },
  ].map(({ name, ...action }) => ({
    ...action,
    headline: new RegExp('^Federal Reserve Board announces (?:the )?establishment of a ' + name + ' Facility\\b', 'i'),
    opening: new RegExp('^(?:To [\\w -]{1,140}, )?the Federal Reserve Board (?:on \\w+ )?announced (?:today )?that it will establish a ' + name + ' Facility', 'i'),
    evidence: /Section 13\(3\) of the Federal Reserve Act, with approval of the Treasury Secretary/i,
  })),
]

type Candidate = { lead: BulletinLead, headline: string, posted: Date, action: typeof actions[number] }

export function validFedLead({ key, period, url }: Pick<BulletinLead, 'key' | 'period' | 'url'>) {
  return actions.some(a => a.key === key) && validPeriod(period) && period.length === 10
    && fedPath.exec(url)?.[1] === period.replaceAll('-', '')
}

function candidates(xml: string, since: number, firstSeenAt: string) {
  const doc = xmlDocument(xml)
  if (one(doc, 'rss[version="2.0"] > channel > title') !== 'FRB: Press Release - Monetary Policy'
    || one(doc, 'rss > channel > link') !== 'https://www.federalreserve.gov/feeds/feeds.htm') throw Error('wrong_feed')
  const items = doc.querySelectorAll('rss > channel > item')
  if (!items.length || items.length > 100) throw Error('invalid_item_count')
  const now = Date.parse(firstSeenAt)
  const hits = new Map<string, Candidate>()
  for (const item of items) {
    const stamp = one(item, 'pubDate')
    const posted = new Date(stamp)
    if (!Number.isFinite(+posted) || posted.toUTCString().replace(', 0', ', ') !== stamp.replace(', 0', ', ')) {
      throw Error('invalid_date')
    }
    if (+posted <= since || +posted > now || now - +posted > 72 * 3_600_000) continue
    const headline = one(item, 'title')
    const action = actions.find(a => a.headline.test(headline))
    if (!action || /\b(?:proposal|proposed|report|rumors?|minutes|FOMC|correction|previously|denies|withdraws)\b/i.test(headline)) continue
    const period = localDate(zone, posted.toISOString())
    const url = one(item, 'link')
    if (!validFedLead({ key: action.key, period, url }) || one(item, 'guid') !== url || one(item, 'category') !== 'Monetary Policy') {
      throw Error('invalid_reference')
    }
    const prior = hits.get(url)
    if (prior && (prior.headline !== headline || +prior.posted !== +posted)) throw Error('conflicting_item')
    hits.set(url, { lead: { key: action.key, period, url, firstSeenAt }, posted, headline, action })
  }
  return [...hits.values()].sort((a, b) => +a.posted - +b.posted)
}

function verify(item: Candidate, html: string): Bulletin {
  const { lead, headline, posted, action } = item
  const doc = htmlDocument(html)
  const canonical = doc.querySelectorAll('meta[property="og:url"]')
  const when = one(doc, '#article .heading .releaseTime')
  const immediate = /^For immediate release$/i.test(when)
  if (canonical.length !== 1 || canonical[0].getAttribute('content') !== lead.url
    || one(doc, '#article .heading h3.title') !== headline
    || one(doc, '#article .heading .article__time').replace(/ 0([1-9]),/, ' $1,') !== day.format(posted)
    || (!immediate && (posted.getUTCSeconds() || when.replace(/([ap])\.m\./, (_, part: string) => part.toUpperCase() + 'M')
      !== 'For release at ' + clean(time.format(posted))))) throw Error('mismatched_release')
  const paragraphs = [...doc.querySelectorAll('#article > div:not(.heading) > p')].map(p => clean(p.textContent)).filter(Boolean)
  const body = paragraphs.slice(0, 8).join(' ')
  if (!action.opening.test(paragraphs[0] ?? '') || !action.evidence.test(body)
    || ('scope' in action && !action.scope.test(body))
    || /\b(?:denied|rumors?|hypothetical|falsely|previously announced|under consideration|no plans?|did not|has not|will not)\b/i.test(paragraphs[0])) {
    throw Error('unsupported_action')
  }
  return { ...lead, title: action.title, impact: action.impact, releasedAt: immediate ? null : posted.toISOString() }
}

export async function fetchBulletins(since: string, request: typeof fetch = fetch, knownUrls?: ReadonlySet<string>): Promise<Bulletin[]> {
  const after = Date.parse(instant(since))
  if (after > Date.now()) throw new BulletinError('invalid_bulletin_window')
  const xml = await downloadBulletin(feed, request, 'xml')
  let items: Candidate[]
  try { items = candidates(xml, after, new Date().toISOString()).filter(item => !knownUrls?.has(item.lead.url)) }
  catch { throw new BulletinError('bulletin_invalid_feed') }
  const verified: Bulletin[] = [], pending: BulletinLead[] = []
  for (const [index, item] of items.entries()) {
    if (index === 4) throw new BulletinError('bulletin_overflow', verified, pending.concat(items.slice(index).map(i => i.lead)))
    try {
      verified.push(verify(item, await downloadBulletin(item.lead.url, request)))
    } catch (e) {
      if (e instanceof BulletinError) {
        // No retry on this host, even for a different article. Preserve every
        // untouched lead for the scheduler, along with the original RSS time.
        throw new BulletinError(e.message, verified, pending.concat(items.slice(index).map(i => i.lead)))
      }
      pending.push(item.lead)
    }
  }
  if (pending.length) throw new BulletinError('bulletin_unverified', verified, pending)
  return verified
}
