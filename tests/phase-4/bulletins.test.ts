import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { BulletinError, downloadBulletin, fetchBulletins, validFedLead } from '../../server/monitor/bulletins.ts'

const feed = 'https://www.federalreserve.gov/feeds/press_monetary.xml'
const root = 'https://www.federalreserve.gov/newsevents/pressreleases/monetary'
const iso = '2023-03-19T21:01:00.000Z'
const since = '2023-03-19T20:50:00.000Z'
const url = root + '20230319a.htm'
const swap = 'Coordinated central bank action to enhance the provision of U.S. dollar liquidity'
const opening = 'The Bank of Canada and the Federal Reserve are announcing a coordinated action to enhance dollar liquidity swap lines.'
const change = 'Participants have agreed to increase the frequency of tenders.'
const pub = 'Sun, 19 Mar 2023 21:00:00 GMT'
const scan = (s: string) => new Response(s, { headers: { 'content-type': 'text/xml; charset=utf-8' } })
const page = (s: string) => new Response(s, { headers: { 'content-type': 'text/html' } })
const lead = { key: 'FED-SWAPS', period: '2023-03-19', url, firstSeenAt: iso }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(iso)
})
afterEach(() => vi.useRealTimers())

function item(link = url, title = swap, stamp = pub) {
  return '<item><title>' + title + '</title><link><![CDATA[' + link + ']]></link><guid>' + link + '</guid>'
    + '<category>Monetary Policy</category><pubDate>' + stamp + '</pubDate></item>'
}

function rss(...items: string[]) {
  return '<rss version="2.0"><channel><title>FRB: Press Release - Monetary Policy</title>'
    + '<link>https://www.federalreserve.gov/feeds/feeds.htm</link>' + items.join('') + '</channel></rss>'
}

function article(headline = swap, first = opening, extra = change, canonical = url) {
  return '<meta property="og:url" content="' + canonical + '"><div id="article"><div class="heading">'
    + '<p class="article__time">March 19, 2023</p><h3 class="title">' + headline + '</h3>'
    + '<p class="releaseTime">For release at 5:00 p.m. EDT</p></div>'
    + '<div><p>' + first + '</p><p>' + extra + '</p></div></div>'
}

function source(xml: string, html = article()) {
  return vi.fn<typeof fetch>(async (input, init) => {
    expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' })
    return input === feed ? scan(xml) : page(html)
  })
}

it('同一美联储措施只核验一次，发现时间、官方解禁时间和本地日期分别返回', async () => {
  const request = source(rss(item(), item()))
  const [result] = await fetchBulletins(since, request)
  expect(result).toMatchObject({ ...lead, releasedAt: '2023-03-19T21:00:00.000Z', impact: expect.stringContaining('互换') })
  expect(request.mock.calls.map(([u]) => u)).toEqual([feed, url])
  expect(await fetchBulletins(since, request, new Set([url]))).toEqual([])
  expect(request).toHaveBeenCalledTimes(3)
  expect(validFedLead(lead)).toBe(true)
  expect(validFedLead({ ...lead, period: '2023-03-18' })).toBe(false)
  expect(validFedLead({ ...lead, key: 'FED-DEMO' })).toBe(false)
})

it('无精确原稿时刻时只保留当地日期，不借用 RSS 时间', async () => {
  const request = source(rss(item()), article().replace('For release at 5:00 p.m. EDT', 'For immediate release'))
  expect(await fetchBulletins(since, request)).toMatchObject([{ ...lead, releasedAt: null }])
})

it.each([
  ['FED-TEMP-SWAPS', 'Federal Reserve announces establishment of temporary U.S. dollar liquidity arrangements with other central banks',
    'The Federal Reserve announced establishment of temporary U.S. dollar liquidity arrangements (swap lines) with other authorities.',
    'The facilities will support the provision of U.S. dollar liquidity.'],
  ['FED-DEPOSIT-FUNDING', 'Federal Reserve Board announces it will make available additional funding to eligible depository institutions',
    'The Federal Reserve Board announced it will make available additional funding to eligible depository institutions.',
    'The creation of a new Test Program, offering loans against securities as collateral, was announced.'],
  ...[['FED-CPFF', 'Commercial Paper Funding', 'A liquidity backstop to eligible issuers of commercial paper.'],
    ['FED-PDCF', 'Primary Dealer Credit', 'This facility will offer overnight and term funding.']].map(([key, name, scope]) => [
    key, 'Federal Reserve Board announces establishment of a ' + name + ' Facility',
    'The Federal Reserve Board announced that it will establish a ' + name + ' Facility.',
    scope + ' Authorized under Section 13(3) of the Federal Reserve Act, with approval of the Treasury Secretary.',
  ]),
])('核实 %s 的明示行动、参与者与具体适用范围', async (key, title, first, extra) => {
  const xml = rss(item(url, title))
  const result = await fetchBulletins(since, source(xml, article(title, first, extra)))
  expect(result).toMatchObject([{ ...lead, key, impact: expect.any(String) }])
  await expect(fetchBulletins(since, source(xml, article(title, first, 'See PDF.')))).rejects
    .toMatchObject({ message: 'bulletin_unverified', verified: [], pending: [{ ...lead, key }] })
})

