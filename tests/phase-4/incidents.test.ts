import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { buildApi } from '../../server/api.ts'
import { acquire, release, setPause } from '../../server/collection/residentPlan.ts'
import { blockedProviders, runSlot } from '../../server/collection/schedule.ts'
import { collectBatch } from '../../server/collection/pipeline.ts'
import { openWriter } from '../../server/db.ts'
import { claimNextResearch, listEditions } from '../../server/monitor/editions.ts'
import { claim, enqueue } from '../../server/jobs.ts'
import { saveDraft, saveReview } from '../../server/reports.ts'
import { listFlashes } from '../../server/monitor/flashes.ts'
import { bulletinStatus, pollBulletins } from '../../server/monitor/incidents.ts'
import { monitorStatus } from '../../server/monitor/reading.ts'
import { residentTick } from '../../server/monitor/scheduler.ts'

const fed = 'fed-bulletins'
const start = '2023-03-19T20:50:00.000Z'
const detected = '2023-03-19T21:01:00.000Z'
const verified = '2023-03-19T21:17:00.000Z'
const root = 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20230319'
const name = 'Coordinated central bank action to enhance the provision of U.S. dollar liquidity'
const xml = () => new Response(`<rss version="2.0"><channel><title>FRB: Press Release - Monetary Policy</title>
  <link>https://www.federalreserve.gov/feeds/feeds.htm</link>${['a','a','b'].map(k =>
    `<item><title>${name}</title><link>${root + k}.htm</link><guid>${root + k}.htm</guid>
    <category>Monetary Policy</category><pubDate>Sun, 19 Mar 2023 21:00:00 GMT</pubDate></item>`).join('')}
  </channel></rss>`, { headers: { 'content-type': 'text/xml' } })
const page = (url: string) => new Response(`<meta property="og:url" content="${url}"><div id="article">
  <div class="heading"><p class="article__time">March 19, 2023</p><h3 class="title">${name}</h3>
  <p class="releaseTime">For release at 5:00 p.m. EDT</p></div><div>
  <p>The Bank of Canada and the Federal Reserve are announcing a coordinated action to enhance dollar liquidity swap lines.</p>
  <p>Participants have agreed to increase the frequency of tenders.</p></div></div>`, { headers: { 'content-type': 'text/html' } })

