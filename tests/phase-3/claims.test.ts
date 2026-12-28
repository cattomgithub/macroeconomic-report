import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { claimsDates, claimsSample, fetchClaims, fetchCurrentClaims, parseClaims } from '../../server/collection/claims.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { pdfText, fetchPdfText } from '../../server/collection/pdfText.ts'
import { collectBatch } from '../../server/collection/pipeline.ts'
import { observationAt } from '../../server/data/store.ts'
import { openWriter } from '../../server/db.ts'

const [first, next] = claimsSample
const text = [
  'EMBARGOED UNTIL 8:30 A.M. (Eastern) Thursday, April 9, 2026',
  'UNEMPLOYMENT INSURANCE WEEKLY CLAIMS SEASONALLY ADJUSTED DATA',
  'In the week ending April 4, the advance figure for seasonally adjusted initial claims was 219,000,',
  "an increase of 16,000 from the previous week's revised level.",
  "The previous week's level was revised up by 1,000 from 202,000 to 203,000.",
  'The advance number for seasonally adjusted insured unemployment during the week ending March 28 was 1,794,000,',
  "a decrease of 38,000 from the previous week's revised level.",
  "The previous week's level was revised down by 9,000 from 1,841,000 to 1,832,000.",
].join('\n')

it('核对周报解禁时间、初请与续请统计周、修订方向和算术关系', () => {
  const parse = (raw: string) => parseClaims(first.period, raw, first.knownAt)
  expect(parse(text)).toEqual(first)
  expect(first.releasedAt).toBe('2026-04-09T12:30:00.000Z')
  expect(first.observations.map(o => o.period)).toEqual(['2026-04-04', '2026-03-28', '2026-03-28', '2026-03-21'])
  for (const bad of ['April 9', 'April 4', 'March 28', 'up by', '38,000', '1,832,000', 'seasonally adjusted']) {
    expect(() => parse(text.replace(bad, 'invalid'))).toThrow('check_manually')
  }
  const unchanged = text.replace("revised level.\nThe previous week's level was revised up by 1,000 from 202,000 to 203,000.",
    'unrevised level of 203,000.')
  expect(parse(unchanged).observations[1]).toMatchObject({ value: 203000, before: null })
})

it('两次发布可重放，按可知时点分别查询初请和续请修订，禁止错周覆盖', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'macro-claims-'))
  const db = openWriter(join(dir, 'test.sqlite'), 'replay')
  try {
    initializeCatalog(db)
    const run = (slot: string) => collectBatch(db, 'claims', '2026-04', slot, async () => claimsSample)
    expect(await run('first')).toMatchObject({ status: 'ok', inserted: 2 })
    expect(await run('repeat')).toMatchObject({ status: 'ok', unchanged: 2 })
    const at = (id: string, period: string, time: string) => observationAt(db, 'us.claims.' + id, period, time)?.observation
    expect(at('initial', first.period, first.knownAt)?.value).toBe(219000)
    expect(at('initial', first.period, next.knownAt)).toMatchObject({ value: 218000, before: 219000 })
    expect(at('continuing', first.period, first.knownAt)).toBeUndefined()
    expect(at('continuing', first.period, next.knownAt)?.value).toBe(1818000)
    expect(at('continuing', '2026-03-28', next.knownAt)).toMatchObject({ value: 1787000, before: 1794000 })
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('美东时钟切换、跨年和访问限制。错误页和超限输入均不交给 PDF 解析器', async () => {
  expect(claimsDates('2026-04', '2026-04-09T12:29:59.999Z')).toEqual([])
  expect(claimsDates('2026-04', first.releasedAt!)).toEqual(['2026-04-04'])
  expect(claimsDates('2025-12', '2025-12-31T13:29:59.000Z')).not.toContain('2025-12-27')
  expect(claimsDates('2025-12', '2025-12-31T13:30:00.000Z')).toContain('2025-12-27')
  for (const status of [403, 429]) {
    const request = vi.fn<typeof fetch>(async () => new Response('private', { status }))
    await expect(fetchClaims('2026-04', request)).rejects.toEqual(new Error('http_' + status))
    expect(request).toHaveBeenCalledOnce()
  }
  await expect(fetchPdfText(first.url, 1, async () => new Response('<html>error</html>'))).rejects.toThrow('check_manually')
  expect(() => pdfText(Buffer.from('%PDF-'), 9)).toThrow('check_manually')
  expect(() => pdfText(Buffer.alloc(8 * 1024 * 1024 + 1))).toThrow('check_manually')
})

it('现行全国表只取季调列，和周报初值分开返回，空单元格不补零', async () => {
  const html = '<h1>Report r539cy</h1><table><tr><th id="sa_initial_claims"></th><th id="sa_continued_claims"></th></tr>' +
    '<tr><th>04/04/2026</th><td headers="04/04/2026 nsa_initial_claims">201,757</td>' +
    '<td headers="04/04/2026 sa_initial_claims">218,000</td><td headers="04/04/2026 sa_continued_claims"></td></tr></table>'
  const result = await fetchCurrentClaims('2026-04', async () => new Response(html, { headers: { 'content-type': 'text/html' } }))
  expect(result).toMatchObject({ vintage: 'current', rows: [{ period: '2026-04-04', initial: 218000, continuing: null }] })
  expect(result).not.toHaveProperty('observations')
})