it('例行决议、提案、传闻、未来及过期条目都不查原稿', async () => {
  const request = source(rss(
    item(url, 'Federal Reserve issues FOMC statement'), item(url, 'Minutes of the Federal Open Market Committee'),
    item(url, 'Proposal for ' + swap), item(url, 'Rumors of ' + swap),
    item(url, swap, 'Sun, 19 Mar 2023 21:02:00 GMT'), item(url, swap, 'Thu, 16 Mar 2023 21:00:00 GMT')))
  expect(await fetchBulletins('2023-03-10T00:00:00.000Z', request)).toEqual([])
  expect(request).toHaveBeenCalledOnce()
  expect(await fetchBulletins('2023-03-19T21:00:00.000Z', source(rss(item())))).toEqual([])
})

it('拒绝时区、日期、标题、链接和原稿不一致及传言，待核线索保持原始发现时点', async () => {
  for (const html of [article().replace('EDT', 'EST'), article().replace('March 19', 'March 18'),
    article().replace(url, url + '?track=test'), article('Different announcement'),
    article(swap, 'There are rumors. ' + opening), article(swap, opening, '<script>' + change + '</script>')]) {
    await expect(fetchBulletins(since, source(rss(item()), html))).rejects
      .toMatchObject({ message: 'bulletin_unverified', verified: [], pending: [lead] })
  }
})

it('跨时区美东冬令时按原稿日归并', async () => {
  vi.setSystemTime('2023-01-07T02:01:00.000Z')
  const link = root + '20230106a.htm'
  const xml = rss(item(link, swap, 'Sat, 7 Jan 2023 02:00:00 GMT'))
  const html = article().replace(url, link).replace('March 19', 'January 06').replace('5:00 p.m. EDT', '9:00 p.m. EST')
  expect(await fetchBulletins('2023-01-07T01:00:00.000Z', source(xml, html))).toMatchObject([
    { period: '2023-01-06', releasedAt: '2023-01-07T02:00:00.000Z' },
  ])
})

it('只接受固定渠道、合法日期和定日原文，不跟随外域、查询、伪目录或 XML 实体', async () => {
  for (const xml of [rss(item('https://example.org/monetary20230319a.htm')), rss(item(url + '?q=1')),
    rss(item(root + '20230320a.htm')), rss(item(root + '../monetary20230319a.htm')), rss(item()).replace('Sun,', 'Sat,'),
    rss(item()).replace('FRB:', 'Third party:'), '<!DOCTYPE rss>' + rss(item())]) {
    const request = source(xml)
    await expect(fetchBulletins(since, request)).rejects.toThrow('bulletin_invalid_feed')
    expect(request).toHaveBeenCalledOnce()
  }
  const no = vi.fn<typeof fetch>()
  await expect(downloadBulletin('https://example.org/', no)).rejects.toThrow('invalid_bulletin_url')
  await expect(fetchBulletins('2023-03-20T00:00:00.000Z', no)).rejects.toThrow('invalid_bulletin_window')
  expect(no).not.toHaveBeenCalled()
})

it.each([403, 429])('HTTP %i 不重试，已核验项目和剩余请求分开保留', async status => {
  const links = ['a', 'b', 'c'].map(suffix => root + '20230319' + suffix + '.htm')
  const request = vi.fn<typeof fetch>(async input => {
    if (input === feed) return scan(rss(...links.map(u => item(u))))
    return input === url ? page(article()) : new Response(null, { status })
  })
  await expect(fetchBulletins(since, request)).rejects.toMatchObject({
    message: 'http_' + status, verified: [lead], pending: links.slice(1).map(u => ({ ...lead, url: u })),
  })
  expect(request).toHaveBeenCalledTimes(3)
})

it('每批最多核四篇，传回已核实链接即可断点续查', async () => {
  const links = ['a', 'b', 'c', 'd', 'e'].map(suffix => root + '20230319' + suffix + '.htm')
  const request = vi.fn<typeof fetch>(async u => u === feed
    ? scan(rss(...links.map(link => item(link)))) : page(article().replace(url, String(u))))
  const error = await fetchBulletins(since, request).catch(e => e as BulletinError)
  if (!(error instanceof BulletinError)) throw Error('expected_overflow')
  expect(error.message).toBe('bulletin_overflow')
  expect(error.pending).toEqual([{ ...lead, url: links[4] }])
  expect(request).toHaveBeenCalledTimes(5)
  const result = await fetchBulletins(since, request, new Set(error.verified.map(b => b.url)))
  expect(result).toMatchObject([{ url: links[4] }])
  expect(request).toHaveBeenCalledTimes(7)
})

it('拒绝大响应、异常类型、重定向和读取失败，错误不泄露原始响应', async () => {
  const redirect = scan(rss(item()))
  Object.defineProperty(redirect, 'redirected', { value: true })
  for (const bad of [scan('x'.repeat(128 * 1024 + 1)), page(rss(item())), redirect]) {
    await expect(fetchBulletins(since, async () => bad)).rejects.toThrow('bulletin_invalid_feed')
  }
  await expect(fetchBulletins(since, async () => { throw Error('private_error') })).rejects.toThrow('bulletin_read_failed')
  await expect(fetchBulletins(since, source(rss(item()), 'x'.repeat(512 * 1024 + 1)))).rejects.toThrow('bulletin_unverified')
})
