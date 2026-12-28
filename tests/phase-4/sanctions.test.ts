import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchSanctions, validSanctionsLead } from '../../server/monitor/sanctions.ts'

const start = '2026-12-18T13:00:00.000Z'
const seen = '2026-12-19T03:00:00.000Z' // still December 18 in New York
const base = 'https://ofac.treasury.gov'
const index = base + '/recent-actions/index.json'
const path = '/recent-actions/20261218/'
const url = base + path
const announcement = {
  title: 'Iran-related and Cuba Designations, Updates, and Removals; Issuance of Russia-related General Licenses',
  date: '2026-12-18', category: 'sanctions-list-updates', url: path,
}
const heading = '<h1>' + announcement.title + '</h1><time>12/18/2026</time>'
const entity = '<h4>The following entities have been added to OFAC’s SDN List:</h4>' +
  '<p>TEST OIL CO; Organization Type: Extraction of crude petroleum; Entity Code 123 [CUBA-EO14404].</p>'
const tanker = '<h4>The following vessel has been added to OFAC’s SDN List:</h4>' +
  '<p>TEST SHIP (ABC) LPG Tanker Example flag; Vessel Registration Identification IMO 1234567; (vessel) [IRAN-EO13846].</p>'
const license = '<p>OFAC also is issuing <a href="https://example.invalid/">Russia-related General License 131M</a>, ' +
  '“Authorizing Certain Transactions for the Sale of Lukoil International GmbH.”</p>'
const lead = { key: 'OFAC-20261218', period: '2026-12-18', url, firstSeenAt: seen }
const html = (body: string) => new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
const read = (items: unknown, ...pages: Response[]) => {
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(items))
  for (const page of pages) request.mockResolvedValueOnce(page)
  return request
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(seen)
})
afterEach(() => vi.useRealTimers())

it('只核对同一美国东部日期的目录和原文，不跟随正文链接，合并同一公告，剔除个人和删除行', async () => {
  const body = heading + entity + license + tanker +
    '<h4>The following deletions have been made to OFAC’s SDN List:</h4>' +
    '<p>NOT ADDED; Organization Type: Central banking; Entity Code 789 [CUBA-EO14404].</p>' +
    '<h4>The following individual has been added to OFAC’s SDN List:</h4><p>PRIVATE [IRAN-EO13846].</p>'
  const request = read([announcement, announcement, { ...announcement, date: '2026-12-17' },
    { ...announcement, date: '2026-12-19' }, { ...announcement, category: 'miscellaneous' },
    { ...announcement, title: 'Iran-related Designations Removals' }], html(body))
  const result = await fetchSanctions(start,request)
  expect(result).toEqual([{ ...lead, releasedAt: null, title: '美国财政部 OFAC 公布 SDN 清单新增对象和制裁相关通用许可',
    impact: '新增对象涉及古巴相关项目的原油开采、伊朗相关项目的能源运输船舶。俄罗斯相关通用许可 131M 涉及卢克石油国际公司。' }])
  expect(request.mock.calls.map(args => args[0])).toEqual([index,url])
  expect(request).toHaveBeenLastCalledWith(url,expect.objectContaining({ redirect: 'error', credentials: 'omit' }))
  expect(validSanctionsLead(lead)).toBe(true)
  expect(validSanctionsLead({ ...lead, period: '2026-12-19' })).toBe(false)
  expect(validSanctionsLead({ ...lead, key: 'OFAC-20261218-44', url: url.slice(0,-1) + '_44/' })).toBe(true)
})

it('验过的公告及同日非重大通知不再重复下载，许可标题须有明确涉及领域', async () => {
  const checked = new Set<string>()
  const routine = entity.replace('Extraction of crude petroleum','Production of goods') +
    license.replace('Lukoil International GmbH','Generic Furniture LLC')
  const request = read([announcement],html(heading + routine))
  expect(await fetchSanctions(start,request,new Set(),checked)).toEqual([])
  expect(checked).toEqual(new Set([url]))
  const retry = read([announcement])
  expect(await fetchSanctions(start,retry,checked)).toEqual([])
  expect(retry).toHaveBeenCalledTimes(1)
})

