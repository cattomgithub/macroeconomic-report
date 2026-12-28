import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { buildApi } from '../../server/api.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { reviewedHicp } from '../../server/collection/euroHistory.ts'
import { japanSample } from '../../server/collection/japan.ts'
import { jgbSample } from '../../server/collection/jgb.ts'
import { nbsSample } from '../../server/collection/nbs.ts'
import { pbcSample } from '../../server/collection/pbc.ts'
import { shift } from '../../server/collection/schedule.ts'
import { parseTreasury, treasurySample } from '../../server/collection/treasury.ts'
import { recordRelease } from '../../server/data/store.ts'
import type { Release } from '../../server/data/types.ts'
import { openReader, openWriter } from '../../server/db.ts'
import { briefs, type Brief } from '../../server/reader/briefs.ts'

const now = '2026-12-28T12:00:00.000Z'

function fixture(releases: Release[]) {
  const dir = mkdtempSync(join(tmpdir(), 'briefs-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'test.sqlite')
  const db = openWriter(path, 'replay')
  try {
    initializeCatalog(db)
    for (const row of releases) recordRelease(db, row)
  } finally {
    db.close()
  }
  const reader = openReader(path)
  onTestFinished(() => reader.close())
  return { path, reader }
}

// Synthetic period variants for coverage boundaries only, never used by preview.ts.
function atPeriod(input: Release, period: string): Release {
  return { ...input, period, observations: input.observations.map((row) => ({ ...row, period })) }
}

it('简报只读接口按栏目顺序返回两列同源观测，支持历史截点，与报告、快讯相互独立', async () => {
  const months = [nbsSample[0], nbsSample[1], pbcSample[0], japanSample[1]]
  const { path } = fixture([
    ...treasurySample,
    ...jgbSample,
    ...months.flatMap((row) => [row, atPeriod(row, shift(row.period, -1))]),
    ...['2026-01', '2026-02'].flatMap((p) => [
      ...reviewedHicp('hicp', p, now),
      ...reviewedHicp('eu-prices', p, now),
    ]),
  ])
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(now)
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const app = buildApi(path)
  onTestFinished(() => app.close())
  const url = '/api/reader/briefs'
  const response = await app.inject(url)
  expect(response.statusCode).toBe(200)
  expect(response.headers['cache-control']).toBe('no-store')
  const list = response.json<{ result: Brief[] }>().result
  expect(list.map((b) => b.id)).toEqual(['treasury', 'tokyo', 'prices', 'pmi', 'euro', 'japan', 'money'])
  expect(list[0]).toMatchObject({
    ids: ['us.ust.10y', 'us.ust.2y'],
    names: ['10 年期', '2 年期'],
    source: 'U.S. Department of the Treasury',
    unit: '%',
    url: expect.stringContaining('home.treasury.gov'),
    knownAt: '2026-12-27T18:30:40.369Z',
  })
  expect(list[0].rows.at(-1)).toEqual({ period: '2026-04-13', a: 4.3, b: 3.78 })
  expect(list[1].basis[0]).toContain('2025 年基准，表 1-2')
  expect(list[1].basis[1]).toContain('中旬速报')
  expect(list[4].source).toBe('Eurostat')
  expect(list[5].rows.at(-1)).toEqual({ period: '2026-04-13', a: 3.698, b: 2.467 })
  expect(list[6].rows.at(-1)).toEqual({ period: '2026-11', a: 7.1, b: 4.2 })
  expect((await app.inject(url + '?asOf=2026-12-27T00:00:00.000Z')).json().result).toEqual([])
  expect((await app.inject(url + '?asOf=2026-12-29T00:00:00.000Z')).statusCode).toBe(400)
  expect((await app.inject('/api/reader/reports')).json().result).toEqual([])
  expect((await app.inject('/api/reader/calendar')).json().result).toEqual([])
})

it('日度按最近一年交易日保留缺值和零值，末期缺列时不回退到旧数据', () => {
  const early = '2026-04-13T21:00:00.000Z'
  const { reader } = fixture([
    ...parseTreasury('2025-04', 'US-UST', 'Date,2 Yr,10 Yr\n04/11/2025,2,3', early),
    ...parseTreasury(
      '2026-04',
      'US-UST',
      'Date,2 Yr,10 Yr\n04/08/2026,0,-0.1\n04/10/2026,N/A,0.1\n04/13/2026,0.2,0',
      early,
    ),
    ...parseTreasury('2026-04', 'US-UST', 'Date,2 Yr,10 Yr\n04/14/2026,0.1,N/A', now),
  ])
  expect(briefs(reader, early)[0].rows).toEqual([
    { period: '2026-04-08', a: -0.1, b: 0 },
    { period: '2026-04-09', a: null, b: null },
    { period: '2026-04-10', a: 0.1, b: null },
    { period: '2026-04-13', a: 0, b: 0.2 },
  ])
  expect(briefs(reader, now)).toEqual([])
})

it('月度不跨基期，不重复原文前值，至少有两期可比，且最多回溯 36 个月', () => {
  const cpi = nbsSample[1]
  const pmi = nbsSample[0]
  const { reader } = fixture([
    atPeriod(cpi, '2025-12'),
    atPeriod(cpi, '2026-01'),
    { ...atPeriod(cpi, '2026-03'), knownAt: now, firstSeenAt: now, url: 'https://example.org/?token=hidden' },
    atPeriod(pmi, shift(pmi.period, -36)),
    atPeriod(pmi, shift(pmi.period, -35)),
    pmi,
  ])
  expect(briefs(reader, cpi.knownAt).map((b) => b.id)).toEqual(['pmi'])
  const [prices, survey] = briefs(reader, now)
  expect(prices.rows.map((r) => r.period)).toEqual(['2026-01', '2026-02', '2026-03'])
  expect(prices.rows[1]).toEqual({ period: '2026-02', a: null, b: null })
  expect(prices.url).toBeNull()
  expect(prices.basis.every((b) => b.includes('2025 年基期'))).toBe(true)
  expect(survey.rows).toHaveLength(36)
  expect(survey.rows.at(-2)).toMatchObject({ a: null, b: null })
  expect(JSON.stringify(prices)).not.toContain('hidden')
})

it('欧元区固定成员和变动成员的统计范围不能混用', () => {
  const { reader } = fixture(
    ['2026-01', '2026-02'].flatMap((period) => [
      ...reviewedHicp('hicp', period, now)
        .map((row) => ({ ...row, vintage: 'current' }))
        .slice(-1),
      ...reviewedHicp('eu-prices', period, now),
    ]),
  )
  expect(briefs(reader, now)).toEqual([])
})
