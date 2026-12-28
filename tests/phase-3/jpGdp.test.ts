import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { fetchJpGdp, jpGdpBenchmark, jpGdpIndicators, jpGdpSample, parseJpGdpTables } from '../../server/collection/jpGdp.ts'
import { collectBatch } from '../../server/collection/pipeline.ts'
import { observationAt } from '../../server/data/store.ts'
import { openWriter } from '../../server/db.ts'

const period = '2026-Q3'
const tables = ['kiyo-jk', 'nritu-jk', 'gaku-mg']
const paths = (v: number) => '/jp/sna/data/data_list/sokuhou/files/2026/qe263' + (v === 2 ? '_2' : '') + '/tables/'
const menu = (v: number) => new URL(jpGdpSample[v - 1].url).pathname
const index = '<h1>Quarterly Estimates of GDP - Release Archive - 2026</h1><table>' + [2, 1].map(v =>
  '<tr><td>' + (v === 1 ? 'Nov  16' : 'Dec 8') + ', 2026</td><td><a href="' + menu(v) + '">' +
  'Quarterly Estimates of GDP for Jul.-Sep.2026 (The ' + (v === 1 ? 'First' : 'Second') +
  ' preliminary Estimates)</a>(Benchmark year=2020)</td></tr>').join('') + '</table>'

function csv(name: string, v = 1) {
  const table = Array.from({ length: 10 }, () => Array<string>(25).fill(''))
  table[2][1] = '国内総生産(支出側)'
  table[5][1] = 'GDP(Expenditure Approach)'
  table[7][0] = '2026/ 1- 3.'
  table[8][0] = '4- 6.'
  table[9][0] = '7- 9.'
  if (name === tables[0]) {
    table[1][0] = '"Real, Seasonally Adjusted Series (Contributions to Quarter-to-Quarter Percent Change in GDP)"'
    table[1][24] = '"(%,%pt)"'
    table[2][22] = '国内需要'
    table[5][22] = 'DomesticDemand'
    table[3][11] = '純輸出'
    table[6][11] = 'Net Exports'
    table[8][1] = '0.4'
    table[8][22] = '0.4'
    table[8][11] = '-0.0'
    table[9][1] = v === 1 ? '0.0' : '-0.2'
    table[9][22] = v === 1 ? '0.6' : '0.5'
    table[9][11] = v === 1 ? '-0.6' : '-0.7'
  } else if (name === tables[1]) {
    table[1][0] = '"Real, Seasonally Adjusted Series (Quarter-to-Quarter Percent Change, Annualized)"'
    table[1][24] = '(%)'
    table[8][1] = '1.7'
    table[9][1] = v === 1 ? '-0.1' : '-0.8'
  } else {
    table[1][0] = '"Nominal, Original Series"'
    table[1][24] = '(Billion Yen)'
    table[2][2] = '民間最終消費支出'
    table[2][6] = '民間企業設備'
    table[5][2] = 'PrivateConsumption'
    table[5][6] = 'Private Non-Resi.Investment'
    for (const r of [8, 9]) {
      table[r][1] = '"120,000.0 "'
      table[r][2] = v === 1 ? '"60,000.0"' : '"63,000.0"'
      table[r][6] = '"24,000.0"'
    }
  }
  return table.map(row => row.join(',')).join('\n')
}
const page = (v: number) => '<h1>Jul.-Sep.2026 (The ' + (v === 1 ? '1st' : '2nd') + ' preliminary)</h1>' +
  tables.map(name => '<a href="' + paths(v) + name + '263' + v + '.csv"></a>').join('')
const html = (body: string) => new Response(body, { headers: { 'content-type': 'text/html' } })
function reply(url: unknown) {
  const path = new URL(String(url)).pathname
  if (path.endsWith('toukei_2026.html')) return html(index)
  for (const v of [1, 2]) {
    if (path === menu(v)) return html(page(v))
    for (const name of tables) {
      if (path === paths(v) + name + '263' + v + '.csv') {
        return new Response(csv(name, v), { headers: { 'content-type': 'text/csv' } })
      }
    }
  }
  throw Error('unexpected path')
}

afterEach(() => { vi.useRealTimers() })

it('缺少确切发布时间时，迟到的一次速报不能覆盖二次速报', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jp-gdp-'))
  const db = openWriter(join(dir, 'revision.sqlite'), 'replay')
  onTestFinished(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  initializeCatalog(db)
  const [first, second] = jpGdpSample
  const later = '2026-12-28T07:00:00.000Z'
  const delayed = { ...first, knownAt: later, firstSeenAt: later, plannedAt: null }
  const revised = { ...second, plannedAt: null }
  const run = (slot: string) => collectBatch(db, 'jp-gdp', period, slot, async () => [revised, delayed])
  expect(await run('a')).toMatchObject({ status: 'ok', inserted: 2 })
  expect(await run('b')).toMatchObject({ status: 'ok', unchanged: 2 })
  const read = (at: string) => observationAt(db, 'jp.gdp.qoq', period, at)?.observation
  expect(read(first.knownAt)).toBeUndefined()
  expect(read(second.knownAt)).toMatchObject({ value: -0.2, before: 0, previous: 0.6 })
  expect(read(later)).toEqual(read(second.knownAt))
})

