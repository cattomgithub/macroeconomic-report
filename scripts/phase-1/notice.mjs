// BLS designates this account at https://www.bls.gov/about-bls/dissemination.htm.
// Observe a public notification only. Never fetch links in the feed or infer a first release.
import { pathToFileURL } from 'node:url'

const handle = 'usbls.bsky.social'
const did = 'did:plc:dzpnwlfj7kwi32oxkhxm4dbr'
const endpoint = 'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed' +
  '?actor=' + handle + '&filter=posts_no_replies&limit=80'
const series = { 'US-CPI': 'cpi', 'US-NFP': 'empsit' }
const eastern = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const names = 'January February March April May June July August September October November December'.split(' ')
const monthWords = new RegExp('\\b(' + names.map(m => m + '|' + m.slice(0, 3)).join('|') + '|Sept)\\b', 'gi')

function utc(value) {
  if (typeof value !== 'string' || !/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return NaN
  const ms = Date.parse(value)
  return Number.isFinite(ms) && new Date(ms).toISOString() === value.replace(/(:\d\d)Z$/, '$1.000Z') ? ms : NaN
}

function previousMonth(date) {
  const d = new Date(date.slice(0, 7) + '-01T00:00:00Z')
  d.setUTCMonth(d.getUTCMonth() - 1)
  return d.toISOString().slice(0, 7)
}

// This probe covers ordinary next-month notices only. Late/backlogged releases require manual review.
function notice(item, observedAt) {
  const p = item?.post, r = p?.record
  if (item?.reason || item?.reply || r?.reply || r?.embed?.record || p?.author?.did !== did ||
      p.author.handle !== handle || r?.$type !== 'app.bsky.feed.post' || typeof r.text !== 'string' ||
      typeof p.uri !== 'string' || !Array.isArray(r.facets)) return
  const key = p.uri.split('/').at(-1)
  if (!/^[2-7a-z]{13}$/.test(key) || p.uri !== 'at://' + did + '/app.bsky.feed.post/' + key) return
  const created = utc(r.createdAt), indexed = utc(p.indexedAt)
  if (!(created <= indexed && indexed <= observedAt)) return
  const { year, month, day, hour, minute } = Object.fromEntries(
    eastern.formatToParts(created).map(({ type, value }) => [type, value]))
  const date = [year, month, day].join('-')
  if (hour + ':' + minute < '08:30') return
  const period = previousMonth(date)
  const expected = names[Number(period.slice(5)) - 1].slice(0, 3).toLowerCase()
  const months = r.text.match(monthWords)
  if (!months || !months.every(m => m.slice(0, 3).toLowerCase() === expected) ||
      (r.text.match(/\b20\d\d\b/g) ?? []).some(y => y !== period.slice(0, 4)) ||
      /\b(delays?|delayed|postponed?|rescheduled?|cancel(?:led|ed)?|correction|corrected|upcoming|scheduled|tomorrow|will be released)\b/i.test(r.text)) return
  const links = r.facets.flatMap(f => Array.isArray(f?.features) ? f.features : [])
    .filter(f => f?.$type === 'app.bsky.richtext.facet#link')
  if (links.length !== 1) return
  const link = links[0].uri
  const stem = 'https://www.bls.gov/news.release/'
  const stamp = date.slice(5, 7) + date.slice(8) + date.slice(0, 4)
  for (const [event, code] of Object.entries(series)) {
    const current = link === stem + code + '.nr0.htm'
    if (!current && link !== stem + 'archives/' + code + '_' + stamp + '.htm') continue
    const title = event === 'US-CPI' ? /\b(CPI|consumer prices?)\b/i : /\b(payrolls?|nonfarm|jobsreport)\b/i
    if (!title.test(r.text)) return
    return { event, period, noticeDateET: date, postedAt: r.createdAt, indexedAt: p.indexedAt,
      source: 'https://bsky.app/profile/' + handle + '/post/' + key,
      link, linkKind: current ? 'rolling' : 'dated' }
  }
}

export async function checkNotices(args = [], request = fetch, now = Date.now) {
  const [event, period, date] = args
  if (args.length && !(args.length === 3 && Object.hasOwn(series, event) &&
      /^20\d\d-\d\d-\d\d$/.test(date) && Number.isFinite(utc(date + 'T00:00:00Z')) &&
      period === previousMonth(date))) throw new Error('usage')
  const result = { status: null, outcome: 'notice_unavailable', confirmsRelease: false, confirmsFirstRelease: false,
    notices: [] }
  try {
    const res = await request(endpoint, { redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { 'User-Agent': 'macroeconomic-report/0.1 (personal study)' } })
    result.status = res.status
    if (res.status !== 200) return result
    result.outcome = 'check_manually'
    if (!/^application\/json\b/i.test(res.headers.get('content-type'))) return result
    const { feed } = await res.json()
    const receipt = now()
    result.observedAt = new Date(receipt).toISOString()
    if (!Array.isArray(feed) || feed.length > 80) return result
    const candidates = feed.map(item => notice(item, receipt)).filter(Boolean)
    const wanted = event ? [event] : Object.keys(series)
    for (const id of wanted) {
      const rows = candidates.filter(row => row.event === id && (!date || row.noticeDateET === date))
      const latest = rows.map(r => r.noticeDateET).sort().at(-1)
      const matches = rows.filter(r => r.noticeDateET === latest)
      if (matches.length > 1) return result
      if (matches.length === 1) result.notices.push(matches[0])
    }
    result.outcome = result.notices.length === wanted.length ? 'notice_observed' : 'not_found_in_page'
  } catch { /* Do not emit transport errors, raw posts, account details or credentials. */ }
  return result
}

if (process.argv[1] && (process.argv[1] === '-' ? import.meta.main : import.meta.url === pathToFileURL(process.argv[1]).href)) {
  try {
    const result = await checkNotices(process.argv.slice(2))
    console.log(JSON.stringify(result))
    if (result.outcome !== 'notice_observed') process.exitCode = 1
  } catch {
    console.error('Usage: node notice.mjs [US-CPI|US-NFP YYYY-MM YYYY-MM-DD]')
    process.exitCode = 2
  }
}
