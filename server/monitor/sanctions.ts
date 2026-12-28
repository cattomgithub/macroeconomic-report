import { localDate } from '../collection/csv.ts'
import { htmlDocument } from '../collection/documents.ts'
import { instant, validPeriod } from '../data/store.ts'
import { BulletinError, downloadBulletin, type Bulletin, type BulletinLead } from './bulletins.ts'

// OFAC discontinued RSS in January 2025. Use the same public JSON index as its Recent Actions page.
const origin = 'https://ofac.treasury.gov'
const feed = origin + '/recent-actions/index.json'
const zone = 'America/New_York'
const path = /^\/recent-actions\/(20\d{6})(?:_(\d{1,4}))?\/$/
const clean = (s: string) => s.replace(/\s+/g, ' ').replace(/[’‘]/g, "'").replace(/[“”]/g, '"').trim()

function keyFor(url: string, period: string) {
  const parts = url.startsWith(origin) && path.exec(url.slice(origin.length))
  if (!parts || period.length !== 10 || !validPeriod(period) || parts[1] !== period.replaceAll('-', '')) return null
  return 'OFAC-' + parts[1] + (parts[2] ? '-' + parts[2] : '')
}

export function validSanctionsLead({ key, period, url }: Pick<BulletinLead,'key'|'period'|'url'>) {
  return typeof url === 'string' && typeof period === 'string' && typeof key === 'string' && keyFor(url,period) === key
}

type Candidate = { lead: BulletinLead, headline: string }
const programs = [
  { code: 'IRAN', label: '伊朗', title: /\bIran\b/i },
  { code: 'CUBA', label: '古巴', title: /\bCuba\b/i },
  { code: 'RUSSIA', label: '俄罗斯', title: /\bRussia\b/i },
  { code: 'DPRK', label: '朝鲜', title: /\bNorth Korea\b/i },
  { code: 'VENEZUELA', label: '委内瑞拉', title: /\bVenezuela\b/i },
]
const licensing = /\bIssuance\b.*\bGeneral Licenses?\b/i
const addition = /\bDesignations?\b(?!\s+(?:Updates?|Removals?)\b)/i

function candidates(text: string, since: string, seen: string, known: ReadonlySet<string>) {
  const rows: unknown = JSON.parse(text)
  if (!Array.isArray(rows) || !rows.length) throw Error('invalid_index')
  const begin = localDate(zone, since), end = localDate(zone, seen)
  const records = new Map<string,Candidate>()
  for (const row of rows) {
    if (!row || typeof row.date !== 'string' || row.date.length !== 10 || !validPeriod(row.date)) throw Error('invalid_date')
    if (row.date < begin || row.date > end) continue
    if (typeof row.title !== 'string' || typeof row.category !== 'string') throw Error('invalid_item')
    if (!['sanctions-list-updates','general-licenses'].includes(row.category)) continue
    const headline = clean(row.title)
    if (!headline || headline.length > 1024) throw Error('invalid_title')
    if (!programs.some(p => p.title.test(headline)) || (!addition.test(headline) && !licensing.test(headline))) continue
    if (typeof row.url !== 'string') throw Error('invalid_reference')
    const url = origin + row.url
    const key = keyFor(url,row.date)
    if (!key) throw Error('invalid_reference')
    if (known.has(url)) continue
    if (records.has(url) && records.get(url)!.headline !== headline) throw Error('conflicting_item')
    records.set(url, { lead: { key, period: row.date, url, firstSeenAt: seen }, headline })
  }
  return [...records.values()].sort((a,b) => a.lead.period.localeCompare(b.lead.period))
}

// Restrict sector classification to an explicit organization type or vessel class in the SAME
// addition as its program tag. Company names, individuals, deletion and correction rows do not qualify.
const industries: Record<string,string> = {
  'extraction of crude petroleum': '原油开采', 'extraction of natural gas': '天然气开采',
  'manufacture of refined petroleum products': '石油炼制', 'transport via pipeline': '管道运输',
  'sea and coastal freight water transport': '海上货运', 'central banking': '中央银行',
  'other monetary intermediation': '货币中介',
}