it('官方年表按版次取数，区分本季一次速报和二次速报中的上季值', async () => {
  const [first, second] = await fetchJpGdp(period, async url => reply(url))
  expect(first.vintage).toBe('first')
  expect(first.observations.map(o => o.value)).toEqual([0, -0.1, 0.6, -0.6, 50, 20])
  expect(second).toMatchObject({ vintage: 'second', url: jpGdpSample[1].url, releasedAt: null,
    plannedAt: '2026-12-07T23:50:00.000Z' })
  expect(second.observations.map(o => o.value)).toEqual([-0.2, -0.8, 0.5, -0.7, 52.5, 20])
  expect(second.observations.map(o => o.before)).toEqual(first.observations.map(o => o.value))
  expect(second.observations[0].previous).toBe(0.4)
  expect(second.observations.slice(2).map(o => o.indicatorId)).toEqual(jpGdpIndicators.map(i => i.id))
})

it('折年率须由原表提供，只在取整范围核对，与内外需贡献合计交叉检查', () => {
  const [c, a, n] = tables.map(name => csv(name))
  const parse = (x = c, y = a, z = n) => parseJpGdpTables(period, x, y, z)
  expect(parse().current.annualized).toBe(-0.1)
  expect(parse().previous.external).toBe(0)
  for (const bad of ['0.3', '***', '']) expect(() => parse(c, a.replace('-0.1', bad))).toThrow('check_manually')
  for (const bad of ['-0.8', '***', '']) expect(() => parse(c.replace('-0.6', bad))).toThrow('check_manually')
  for (const bad of ['0.0', '1,20,000.0', '***']) expect(() => parse(c, a, n.replace('120,000.0', bad))).toThrow('check_manually')
})

it('拒绝跨期、少行、旧版错列和季调名义值混用', () => {
  const [c, a, n] = tables.map(name => csv(name))
  for (const bad of ['4- 6.', '2026/', '国内需要', 'Net Exports', 'Quarter-to-Quarter', '%,%pt']) {
    expect(() => parseJpGdpTables(period, c.replace(bad, 'X'), a, n)).toThrow('check_manually')
  }
  for (const bad of ['Billion Yen', 'Original Series', '民間企業設備', 'PrivateConsumption']) {
    expect(() => parseJpGdpTables(period, c, a, n.replace(bad, 'X'))).toThrow('check_manually')
  }
  expect(() => parseJpGdpTables('2026-Q2', c, a, n)).toThrow('check_manually')
})

it('按已核日程约束未来窗口，未见第二版时仅返回第一版', async () => {
  vi.useFakeTimers().setSystemTime('2026-11-15T23:49:59.999Z')
  const read = vi.fn(async (url: unknown) => reply(url))
  await expect(fetchJpGdp(period, read)).rejects.toThrow('not_due')
  await expect(fetchJpGdp('2026-03', read)).rejects.toThrow('check_manually')
  expect(read).not.toHaveBeenCalled()
  vi.setSystemTime('2026-12-07T23:49:59.999Z')
  const rows = await fetchJpGdp(period, read)
  expect(rows.map(r => r.vintage)).toEqual(['first'])
  expect(read).toHaveBeenCalledTimes(5)
})

it('不跟随错误目录、跨版 CSV 链接或重复来源，遇到 403、429 后立刻退出', async () => {
  for (const bad of [index.replace(menu(1), 'https://example.org'), index.replace('year=2020', 'year=2015'),
    index.replace('Nov  16', 'Dec 31'), index.replace('First', 'Second')]) {
    await expect(fetchJpGdp(period, async url =>
      String(url).endsWith('toukei_2026.html') ? html(bad) : reply(url))).rejects.toThrow('check_manually')
  }
  await expect(fetchJpGdp(period, async url => String(url).endsWith(menu(1))
    ? html(page(1).replace('gaku-mg2631', 'gaku-mg2632')) : reply(url))).rejects.toThrow('check_manually')
  for (const status of [403, 429]) {
    const read = vi.fn(async (url: unknown) => String(url).endsWith('.csv') ? new Response('', { status }) : reply(url))
    await expect(fetchJpGdp(period, read)).rejects.toThrow('http_' + status)
    expect(read).toHaveBeenCalledTimes(3)
  }
})

