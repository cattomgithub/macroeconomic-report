import type { Indicator, Observation, Release } from '../data/types.ts'
import { instant, validPeriod } from '../data/store.ts'
import { htmlDocument } from './documents.ts'
import { readPbcPage } from './pbc.ts'

const origin = 'https://www.pbc.gov.cn'
const policy = origin + '/zhengcehuobisi/125207/125213/'
const repo = policy + '125431/125475/'
const directories = {
  'CN-LPR': policy + '125440/3876551/',
  'CN-REPO': repo,
  'CN-OVERNIGHT': repo,
  'CN-RRR': origin + '/goutongjiaoliu/113456/113469/',
}
type Family = keyof typeof directories
const transition = '2026-11-02' // 中国人民银行公开市场业务公告〔2026〕第 13 号
const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' })
const base = {
  economy: '中国', dimension: '货币流动性', sourceId: 'pbc', unit: '%', adjustment: '不适用',
  change: '利率水平', frequency: '操作日', level: 'S', validFrom: null, annualized: false,
} as const

export const policyCnIndicators: Indicator[] = [
  { ...base, id: 'cn.lpr.1y', family: 'CN-LPR', name: '1 年期 LPR', basis: '贷款市场报价利率，1 年期',
    frequency: '月', level: 'A' },
  { ...base, id: 'cn.lpr.5y', family: 'CN-LPR', name: '5 年期以上 LPR', basis: '贷款市场报价利率，5 年期以上',
    frequency: '月', level: 'A' },
  { ...base, id: 'cn.repo.7d', family: 'CN-REPO', name: '7 天期逆回购操作利率',
    basis: '2026 年 11 月 2 日前，7 天期固定利率、数量招标' },
  { ...base, id: 'cn.repo.overnight', family: 'CN-OVERNIGHT', name: '隔夜逆回购操作利率',
    basis: '隔夜固定利率、数量招标，按操作日', validFrom: transition },
  { ...base, id: 'cn.rrr', family: 'CN-RRR', name: '人民币存款准备金率调整', frequency: '事件',
    change: '调整幅度', unit: '基点', basis: '按适用机构和生效日列示，负值为下调' },
]

const lprSuffix = '全国银行间同业拆借中心受权公布贷款市场报价利率(LPR)公告'
// PBC Monetary Policy Department, by announcement date. A migrated or
// pre-created path can carry a date different from publication.
const lprArchive = new Map([
  ['2024-01-22','5213262'], ['2024-02-20','5242639'], ['2024-03-20','5283413'],
  ['2024-04-22','5333907'], ['2024-05-20','5356989'], ['2024-06-20','5380534'],
  ['2024-07-22','5410019'], ['2024-08-20','5434827'], ['2024-09-20','5464069'],
  ['2024-10-21','5482244'], ['2024-11-20','5511481'], ['2024-12-20','5539790'],
  ['2025-01-20','5570711'], ['2025-02-20','5596122'], ['2025-03-20','5625437'],
  ['2025-04-21','5677604'], ['2025-05-20','5714282'], ['2025-06-20','5750950'],
  ['2025-07-21','5785724'], ['2025-08-20','5814699'], ['2025-09-22','2025100917205310604'],
  ['2025-10-20','2025111413260464433'], ['2025-11-20','5906687'], ['2025-12-22','2025122208351884506'],
  ['2026-01-20','2026012008464316247'], ['2026-02-24','2026022408185939559'], ['2026-03-20','2026032008304337760'],
  ['2026-04-20','2026041714492978015'], ['2026-05-20','2026052008080196671'], ['2026-06-22','2026062208495122562'],
  ['2026-07-20','2026072008093186869'], ['2026-08-20','2026082008353223017'], ['2026-09-20','2026092008384254324'],
  ['2026-10-20','2026102008303870640'], ['2026-11-20','2026112008255480718'], ['2026-12-21','2026122108221324472'],
].map(([day,key]) => [day.slice(0,7), { day, url: directories['CN-LPR'] + key + '/index.html' }]))
const rrrTitle = '中国人民银行决定下调金融机构存款准备金率'
const repoTitle = /^公开市场业务交易公告\[(20\d\d)\]第(\d+)号$/
const normalize = (text: string) => text.normalize('NFKC').replace(/\s+/g, '')
type Point = [id: string, value: number, scope?: string]