function additions(doc: Document, headline: string) {
  const sectors = new Set<string>()
  for (const h of doc.querySelectorAll('h4')) {
    const match = /^The following (entity|entities|vessels?) (?:has|have) been added to OFAC's SDN List:$/i.exec(clean(h.textContent))
    if (!match) continue
    const vessel = match[1].toLowerCase().startsWith('vessel')
    for (let p = h.nextElementSibling; p?.tagName === 'P'; p = p.nextElementSibling) {
      const row = clean(p.textContent)
      if (p.querySelector('br') || row.includes(' -to- ') || row.includes('(individual)')) continue
      const program = /\[(IRAN|CUBA|RUSSIA|DPRK|VENEZUELA)(?:-EO\d+)?\]/.exec(row.split(' (Linked To:')[0])
      const target = programs.find(item => item.code === program?.[1] && item.title.test(headline))
      if (!target) continue
      const industry = /; Organization Type: ([a-z ]{3,72})(?=;|\.| \[)/i.exec(row)?.[1].toLowerCase()
      const scope = vessel
        ? /\b(?:Crude Oil|Oil Products|LPG|LNG) Tanker\b[^;]* flag;.*Vessel Registration Identification IMO \d{7}\b.*\(vessel\)/i
          .test(row) && '能源运输船舶'
        : industry && Object.hasOwn(industries,industry) && industries[industry]
      if (scope) sectors.add(target.label + '相关项目的' + scope)
    }
  }
  return [...sectors]
}

// Report only the subject named in a newly issued license. No inference about its legal
// effect, effective date, exceptions or market reaction from a title or a press-release link.
const subjects: [RegExp,string][] = [
  [/\bSakhalin-2\b/i, '萨哈林二号项目'], [/\bCivil Nuclear Energy\b/i, '民用核能'],
  [/\bLukoil International GmbH\b/i, '卢克石油国际公司'], [/\bCrude Oil\b/i, '原油'],
  [/\bNatural Gas\b/i, '天然气'], [/\bSovereign Debt\b/i, '主权债务'], [/\bCentral Bank\b/i, '中央银行'],
]
function licenses(doc: Document, headline: string) {
  const scopes = new Set<string>()
  for (const p of doc.querySelectorAll('p')) {
    const text = clean(p.textContent)
    if (!/^(?:(?:Additionally|Lastly|Also), )?(?:The (?:United States |U\.S\. )?Department of the Treasury's Office of Foreign Assets Control \(OFAC\)|OFAC)(?: also)? is (?:also )?issuing (?:amended )?(?:Russia|Iran|Cuba|Venezuela|North Korea)(?:-related)? General License\b/.test(text)) continue
    const pattern = /\b(Russia|Iran|Cuba|Venezuela|North Korea)(?:-related)? General License ([A-Z0-9]{1,6}), "Authorizing ([^"]{5,300})"/g
    for (const [, name, number, terms] of text.matchAll(pattern)) {
      const program = programs.find(p => p.title.test(name) && p.title.test(headline))
      const scope = subjects.find(([pattern]) => pattern.test(terms))?.[1]
      if (program && scope) scopes.add(program.label + '相关通用许可 ' + number + ' 涉及' + scope)
    }
  }
  return [...scopes]
}

function verify({ lead, headline }: Candidate, raw: string): Bulletin | null {
  const doc = htmlDocument(raw)
  const heading = doc.querySelectorAll('h1'), date = doc.querySelectorAll('time')
  const [y,m,d] = lead.period.split('-')
  if (heading.length !== 1 || clean(heading[0].textContent) !== headline ||
    date.length !== 1 || clean(date[0].textContent) !== [m,d,y].join('/')) throw Error('mismatched_release')
  const listed = addition.test(headline) ? additions(doc,headline) : []
  const issued = licensing.test(headline) ? licenses(doc,headline) : []
  if (!listed.length && !issued.length) {
    // A real but out-of-scope notice is distinct from a truncated or redesigned page.
    const rows = [...doc.querySelectorAll('h4 + p')].some(p =>
      /OFAC's SDN List:$/.test(clean(p.previousElementSibling!.textContent)) && clean(p.textContent))
    const permit = [...doc.querySelectorAll('p')].some(p =>
      /is (?:also )?issuing\b.*General License [A-Z0-9]+/.test(clean(p.textContent)))
    if (!rows && !permit) throw Error('unverified')
    return null
  }
  const title = '美国财政部 OFAC 公布' + (listed.length ? ' SDN 清单新增对象' : '')
    + (listed.length && issued.length ? '和' : '') + (issued.length ? '制裁相关通用许可' : '')
  const impact = [
    ...(listed.length ? ['新增对象涉及' + listed.join('、')] : []), ...issued,
  ].join('。') + '。'
  return { ...lead, title, impact, releasedAt: null }
}

// The index has dates, not instants. Recheck the overlapping local day and deduplicate
// by the official document path. Persist only URLs for verified out-of-scope notices.
export async function fetchSanctions(since: string, request: typeof fetch = fetch,
  knownUrls: ReadonlySet<string> = new Set(), checked?: Set<string>): Promise<Bulletin[]> {
  if (Date.parse(instant(since)) > Date.now()) throw new BulletinError('invalid_bulletin_window')
  const text = await downloadBulletin(feed, request, 'json')
  let items: Candidate[]
  try { items = candidates(text, since, new Date().toISOString(), knownUrls) }
  catch { throw new BulletinError('bulletin_invalid_feed') }
  const verified: Bulletin[] = [], pending: BulletinLead[] = []
  for (const [index, item] of items.entries()) {
    if (index >= 4) throw new BulletinError('bulletin_overflow', verified, pending.concat(items.slice(index).map(i => i.lead)))
    try {
      const result = verify(item, await downloadBulletin(item.lead.url, request))
      if (result) verified.push(result)
      else checked?.add(item.lead.url)
    } catch (error) {
      if (error instanceof BulletinError) {
        throw new BulletinError(error.message, verified, pending.concat(items.slice(index).map(i => i.lead)))
      }
      pending.push(item.lead)
    }
  }
  if (pending.length) throw new BulletinError('bulletin_unverified', verified, pending)
  return verified
}
