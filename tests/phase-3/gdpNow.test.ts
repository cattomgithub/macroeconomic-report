import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { fetchGdpNow, gdpNowIndicators, gdpNowSample, gdpNowSources, parseGdpNow } from '../../server/collection/gdpNow.ts'
import { forecastsAt, isOriginal, observationAt, recordRelease, registerDictionary } from '../../server/data/store.ts'
import { openWriter } from '../../server/db.ts'

const period = '2026-Q4'
const seen = gdpNowSample[0].knownAt
const title = '<title>Current and Past GDPNow Commentaries - Federal Reserve Bank of Atlanta</title>'
const entry = (day: string, quarter: string, value: number) =>
  '<h2>' + day + ', 2026</h2><p>The GDPNow model estimate for real GDP growth (seasonally adjusted annual rate) in the ' +
  quarter + ' quarter of 2026 is <strong>' + value.toFixed(1) + ' percent</strong> on ' + day + '.</p>'

it('按目标季度选择模型更新，保留同值不同日和季后预测，不抄录同日的其他预测', () => {
  const html = title + entry('December 23', 'fourth', 0.8) + entry('December 17', 'fourth', 1.5) +
    '<p>Next update is December 23. Other projections are 3.0 percent.</p>' + entry('October 28', 'third', 3.3)
  expect(parseGdpNow(period, html, seen)).toEqual(gdpNowSample)
  expect(parseGdpNow('2026-Q3', html, seen)).toMatchObject([{ period: '2026-Q3', vintage: 'model.2026-10-28',
    releasedAt: null, knownAt: seen, observations: [{ value: 3.3 }] }])
  const same = parseGdpNow(period, html + entry('December 16', 'fourth', 1.5), seen)
  expect(same).toHaveLength(3)
  expect(parseGdpNow('2026-Q1', html, seen)).toEqual([])
})

it('撤销、更正、错日期、重复日和口径变化都暂停入库', () => {
  const issue = entry('December 23', 'fourth', -0.2)
  expect(parseGdpNow(period, title + issue, seen)[0].observations[0].value).toBe(-0.2)
  for (const invalid of [issue + '<p>Estimate withdrawn.</p>', issue + '<p>Correction</p>', issue + issue,
    issue.replace('December 23', 'December 22'), issue.replace('annual rate', 'quarterly rate'),
    entry('December 31', 'fourth', 3)]) {
    expect(() => parseGdpNow(period, title + invalid, seen)).toThrow('check_manually')
  }
})

it('较早模型晚入库不取代较新模型，不写入 BEA 正式 GDP 或调查共识', () => {
  const dir = mkdtempSync(join(tmpdir(), 'macro-nowcast-'))
  const db = openWriter(join(dir, 'test.sqlite'), 'replay')
  try {
    registerDictionary(db, gdpNowSources, gdpNowIndicators)
    const [prior, recent] = gdpNowSample
    const later = '2026-12-28T01:00:00.000Z'
    recordRelease(db, recent)
    recordRelease(db, { ...prior, knownAt: later, firstSeenAt: later })
    expect(observationAt(db, 'us.gdpnow', period, later)?.observation.value).toBe(0.8)
    expect(observationAt(db, 'us.gdpnow', period, '2026-12-24T12:00:00.000Z')).toBeUndefined()
    expect(observationAt(db, 'us.gdp.annualized', period, later)).toBeUndefined()
    expect(isOriginal(recent.vintage)).toBe(false)
    expect(forecastsAt(db, 'US-GDP', period, later)).toEqual([])
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('只在季度合法时请求固定地址，限流后停止', async () => {
  const request = vi.fn<typeof fetch>(async () => new Response('private', { status: 429 }))
  await expect(fetchGdpNow('2026-12', request)).rejects.toThrow('check_manually')
  await expect(fetchGdpNow(period, request)).rejects.toEqual(new Error('http_429'))
  expect(request).toHaveBeenCalledExactlyOnceWith(gdpNowSample[0].url, expect.objectContaining({ redirect: 'error' }))
})
