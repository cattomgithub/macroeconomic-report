import { cpiSample } from './cpi-sample.ts'
import { verifyWindow } from '../../server/collection/releaseWindow.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import snapshot from '../../docs/phase-1/pmi-2026-12-observation.json' with { type: 'json' }
import { buildApi } from '../../server/api.ts'
import { initializeCatalog, catalog } from '../../server/collection/catalog.ts'
import { importPreview, previewAt, captureSurvey } from '../../server/collection/previews.ts'
import { calculate } from '../../server/collection/derived.ts'
import { syncNotices } from '../../server/collection/evidence.ts'
import { openWriter, type Dataset } from '../../server/db.ts'
import { forecastsAt, recordRelease, registerDictionary } from '../../server/data/store.ts'
import { releases } from '../../server/data/fixtures.ts'

const cutoff = '2026-12-31T01:30:00.000Z'
const period = '2026-12', family = 'CN-PMI', id = 'cn.pmi.manufacturing'
const late = '2026-12-31T02:00:00.000Z'
const published = {
  ...releases.find(r => r.family === family)!, period, plannedAt: cutoff, releasedAt: cutoff,
  url: 'https://example.invalid/fictional-pmi', locator: '假设情景', firstSeenAt: cutoff, knownAt: cutoff,
  observations: [{ indicatorId: id, value: 49.4, period, before: null, previous: null }],
}
const survey = {
  organization: '测试调查机构', url: 'https://example.invalid/poll', indicatorId: id, period,
  basis: catalog.find(i => i.id === id)!.basis, unit: '%', value: 49, statistic: 'median' as const,
  surveyCutoff: '2026-12-23T04:00:00.000Z', publishedAt: '2026-12-26T04:00:00.000Z', plannedAt: cutoff,
}

function store(mode: Dataset = 'replay') {
  const dir = mkdtempSync(join(tmpdir(), 'macro-p0-preview-'))
  const file = join(dir, 'sample.sqlite')
  const db = openWriter(file, mode)
  initializeCatalog(db)
  const app = buildApi(file)
  onTestFinished(async () => { await app.close(); db.close(); rmSync(dir, { recursive: true, force: true }) })
  return { db, read: (time: string) => app.inject({ url: '/api/events/CN-PMI/2026-12?asOf=' + time }) }
}

afterEach(() => vi.useRealTimers())

it('冻结的 PMI 主基准和两条交叉核对在公布后才有差值，不充当具名调查，不暴露供应商原始值', async () => {
  const { db, read } = store()
  const first = importPreview(db, snapshot, late)
  expect(importPreview(db, snapshot, late)).toEqual(first)
  expect(first).toHaveLength(3)
  recordRelease(db, published)
  expect((await read('2026-12-01T00:00:00Z')).statusCode).toBe(404)
  expect((await read('2026-12-31T01:29:59Z')).json().comparisons).toEqual([])
  const response = await read(late)
  expect(response.payload).not.toMatch(/49\.45|49\.5|49\.3|institutions|details|calendarSeries/)
  expect(response.json().comparisons).toEqual(expect.arrayContaining([
    expect.objectContaining({ sourceId: 'wind', role: 'primary', delta: -0.05, unit: '指数点' }),
    expect.objectContaining({ sourceId: 'futunn', role: 'cross_check', series: '534', delta: -0.1 }),
    expect.objectContaining({ sourceId: 'futunn', role: 'cross_check', series: '1003000042', delta: 0.1 }),
  ]))
  expect(calculate(db, 'surprise.' + id, period, late)).toEqual({ value: null, reason: 'no_verified_consensus' })
})

it('不可把旧定义或失效的日历时间拼接到新口径', () => {
  const { db } = store()
  expect(() => importPreview(db, { ...snapshot, publishAt: '2026-12-31T10:00:00+08:00' }, late)).toThrow()
  importPreview(db, snapshot, late)
  registerDictionary(db, [], [{ ...catalog.find(i => i.id === id)!, validFrom: '2026-12-01', basis: '测试变更' }])
  recordRelease(db, published)
  expect(previewAt(db, family, period, late).comparisons).toEqual([])
})