function make(family: Family, period: string, url: string, releasedAt: string, seen: string,
  locator: string, data: Point[]): Release {
  const observations = data.map(([indicatorId, value, scope]): Observation => ({
    indicatorId, period, value, previous: null, before: null, ...(scope ? { scope } : {}),
  }))
  return {
    family, period, url, locator, observations, sourceId: 'pbc', timeBasis: 'page', zone: 'Asia/Shanghai',
    releasedAt, firstSeenAt: seen, knownAt: seen, plannedAt: null, vintage: 'release',
  }
}

const lprLocator = '全国银行间同业拆借中心受权公告，1 年期与 5 年期以上报价'
const rrrLocator = '人民币存款准备金率调整决定，按生效日与适用机构区分'
const special = '汽车金融公司、金融租赁公司'
const repoLocator = (issue: string, tenor: string) => '公开市场业务交易公告第 ' + issue + ' 号，' + tenor + '逆回购表中操作利率'

// 稿件来源：中国人民银行网站。Only measured releases, separate from discovery below.
export const policyCnSample: Release[] = [
  make('CN-LPR', '2026-12', directories['CN-LPR'] + '2026122108221324472/index.html',
    '2026-12-21T01:00:00.000Z', '2026-12-27T19:21:33.594Z', lprLocator, [['cn.lpr.1y', 3], ['cn.lpr.5y', 3.5]]),
  make('CN-REPO', '2026-10-30', repo + '2026103008462393538/index.html',
    '2026-10-30T01:20:30.000Z', '2026-12-27T19:21:34.461Z', repoLocator('210', '7天'), [['cn.repo.7d', 1.4]]),
  make('CN-OVERNIGHT', '2026-12-25', repo + '2026122508495332864/index.html',
    '2026-12-25T01:20:30.000Z', '2026-12-27T19:21:35.415Z', repoLocator('252', '隔夜'), [['cn.repo.overnight', 1.25]]),
  make('CN-RRR', '2025-05-15', directories['CN-RRR'] + '2025092212554653911/index.html',
    '2025-05-07T02:00:00.000Z', '2026-12-27T19:21:52.135Z', rrrLocator,
    [['cn.rrr', -50, '一般机构（不含已执行5%者）'], ['cn.rrr', -500, special]]),
]

function check(ok: unknown): asserts ok {
  if (!ok) throw Error('check_manually')
}

function checkUrl(url: string, family: Family) {
  const root = directories[family]
  check(url.startsWith(root) && /^(?:\d{7}|20\d{17})\/index\.html$/.test(url.slice(root.length)))
}

function rate(value: string) {
  check(/^\d{1,2}(?:\.\d{1,4})?%$/.test(value))
  return Number(value.slice(0, -1))
}

function reduction(value: string) {
  check(/^\d{1,2}(?:\.\d{1,2})?$/.test(value) && +value > 0)
  return -Math.round(+value * 100)
}

function cut(text: string, announced: string) {
  // Require exact coverage. An unrecognized exception or extra cut must be reviewed.
  const match = /中国人民银行决定,自(20\d\d)年(\d{1,2})月(\d{1,2})日(?:起)?,下调金融机构存款准备金率([\d.]+)个百分点\(不含已执行([\d.]+)%存款准备金率的金融机构\)(?:,下调汽车金融公司和金融租赁公司存款准备金率([\d.]+)个百分点)?。$/.exec(text)
  check(match)
  const effective = [match[1], match[2].padStart(2, '0'), match[3].padStart(2, '0')].join('-')
  check(validPeriod(effective) && effective >= announced)
  const data: Point[] = [['cn.rrr', reduction(match[4]), '一般机构（不含已执行' + rate(match[5] + '%') + '%者）']]
  if (match[6]) data.push(['cn.rrr', reduction(match[6]), special])
  return { effective, data }
}

