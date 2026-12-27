// One dated NBS release. The directory is used for discovery only, never as proof of an actual value.
const directory = 'https://www.stats.gov.cn/sj/zxfb/'
const beijing = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' })
const pending = () => ({ result: 'pending_sync' })
function requireValid(condition) {
  if (!condition) throw Error('check_manually')
}

function datedUrl(input, day) {
  requireValid(typeof input === 'string')
  const match = input.match(/^https:\/\/www\.stats\.gov\.cn\/sj\/(?:zxfb|zxfbhjd)\/(\d{6})\/t(\d{8})_\d+\.html$/)
  requireValid(match && match[2] === day.replaceAll('-', '') && match[1] === match[2].slice(0, 6))
  return input
}

const compact = html => html.replace(/<[^>]+>/g, '').replace(/&nbsp;|&#160;|&#xA0;|\s/gi, '')
const clean = html => html.replace(/<!--[^]*?-->|<(script|style|template)\b[^>]*>[^]*?<\/\1>/gi, '')
const attr = (tag, name) => tag.match(new RegExp('\\s' + name + '\\s*=\\s*(["\'])(.*?)\\1', 'i'))?.[2]

function discover(html, title, day) {
  const candidates = new Set()
  for (const [, tag, content] of html.matchAll(/(<a\b[^>]*>)([^]*?)<\/a>/gi)) {
    if (compact(attr(tag, 'title') ?? content) !== title) continue
    const href = attr(tag, 'href')
    requireValid(href && !href.includes('..') && !href.includes('\\') && !href.startsWith('//'))
    candidates.add(datedUrl(new URL(href, directory).href, day))
  }
  requireValid(candidates.size <= 1)
  return [...candidates][0]
}

function parsePage(html, title, year, month, day) {
  const metadata = [...html.matchAll(/<meta\b[^>]*>/gi)].map(m => m[0])
  const meta = name => metadata.filter(tag => attr(tag, 'name') === name).map(tag => attr(tag, 'content'))
  // The public template can leave h1 empty when the title is injected by a script.
  const titles = [...meta('ArticleTitle'), ...Array.from(html.matchAll(/<(title|h1)\b[^>]*>([^]*?)<\/\1>/gi), m => m[2])]
    .map(compact).filter(Boolean)
  requireValid(titles.length && titles.every(t => t.replace(/-国家统计局$/, '') === title))
  const text = html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;|&#xA0;|\s+/gi, ' ')
  const times = [...meta('PubDate'), text].flatMap(s => [...s.matchAll(/\b(20\d\d[/-]\d\d[/-]\d\d)\s+([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?\b/g)])
  const stamps = new Set(times.map(([, date, hour, minute, second]) =>
    date.replaceAll('/', '-') + 'T' + hour + ':' + minute + ':' + (second ?? '00') + '+08:00'))
  const [publishedAt] = stamps
  requireValid(stamps.size === 1 && publishedAt.startsWith(day + 'T'))

  const leads = [...compact(text).matchAll(/(\d{1,2})月份[，,]制造业采购经理指数[（(]PMI[）)]为(\d{1,3}\.\d)%/g)]
  const value = Number(leads[0]?.[2])
  requireValid(value <= 100 && leads.every(([, m, v]) => Number(m) === month && Number(v) === value))

  // Desktop and mobile copies may both be present. Verify the PMI cell, not an adjacent subindex.
  let tables = 0
  let start = 0
  for (const match of html.matchAll(/<table\b[^>]*>([^]*?)<\/table>/gi)) {
    const caption = compact(html.slice(start, match.index))
    start = match.index + match[0].length
    if (!/表1中国制造业PMI及构成指数[（(]经季节调整[）)]$/.test(caption)) continue
    tables++
    const rows = Array.from(match[1].matchAll(/<tr\b[^>]*>([^]*?)<\/tr>/gi), m =>
      Array.from(m[1].matchAll(/<t[dh]\b[^>]*>([^]*?)<\/t[dh]>/gi), c => compact(c[1])))
    const firstDate = rows.findIndex(cells => /^\d{4}年\d{1,2}月$/.test(cells[0]))
    const header = rows.slice(0, firstDate).flat().filter(Boolean)
    requireValid(firstDate > 0 && /^单位[：:]%$/.test(header[0]) && header[1] === 'PMI')
    const wanted = rows.filter(cells => cells[0] === year + '年' + month + '月')
    requireValid(wanted.length === 1 && rows.at(-1) === wanted[0] && wanted[0].length === 7 &&
      /^\d{1,3}\.\d$/.test(wanted[0][1]) && Number(wanted[0][1]) === value)
  }
  requireValid(tables > 0)
  return { publishedAt, value }
}

async function readPage(url, request) {
  let res
  try {
    res = await request(url, { redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { 'User-Agent': 'macroeconomic-report/0.1 (personal study)' } })
    if (res.status !== 200) return null
  } catch { return null }
  requireValid(!res.redirected && (!res.url || res.url === url) && /^text\/html\b/i.test(res.headers.get('content-type')))
  return clean(await res.text())
}

export async function fetchPmiRelease(period, day, { url, request = fetch, now = Date.now } = {}) {
  try {
    requireValid(typeof period === 'string' && /^20\d\d-(0[1-9]|1[0-2])$/.test(period) &&
      typeof day === 'string' && /^20\d\d-\d\d-\d\d$/.test(day) &&
      new Date(day).toISOString().slice(0, 10) === day && period <= day.slice(0, 7))
    const [year, month] = period.split('-').map(Number)
    const title = year + '年' + month + '月中国采购经理指数运行情况'
    let source = url === undefined ? null : datedUrl(url, day)
    if (beijing.format(now()) < day) return pending()
    if (!source) {
      const index = await readPage(directory, request)
      if (!index) return pending()
      source = discover(index, title, day)
      if (!source) return pending()
    }
    const html = await readPage(source, request)
    if (html === null) return pending()
    const receipt = now()
    const { publishedAt, value } = parsePage(html, title, year, month, day)
    requireValid(Date.parse(publishedAt) <= receipt)
    return { result: 'verified', period, day, publishedAt, observedAt: new Date(receipt).toISOString(), value, source }
  } catch {
    return { result: 'check_manually' }
  }
}