it('经人工核对的独立调查使用服务端实际采集时点，重放不改时间，迟到、错单位、冒用供应商均拒绝', () => {
  const { db } = store()
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime('2026-12-28T00:00:00Z')
  const receipt = captureSurvey(db, survey)
  vi.setSystemTime('2026-12-29T00:00:00Z')
  expect(captureSurvey(db, survey)).toEqual(receipt)
  expect(() => captureSurvey(db, { ...survey, value: 49.1 })).toThrow('conflicting_replay')
  expect(forecastsAt(db, family, period, '2026-12-27T23:59:59.000Z')).toHaveLength(0)
  expect(forecastsAt(db, family, period, receipt.capturedAt)).toHaveLength(1)
  for (const patch of [{ organization: 'Wind' }, { url: 'https://user:pass@example.invalid/' },
    { basis: '同比' }, { unit: '万人' }, { plannedAt: late }, { value: 120 }, { publishedAt: cutoff },
    { surveyCutoff: '2026-12-27T00:00:00.000Z' }]) {
    expect(() => captureSurvey(db, { ...survey, ...patch })).toThrow()
  }
  vi.setSystemTime(cutoff)
  expect(() => captureSurvey(db, { ...survey, organization: '另一调查' })).toThrow()
  recordRelease(db, published)
  expect(calculate(db, 'surprise.' + id, period, late)).toMatchObject({ value: 0.4, unit: '指数点' })
})

it('仅有空白 CPI 日历也可追溯四个口径，不能变为零或挪用其他月份', () => {
  const { db } = store()
  const date = '2027-01-13'
  const record = { kind: 'cpi', primary: 'wind', result: 'matched', country: '美国', date,
    receivedAt: late, provenance: 'wind_mcp_via_ssh',
    rows: ['G0000032','G0000027','G0000034','G0000029'].map(edbIndexCode => ({
      edbIndexCode, publishDate: date, publishDateTime: date + 'T21:30:00+08:00', dataDate: period,
      country: '美国', source: '美国劳工部', frequency: '月', unit: '%', forecast: null, previous: 0, present: null,
    })) }
  expect(importPreview(db, record, late).map(r => r.status)).toEqual(Array(4).fill('empty'))
  expect(forecastsAt(db, 'US-CPI', period, late)).toHaveLength(0)
  expect(db.prepare('SELECT count(*) n FROM forecast_receipts WHERE previous=0').get()?.n).toBe(4)
  record.rows[3].dataDate = '2026-11'
  expect(() => importPreview(db, record, late)).toThrow()
})

it('官方社交账号通知只提供线索，同一条消息不重复，不跟随原稿链接', async () => {
  const { db } = store('live')
  const did = 'did:plc:dzpnwlfj7kwi32oxkhxm4dbr'
  const request = vi.fn<typeof fetch>(async () => Response.json({ feed: [{ post: {
    author: { did, handle: 'usbls.bsky.social' }, uri: 'at://' + did + '/app.bsky.feed.post/3n4cyhc2zg22w',
    indexedAt: '2026-12-10T13:33:00.000Z',
    record: { $type: 'app.bsky.feed.post', createdAt: '2026-12-10T13:32:00.000Z', text: 'November CPI #CPI',
      facets: [{ features: [{ $type: 'app.bsky.richtext.facet#link', uri: 'https://www.bls.gov/news.release/cpi.nr0.htm' }] }] },
  } }] }))
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(late)
  expect(await syncNotices(db, request)).toMatchObject([{ inserted: true, confirmsRelease: false }])
  expect(await syncNotices(db, request)).toMatchObject([{ inserted: false }])
  expect(request.mock.calls.every(([url]) => String(url).startsWith('https://public.api.bsky.app/'))).toBe(true)
  expect(db.prepare('SELECT count(*) n FROM releases').get()?.n).toBe(0)
})