export function parsePolicyCn(family: Family, month: string, url: string, html: string,
  seen = new Date().toISOString()): Release[] {
  checkUrl(url, family)
  check(validPeriod(month) && /^20\d\d-\d\d$/.test(month))
  const doc = htmlDocument(html)
  check(doc.querySelectorAll('title').length === 1)
  const title = normalize(doc.title)
  const day = doc.querySelector('meta[name="PubDate"]')?.getAttribute('content')
  const times = doc.body.textContent.match(/20\d\d-\d\d-\d\d (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d/g)
  check(day && validPeriod(day) && day.length === 10 && times?.length === 1 && times[0].startsWith(day + ' '))
  const releasedAt = new Date(times[0].replace(' ', 'T') + '+08:00').toISOString()
  check(instant(seen) >= releasedAt && Date.parse(seen) <= Date.now())
  const heading = Array.from(doc.querySelectorAll('h2'), e => e.textContent).join('')
  const articles = doc.querySelectorAll('#zoom')
  check(title === normalize(heading) && title === normalize(doc.querySelector('meta[name="ArticleTitle"]')?.getAttribute('content') ?? '')
    && articles.length === 1)
  const text = normalize(articles[0].textContent)
  if (family === 'CN-RRR') {
    check(title === rrrTitle)
    // Migrated policy announcements can have a later date embedded in their URL.
    const { effective, data } = cut(text, day)
    return effective.startsWith(month) ? [make(family, effective, url, releasedAt, seen, rrrLocator, data)] : []
  }
  check(day.startsWith(month))
  const key = url.slice(directories[family].length, -'/index.html'.length)
  const dated = family === 'CN-LPR' ? lprArchive.get(month) : undefined
  if (dated) check(dated.url === url && dated.day === day)
  else if (key.length === 19) check(key.startsWith(day.replaceAll('-', '')))
  const date = day.slice(0, 4) + '年' + +day.slice(5, 7) + '月' + +day.slice(8) + '日'
  if (family === 'CN-LPR') {
    const prefix = '中国人民银行授权全国银行间同业拆借中心公布,' + date + '贷款市场报价利率(LPR)为:'
    // The July 2024 release has a second, separate publication-time notice.
    const shifted = day === '2024-07-22'
    const suffix = shifted ? lprSuffix.replace('公告','及调整发布时间公告') : lprSuffix
    const sections = shifted ? text.split('。二、') : [text]
    if (shifted) check(sections.length === 2 && sections[0].startsWith('一、') &&
      sections[1].endsWith('自2024年7月22日起,将LPR发布时间由每月20日(遇节假日顺延)上午9:15调整为9:00。'))
    const announcement = shifted ? sections[0].slice(2) + '。' : text
    check(title === date + suffix && announcement.startsWith(prefix))
    const pair = /^1年期LPR为([\d.]+%),5年期以上LPR为([\d.]+%)。以上LPR在下一次发布LPR之前有效。$/.exec(announcement.slice(prefix.length))
    check(pair)
    return [make(family, month, url, releasedAt, seen, lprLocator,
      [['cn.lpr.1y', rate(pair[1])], ['cn.lpr.5y', rate(pair[2])]])]
  }
  const issue = repoTitle.exec(title)
  check(issue && issue[1] === day.slice(0, 4))
  const overnight = family === 'CN-OVERNIGHT'
  if ((day >= transition) !== overnight) return []
  const tenor = overnight ? '隔夜' : '7天'
  const label = overnight ? tenor : '7天期'
  // An overnight amount in a seven-day bulletin, a bill auction or a multiple-price tender is not a fixed rate.
  if (!text.includes(label + '逆回购操作情况')) return []
  check(text.startsWith(date + '中国人民银行以固定利率、数量招标方式开展了') && !text.includes('多重价位中标'))
  const tables = articles[0].querySelectorAll('table')
  check(tables.length === 1)
  const rows = Array.from(tables[0].rows, tr => Array.from(tr.cells, td => normalize(td.textContent)))
  check(rows.length === 2 && rows[0].join('/') === '期限/操作利率/投标量/中标量'
    && rows[1].length === 4 && rows[1][0] === tenor)
  return [make(family, day, url, releasedAt, seen, repoLocator(issue[2], tenor),
    [[overnight ? 'cn.repo.overnight' : 'cn.repo.7d', rate(rows[1][1])]])]
}

// Select one release date, never crawl all announcements in a month. Two
// numbered bulletins on that date can refer to different instruments.
function candidates(family: Family, month: string, html: string) {
  const doc = htmlDocument(html)
  const links = new Map<string, string>()
  const lpr = month.slice(0, 4) + '年' + Number(month.slice(5)) + '月'
  for (const link of doc.querySelectorAll('a[href]')) {
    const title = normalize(link.getAttribute('title') ?? link.textContent)
    if (family === 'CN-LPR' ? !title.startsWith(lpr) || !title.endsWith(lprSuffix)
      : family === 'CN-RRR' ? title !== rrrTitle : !repoTitle.test(title)) continue
    const href = link.getAttribute('href')!
    const url = href.startsWith('/') ? origin + href : href
    checkUrl(url, family)
    const date = url.slice(directories[family].length, -'/index.html'.length).slice(0, 8)
    if (family === 'CN-OVERNIGHT' || family === 'CN-REPO') {
      if (date.length !== 8 || !date.startsWith(month.replace('-', ''))) continue
    }
    links.set(url, date)
  }
  const latest = [...links.values()].sort().at(-1)
  const urls = [...links.keys()]
  if (family === 'CN-RRR' || family === 'CN-LPR') {
    check(urls.length <= 1)
    return urls
  }
  const group = urls.filter(url => links.get(url) === latest)
  check(group.length <= 2)
  return group
}

// The official first page rolls forward. Keep dated links for historical
// backfills only. A current-month task always uses the live directory.
const archives = new Map([
  ['CN-REPO:2026-10', repo + '2026103008462393538/index.html'],
  ['CN-RRR:2025-05', directories['CN-RRR'] + '2025092212554653911/index.html'],
  ['CN-OVERNIGHT:2026-12', repo + '2026122508495332864/index.html'],
])

export async function fetchPolicyCn(family: Family, month: string, request: typeof fetch = fetch,
  source?: string): Promise<Release[]> {
  check(Object.hasOwn(directories, family) && /^20\d\d-\d\d$/.test(month) && validPeriod(month))
  const current = local.format(new Date()).slice(0, 7)
  if (month > current) throw Error('not_due')
  if ((family === 'CN-REPO' && month >= transition.slice(0, 7))
    || (family === 'CN-OVERNIGHT' && month < transition.slice(0, 7))) return []
  const archive = month < current ? archives.get(family + ':' + month) : undefined
  const fixed = source ?? (family === 'CN-LPR' && month < current ? lprArchive.get(month)?.url
    : family === 'CN-REPO' || family === 'CN-RRR' ? archive : undefined)
  const urls = fixed ? [fixed]
    : candidates(family, month, await readPbcPage(directories[family] + 'index.html', request) ?? '')
  if (!urls.length && archive) urls.push(archive)
  const rows: Release[] = []
  for (const url of urls) {
    checkUrl(url, family)
    const html = await readPbcPage(url, request)
    if (html) rows.push(...parsePolicyCn(family, month, url, html))
  }
  check(rows.length <= 1)
  return rows
}

const reader = (family: Family) => (month: string, request?: typeof fetch) => fetchPolicyCn(family, month, request)
export const fetchLpr = reader('CN-LPR')
export const fetchRepo7d = reader('CN-REPO')
export const fetchOvernight = reader('CN-OVERNIGHT')
export const fetchRrr = reader('CN-RRR')

// PBC, Q4 2024 Monetary Policy Report, section III. The two public
// reposts identify the 5% exception. No clock time for the original
// policy announcement is inferred from the later retrospective report.
const rrrReview = '2026-12-28T09:45:05.000Z'
const annualCuts = new Map([
  ['2024-02-05','https://app.www.gov.cn/govdata/gov/202401/25/511522/article.html'],
  ['2024-09-27','https://jrj.sh.gov.cn/SCGK194/20240927/aed2fab1ac42419082498a3e7b4151df.html'],
])
export function reviewedRrr(month: string, asOf: string): Release[] {
  if (instant(asOf) < rrrReview) return []
  return [...annualCuts].filter(([day])=>day.slice(0,7)===month).map(([period,copy])=>({
    family:'CN-RRR', period, vintage:'historical.2024-Q4', sourceId:'pbc',
    url:origin + '/goutongjiaoliu/113456/113469/5587716/2025022618190099812.pdf#page=20',
    locator:'2024 年第四季度中国货币政策执行报告，三、下调金融机构存款准备金率，按生效日。范围核对 '+copy,
    zone:'Asia/Shanghai', timeBasis:'retrieval', firstSeenAt:rrrReview, knownAt:rrrReview,
    plannedAt:null, releasedAt:null,
    observations:[{indicatorId:'cn.rrr',period,scope:'一般机构（不含已执行5%者）',value:-50,previous:null,before:null}],
  }))
}

// Two independently named tenders on either side of the regime change.
// The normal current-day poll must never issue these archive requests.
const transitionDays = {
  'repo-7d': ['2026102608470458194','2026102708510355509','2026102808465912088','2026102908501935376','2026103008462393538'],
  overnight: ['2026110208540841613','2026110309140391220','2026110408563592581','2026110509101362150','2026110609100813149'],
}

export async function fetchTransition(feed: keyof typeof transitionDays, month:string, request:typeof fetch) {
  const family = feed==='repo-7d' ? 'CN-REPO' : 'CN-OVERNIGHT'
  const rows: Release[] = []
  for (const key of transitionDays[feed]) {
    const day = key.slice(0,4)+'-'+key.slice(4,6)+'-'+key.slice(6,8)
    check(day.startsWith(month+'-') && day <= local.format(new Date()))
    const result = await fetchPolicyCn(family,month,request,repo+key+'/index.html')
    check(result.length===1 && result[0].period===day)
    rows.push(result[0])
  }
  return rows
}