function scenario(when = start, profile: 'public' | 'core' = 'public') {
  const dir = mkdtempSync(join(tmpdir(), 'macro-news-'))
  const file = join(dir, 'live.sqlite')
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(when)
  const db = openWriter(file)
  const app = buildApi(file)
  onTestFinished(async () => {
    vi.useRealTimers()
    await app.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const owner = acquire(db, profile)
  residentTick(db, owner)
  return { db, owner, app }
}

it('同一事件多篇报道先留线索，断网重启后自动查验来源并合并为一篇，保留初见时间', async () => {
  const { db, owner, app } = scenario()
  const href = '/api/events/NEWS-FED-SWAPS/2023-03-19'
  vi.setSystemTime(detected)
  const failed = vi.fn<typeof fetch>().mockResolvedValueOnce(xml()).mockRejectedValueOnce(Error('private'))
  expect(await pollBulletins(db, owner, fed, failed)).toMatchObject({ posted: 0, error: 'bulletin_read_failed' })
  const pending = (await app.inject(href)).json()
  expect(pending.sources).toHaveLength(2)
  expect(pending).toMatchObject({ status: 'awaiting_original', flash: null, analysis: null })
  expect(listFlashes(db, detected)).toHaveLength(0)
  expect(monitorStatus(db).alerts).toContain('bulletin_unavailable')
  release(db, owner)
  const other = acquire(db, 'public')
  const request = vi.fn<typeof fetch>(async url => String(url).endsWith('xml') ? xml() : page(String(url)))
  expect(await pollBulletins(db, other, fed, request)).toBeUndefined()
  vi.setSystemTime(verified)
  expect(await pollBulletins(db, other, fed, request)).toEqual({ provider: fed, posted: 1, error: null })
  expect(request).toHaveBeenCalledTimes(3)
  const result = (await app.inject(href)).json()
  expect(result.sources).toHaveLength(4)
  expect(result).toMatchObject({ flash: { href, version: 1, verifiedAt: verified, firstSeenAt: detected, discoveryLagMs: 60_000 },
    analysis: null, research: { state: 'queued', level: 'S' } })
  expect((await app.inject(href + '?asOf=' + detected)).json()).toEqual(pending)
  vi.setSystemTime('2023-03-19T21:33:00.000Z')
  expect((await pollBulletins(db, other, fed, request))?.posted).toBe(0)
  expect(request).toHaveBeenCalledTimes(4)
  expect(listEditions(db, verified).filter(e => e.level)).toHaveLength(1)
  expect((await app.inject('/api/monitor')).payload).not.toContain('private')
  // Only the bound original article may stand in for a numeric citation.
  const work = claimNextResearch(db, { worker: 'writer', leaseMs: 300_000 })!
  const createdAt = new Date().toISOString()
  const draftId = saveDraft(db, work.lease, { report: work.report, cutoff: work.cutoff, createdAt,
    title: '模拟审阅', changes: '', author: 'writer', parts: [
      { kind: 'summary', observations: [], content: '测试摘要' },
      { kind: 'body', observations: [], content: '测试正文' },
    ] })
  expect((await app.inject(href)).json().analysis).toBeNull()
  enqueue(db, { key: 'check', kind: 'review' })
  saveReview(db, claim(db, 'check', { worker: 'check', leaseMs: 60_000 })!,
    { draftId, reviewedAt: createdAt, verdict: 'approved', reviewer: 'reviewer', findings: '' })
  expect(residentTick(db, other).published).toBe(1)
  expect((await app.inject(href)).json().analysis.original).toMatchObject({ url: root + 'a.htm', verifiedAt: verified })
  expect(residentTick(db, other).published).toBe(0)
})

it.each([403,429])('HTTP %i 停查一天，进程重启和人工恢复不会清除限流', async status => {
  const { db, owner } = scenario()
  const request = vi.fn<typeof fetch>(async () => new Response('', { status }))
  expect((await pollBulletins(db, owner, fed, request))?.error).toBe('http_' + status)
  expect(blockedProviders(db, runSlot(new Date(), 'scheduled')).has('fed')).toBe(true)
  setPause(db, fed, true)
  setPause(db, fed, false)
  release(db, owner)
  vi.setSystemTime('2023-03-20T12:00:00.000Z')
  const other = acquire(db, 'public')
  expect(await pollBulletins(db, other, fed, request)).toBeUndefined()
  expect(request).toHaveBeenCalledOnce()
  expect(bulletinStatus(db)[0].nextAt).toBe('2023-03-20T20:50:00.000Z')
  vi.setSystemTime('2023-03-25T12:00:00.000Z')
  await pollBulletins(db, other, fed, request)
  expect(monitorStatus(db).alerts).toContain('bulletin_gap')
})

it('H.4.1 同站访问限流会暂停美联储订阅，其他官方机构不受影响', async () => {
  const { db, owner } = scenario()
  await collectBatch(db, 'fed', '2023-03', runSlot(new Date(), 'scheduled'), async () => { throw Error('http_429') })
  const request = vi.fn<typeof fetch>()
  expect(await pollBulletins(db, owner, fed, request)).toBeUndefined()
  expect(request).not.toHaveBeenCalled()
  expect(bulletinStatus(db).map(b => b.paused)).toEqual([true, false])
})

it('OFAC 首次读取失败后仍单独建立基线，当天新增公告只发一次且不推测时刻', async () => {
  const { db, owner } = scenario('2026-12-18T11:00:00.000Z')
  const title = 'Iran-related Designations'
  const index = (extra = false) => Response.json((extra ? ['', '_2'] : ['']).map(n => ({
    title, date: '2026-12-18', category: 'sanctions-list-updates', url: '/recent-actions/20261218' + n + '/',
  })))
  const article = () => new Response('<h1>' + title + '</h1><time>12/18/2026</time>' +
    '<h4>The following entities have been added to OFAC’s SDN List:</h4>' +
    '<p>Example; Organization Type: Extraction of crude petroleum; test [IRAN-EO13846].</p>',
  { headers: { 'content-type': 'text/html' } })
  const request = vi.fn<typeof fetch>().mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce(index())
    .mockResolvedValueOnce(article()).mockResolvedValueOnce(index(true)).mockResolvedValueOnce(article())
    .mockResolvedValueOnce(index(true))
  const poll = () => pollBulletins(db, owner, 'ofac', request)
  expect((await poll())?.error).toBeTruthy()
  vi.setSystemTime('2026-12-18T12:00:00.000Z')
  expect(await poll()).toMatchObject({ posted: 0, error: null })
  vi.setSystemTime('2026-12-18T13:00:00.000Z')
  expect(await poll()).toMatchObject({ posted: 1, error: null })
  vi.setSystemTime('2026-12-18T14:00:00.000Z')
  expect((await poll())?.posted).toBe(0)
  expect(listFlashes(db, new Date().toISOString())).toMatchObject([{
    family: 'NEWS-OFAC-20261218-2', discoveryLagMs: null, releasedAt: null, content: { precision: 'date_only' },
  }])
  expect(request).toHaveBeenCalledTimes(6)
})

it('既有精简档、暂停和丢失进程租约均阻止额外请求', async () => {
  const { db, owner } = scenario(start, 'core')
  const request = vi.fn<typeof fetch>()
  expect(await pollBulletins(db, owner, fed, request)).toBeUndefined()
  release(db, owner)
  const next = acquire(db, 'public')
  setPause(db, 'ofac', true)
  await pollBulletins(db, next, 'ofac', request)
  await expect(pollBulletins(db, owner, fed, request)).rejects.toThrow('collector_lease_lost')
  expect(request).not.toHaveBeenCalled()
})