it('只核当期非农通知，时窗外不取数，拒绝复跑且不能生成原稿或预期差', async () => {
  const { db } = store('live')
  vi.stubEnv('BLS_ARCHIVE_ACCESS', '')
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime('2027-01-08T13:29:59Z')
  const did = 'did:plc:dzpnwlfj7kwi32oxkhxm4dbr'
  const request = vi.fn<typeof fetch>(async () => Response.json({ feed: [{ post: {
    author: { did, handle: 'usbls.bsky.social' }, uri: 'at://' + did + '/app.bsky.feed.post/3n4cyhc2zg22w',
    indexedAt: '2027-01-08T13:33:00.000Z',
    record: { $type: 'app.bsky.feed.post', createdAt: '2027-01-08T13:32:00.000Z', text: 'December payrolls',
      facets: [{ features: [{ $type: 'app.bsky.richtext.facet#link', uri: 'https://www.bls.gov/news.release/empsit.nr0.htm' }] }] },
  } }] }))
  const run = () => verifyWindow(db, 'US-NFP', period, request)
  try {
    expect((await run()).status).toBe('not_due')
    expect(request).not.toHaveBeenCalled()
    vi.setSystemTime('2027-01-08T13:40:00Z')
    expect(await run()).toMatchObject({ status: 'notice_only', actual: [], evidence: [{ confirmsRelease: false }],
      verification: { state: 'no_original', firstSeenAt: null, indicators: [{ surprise: null }] } })
    expect((await run()).status).toBe('already_attempted')
    vi.setSystemTime('2027-01-08T14:00:00Z')
    expect((await run()).status).toBe('missed_window')
    expect(request).toHaveBeenCalledTimes(1)
    expect(String(request.mock.calls[0][0])).toMatch(/^https:\/\/public\.api\.bsky\.app\//)
  } finally { vi.unstubAllEnvs() }
})

it('CPI 时窗内仅查一次，失败时明确记录，不能将上期通知作为本期结果', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime('2027-01-13T13:40:00Z')
  vi.stubEnv('BLS_ARCHIVE_ACCESS', '')
  try {
    const { db } = store('live')
    const request = vi.fn<typeof fetch>(async () => new Response('private', { status: 429 }))
    const run = () => verifyWindow(db, 'US-CPI', period, request)
    expect((await run()).status).toBe('http_429')
    expect((await run()).status).toBe('already_attempted')
    expect(request).toHaveBeenCalledTimes(1)
    await expect(verifyWindow(store().db, 'US-CPI', period, request)).rejects.toThrow('live_database_required')
    await expect(verifyWindow(db, 'US-CPI', '2027-12', request)).rejects.toThrow('time_unconfirmed')
  } finally { vi.unstubAllEnvs() }
})

it('恢复后只从定日原稿读取 CPI，四种口径中只有已核的发布前调查生成预期差', async () => {
  const { db } = store('live')
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime('2026-04-10T12:00:00Z')
  vi.stubEnv('BLS_ARCHIVE_ACCESS', 'restored')
  try {
    const indicatorId = 'us.cpi.mom'
    const poll = { ...survey, indicatorId, period: '2026-03', basis: '季调环比',
      surveyCutoff: '2026-04-09T16:00:00.000Z', publishedAt: '2026-04-10T10:00:00.000Z',
      plannedAt: '2026-04-10T12:30:00.000Z', value: 0.8 }
    captureSurvey(db, poll)
    vi.setSystemTime('2026-04-10T12:40:00Z')
    const request = vi.fn<typeof fetch>(async () => new Response(cpiSample))
    const check = await verifyWindow(db, 'US-CPI', '2026-03', request)
    expect(check.status).toBe('ok')
    expect(request).toHaveBeenCalledExactlyOnceWith('https://www.bls.gov/news.release/archives/cpi_04102026.htm',
      expect.objectContaining({ redirect: 'error' }))
    expect(check.verification.discoveryLagMs).toBe(600000)
    expect(check.verification.indicators.map(i => i.surprise?.value)).toEqual([0.1, undefined, undefined, undefined])
    expect(db.prepare('SELECT metric, value FROM derived_values').all()).toMatchObject([{ metric: 'surprise.us.cpi.mom', value: 0.1 }])
    expect(() => captureSurvey(db, poll)).toThrow()
  } finally { vi.unstubAllEnvs() }
})
