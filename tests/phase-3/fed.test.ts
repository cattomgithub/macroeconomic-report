import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { fedDates, fedSample, fetchFed, parseFed } from '../../server/collection/fed.ts'
import { collectBatch } from '../../server/collection/pipeline.ts'
import { openWriter } from '../../server/db.ts'

const day = '2026-04-08'
const now = '2026-05-01T12:00:00.000Z'
const header = '<title>Federal Reserve Balance Sheet: Factors Affecting Reserve Balances - H.4.1 - April 09, 2026</title>'

// Minimal template fixture. Deliberate distractors include a weekly average and changes.
function table(id: string, label: string, value: string) {
  return `<p>5. Consolidated Statement of Condition of All Federal Reserve Banks${id === 't8' ? ' (continued)' : ''}</p>
    <p><span>Millions</span> of dollars</p>
    <table><thead><tr>
      <td>Assets, liabilities, and capital</td><td>Eliminations from consolidation</td>
      <td id="${id}h1c3">Wednesday<br>Apr 8, 2026</td><td colspan="2">Change since</td>
    </tr></thead><tbody><tr>
      <td>${label}</td><td>(0)</td><td header="${id}r1c1 ${id}h1c3 "><span>&#xa0;</span><span>${value}</span></td>
      <td>+10</td><td>-20</td>
    </tr></tbody></table>`
}
const assets = table('t7', 'Total assets', '6,693,871')
const tga = table('t8', 'U.S. Treasury, General Account', '697,079')
const html = header + '<table><tr><td>U.S. Treasury, General Account</td><td>748,376</td></tr></table>' + assets + tga
const page = () => new Response(html, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } })

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(now) })
afterEach(() => { vi.useRealTimers() })

it('按表 5 及其续表的周三列取数，百万美元转换为亿美元，日均和变化列均隔离', () => {
  const rows = parseFed(day, html, now)
  expect(rows).toEqual(fedSample.map(row => ({ ...row, firstSeenAt: now, knownAt: now })))
  expect(rows).toMatchObject([
    { family: 'US-FED', period: day, releasedAt: null, observations: [{ indicatorId: 'us.fed.assets', value: 66938.71 }] },
    { family: 'US-TGA', period: day, releasedAt: null, observations: [{ indicatorId: 'us.tga', value: 6970.79 }] },
  ])
})

it('错期、错单位、错列、重复表或缺少其中一个时点值均拒绝，零仍有效', () => {
  for (const invalid of [
    html.replace('April 09', 'April 16'), html.replace('Apr 8', 'Apr 1'), html.replace('Millions', 'Billions'),
    html.replace('Wednesday', 'Averages of daily figures'), html.replace('t8r1c1 t8h1c3', 't8r1c1 t8h1c4'),
    html.replace('6,693,871', '6,69,3871'), html.replace('697,079', ''), html + assets,
    header + assets + '<!--' + tga + '-->', header + assets + '<script>' + tga + '</script>',
  ]) expect(() => parseFed(day, invalid, now)).toThrow('check_manually')
  expect(parseFed(day, html.replace('697,079', '0'), now)[1].observations[0].value).toBe(0)
})

it('按纽约日期枚举统计月周三，遇跨月仅请求次日归档，未到周四不请求', async () => {
  expect(fedDates('2026-04')).toEqual(['2026-04-01', day, '2026-04-15', '2026-04-22', '2026-04-29'])
  const request = vi.fn<typeof fetch>(async () => new Response('', { status: 404 }))
  vi.setSystemTime('2026-04-02T03:59:59.999Z')
  await expect(fetchFed('2026-04', request)).rejects.toThrow('not_due')
  await expect(fetchFed('2026-13', request)).rejects.toThrow('check_manually')
  expect(request).not.toHaveBeenCalled()
  vi.setSystemTime('2026-10-01T04:00:00.000Z')
  await fetchFed('2026-09', request)
  expect(request).toHaveBeenLastCalledWith('https://www.federalreserve.gov/releases/h41/20261001/',
    expect.objectContaining({ redirect: 'error' }))
})

it('404 留空并继续下个周四，不猜测假日改期，403 或 429 立即停止', async () => {
  const request = vi.fn<typeof fetch>(async url =>
    String(url).endsWith('/20260409/') ? page() : new Response('', { status: 404 }))
  const rows = await fetchFed('2026-04', request)
  expect(request.mock.calls.map(([url]) => String(url))).toEqual(
    ['02', '09', '16', '23', '30'].map(d => 'https://www.federalreserve.gov/releases/h41/202604' + d + '/'))
  expect(rows.map(r => r.period)).toEqual([day, day])
  for (const status of [403, 429]) {
    const denied = vi.fn<typeof fetch>(async () => new Response('private', { status }))
    await expect(fetchFed('2026-04', denied)).rejects.toEqual(new Error('http_' + status))
    expect(denied).toHaveBeenCalledOnce()
  }
})

it('隔离正式模式下，部分月份可读时逐周记录缺失的周三', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'macro-fed-'))
  const db = openWriter(join(dir, 'test.sqlite'))
  try {
    initializeCatalog(db)
    const read = () => fetchFed('2026-04', async url =>
      String(url).endsWith('/20260409/') ? page() : new Response('', { status: 404 }))
    const result = await collectBatch(db, 'fed', '2026-04', 'test', read)
    expect(result).toMatchObject({ status: 'partial', inserted: 2 })
    expect(result.issues).toEqual(['01', '15', '22', '29'].map(d => ({
      period: '2026-04-' + d, code: 'missing_week',
    })))
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
