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