it('行政变更、旧条目、公司名称、不相符的制裁项目和否定陈述均非新制裁', async () => {
  for (const changed of [
    entity.replace('entities have been added to','changes have been made to'),
    entity.replace('Extraction of crude petroleum','Manufacture of furniture'),
    entity.replace('CUBA-EO14404','VENEZUELA'), entity.replace('CUBA-EO14404','OTHER') + ' (Linked To: [CUBA-EO14404])',
    entity.replace('TEST OIL CO','TEST BANK -to- ANOTHER BANK'),
    tanker.replace('Vessel Registration Identification IMO','Title'),
    license.replace('issuing','issuing no'),
  ]) {
    expect(await fetchSanctions(start,read([announcement],html(heading + changed)))).toEqual([])
  }
})

it('多份能源许可均须在原文中找到，发布时刻和生效条件不从标题推断', async () => {
  const title = 'Issuance of Amended Russia-related General Licenses'
  const body = '<h1>' + title + '</h1><time>12/18/2026</time>' +
    '<p>Additionally, OFAC is issuing Russia-related General License 55G, "Authorizing Certain Services Related to Sakhalin-2;" ' +
    'and Russia-related General License 115E, "Authorizing Certain Transactions Related to Civil Nuclear Energy."</p>'
  const items = [{ ...announcement, category: 'general-licenses', title }]
  const result = await fetchSanctions(start,read(items,html(body)))
  expect(result).toMatchObject([{ ...lead, releasedAt: null, impact:
    '俄罗斯相关通用许可 55G 涉及萨哈林二号项目。俄罗斯相关通用许可 115E 涉及民用核能。' }])
})

it('外域、非定日路径、错配日期、冲突标题、伪造目录和超限响应均中止', async () => {
  for (const value of ['//evil.invalid/bad',url,path + '?a=b','/recent-actions/20261217/','/recent-actions/20261218/../']) {
    const request = read([{ ...announcement, url: value }])
    await expect(fetchSanctions(start,request)).rejects.toThrow('bulletin_invalid_feed')
    expect(request).toHaveBeenCalledTimes(1)
  }
  for (const data of [null,[], { ok:true },[announcement, { ...announcement, title:'Iran Designation' }]]) {
    await expect(fetchSanctions(start,read(data))).rejects.toThrow('bulletin_invalid_feed')
  }
  const redirect = Response.json([announcement])
  Object.defineProperty(redirect, 'redirected', { value: true })
  await expect(fetchSanctions(start,vi.fn<typeof fetch>().mockResolvedValue(redirect))).rejects.toThrow('bulletin_invalid_feed')
  await expect(fetchSanctions(start,read(['a'.repeat(1024*1024)]))).rejects.toThrow('bulletin_invalid_feed')
})

it('目录单独不发快讯，错页和超长页面保留待核线索', async () => {
  for (const page of [heading, heading + entity.split('<p>')[0], heading.replace('12/18','12/19') + entity,heading.replace('Iran','Russia') + entity,
    heading + '<time>12/18/2026</time>' + entity,heading + entity + 'a'.repeat(512*1024)]) {
    const checked = new Set<string>()
    await expect(fetchSanctions(start,read([announcement],html(page)),new Set(),checked))
      .rejects.toMatchObject({ message: 'bulletin_unverified', verified: [], pending: [lead] })
    expect(checked.size).toBe(0)
  }
})

it.each([403,429])('HTTP %i 立即停止该站下载，保留已核原文与未处理线索', async status => {
  const items = [announcement, ...[1,2].map(n => ({ ...announcement, url: path.slice(0,-1) + '_' + n + '/' }))]
  const request = read(items,html(heading + entity),new Response('',{ status }))
  await expect(fetchSanctions(start,request)).rejects.toMatchObject({ message: 'http_' + status, verified: [lead],
    pending: [{ key:'OFAC-20261218-1' },{ key:'OFAC-20261218-2' }] })
  expect(request).toHaveBeenCalledTimes(3)
})

it('一次最多四篇并显式提示余量，日界之外的上次成功时刻不可在未来', async () => {
  const items = [1,2,3,4,5].map(n => ({ ...announcement, url: path.slice(0,-1) + '_' + n + '/' }))
  const request = read(items,...items.map(() => html(heading + entity)))
  await expect(fetchSanctions('2026-12-19T12:00:00.000Z',request)).rejects.toThrow('invalid_bulletin_window')
  await expect(fetchSanctions(start,request)).rejects.toMatchObject({ message:'bulletin_overflow',
    pending:[{ key:'OFAC-20261218-5' }] })
  expect(request).toHaveBeenCalledTimes(5)
})