it('2025 年三季度同季两版跨基准，禁止当作同口径修订计算', async () => {
  const rename = (text: string) => text.replaceAll('2026', '2025').replaceAll('263', '253')
  const note = '*The Benchmark Year Revision of 2020 is introduced from this release.'
  const archive = rename(index).replace('First preliminary Estimates)</a>(Benchmark year=2020)',
    'First preliminary Estimates)</a>(Benchmark year=2015)').replace('year=2020)', 'year=2020)<br>' + note)
  const read = (directory: string, oldUnit = '(%)'): typeof fetch => async input => {
    const path = new URL(String(input)).pathname
    if (path.endsWith('toukei_2025.html')) return html(directory)
    const version = path.includes('_2/') ? 2 : 1
    if (path === rename(menu(version))) return html(rename(page(version)))
    const name = tables.find(t => path.endsWith(t + '253' + version + '.csv'))!
    const body = csv(name, version).replace('2026/', '2025/').replace('(%,%pt)', version === 1 ? oldUnit : '(%pt)')
    return new Response('実質季節調整系列(寄与度)' + body, { headers: { 'content-type': 'text/csv' } })
  }
  const [first, second] = await fetchJpGdp('2025-Q3', read(archive))
  expect(jpGdpBenchmark(first.period, 'first.v12345')).toBe(2015)
  expect(first.locator).toContain('2015 年基准')
  expect(second.locator).toContain('2020 年基准')
  expect(second.observations.every(o => o.before === null)).toBe(true)
  expect(second.observations[0].previous).toBe(0.4)
  expect(second.plannedAt).toBeNull()
  await expect(fetchJpGdp('2025-Q3', read(archive.replace(note, '')))).rejects.toThrow('check_manually')
  await expect(fetchJpGdp('2025-Q3', read(archive, '(%pt)'))).rejects.toThrow('check_manually')
})

it('2024 一季度二次速报修订版按独立原稿与原表读取，晚采二次速报不会覆盖修订', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'jp-gdp-revised-'))
  const db = openWriter(join(dir, 'revision.sqlite'), 'replay')
  onTestFinished(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  initializeCatalog(db)
  const path = '/en/sna/data/sokuhou/files/2024/qe241'
  const archive = '<h1>Quarterly Estimates of GDP - Release Archive - 2024</h1><table>' +
    ['May 16', 'June 10', 'July 1'].map((day, i) => '<tr><td>' + day + ', 2024</td><td><a href="' +
      path + (i ? '_2/' : '/') + 'gdemenuea' + (i === 2 ? 'r' : '') + '.html">' +
      'Quarterly Estimates of GDP forJan.-Mar.2024(The ' + (i ? 'Second' : 'First') +
      ' preliminary Estimates' + (i === 2 ? ' (Revised)' : '') + ')</a>(Benchmark year=2015)</td></tr>').join('') + '</table>'
  const read = (directory: string): typeof fetch => async input => {
    const url = String(input)
    if (url.endsWith('toukei_2024.html')) return html(directory)
    const v = url.includes('_2/') ? 2 : 1
    const correction = url.endsWith('r.html') || url.endsWith('r.csv')
    if (url.endsWith('.html')) return html(page(v).replace('Jul.-Sep.', 'Jan.-Mar.').replaceAll('2026', '2024')
      .replaceAll('263', '241').replace('preliminary)', correction ? 'preliminary (Revised))' : 'preliminary)')
      .replaceAll('.csv', correction ? 'r.csv' : '.csv'))
    const name = tables.find(t => url.includes(t))!
    const lines = csv(name, correction ? 1 : v).replace('(%,%pt)', '(%)').replace('2026/', '2023/').split('\n')
    lines[0] = '実質季節調整系列(寄与度)' + lines[0]
    lines.push(lines[8].replace('4- 6.', '10-12.'), lines[9].replace('7- 9.', '2024/ 1- 3.'))
    return new Response(lines.join('\n'), { headers: { 'content-type': 'text/csv' } })
  }
  const target = '2024-Q1'
  const rows = await fetchJpGdp(target, read(archive))
  expect(rows.map(r => r.vintage)).toEqual(['first', 'second', 'second.revised'])
  expect(rows[2].url).toContain('gdemenuear.html')
  expect(rows[2].locator).toContain('kiyo-jk2412r.csv')
  expect(rows[2].observations[0]).toMatchObject({ value: 0, before: -0.2 })
  const later = new Date(Date.parse(rows[2].knownAt) + 1000).toISOString()
  const delayed = { ...rows[1], firstSeenAt: later, knownAt: later }
  const run = await collectBatch(db, 'jp-gdp', target, 'backfill', async () => [rows[2], delayed])
  expect(run.status).toBe('ok')
  expect(observationAt(db, 'jp.gdp.qoq', target, later)?.release.vintage).toBe('second.revised')
  await expect(fetchJpGdp(target, read(archive.replace('July 1', 'June 9')))).rejects.toThrow('check_manually')
  await expect(fetchJpGdp(target, read(archive.replace('June 10', 'Junu 10')))).rejects.toThrow('check_manually')
})
