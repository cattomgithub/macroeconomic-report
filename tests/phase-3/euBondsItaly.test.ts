import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { calculate, combine } from '../../server/collection/derived.ts'
import { euBondsSample } from '../../server/collection/euBonds.ts'
import { fetchItalyBonds, italyBondsSample } from '../../server/collection/euBondsItaly.ts'
import { collectBatch } from '../../server/collection/pipeline.ts'
import { observationAt } from '../../server/data/store.ts'
import { openWriter } from '../../server/db.ts'

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime('2026-12-28T06:12:50.353Z') })
afterEach(() => { vi.useRealTimers() })

const key = 'MFN_BMK.D.020.922.0.EUR.210'
const metadata = Object.entries({
  FREQ: 'D', COMP_TIT: '020', TDATO: '922', VALUTA_DENOM: 'EUR', DURORI: '210', SCALA: '-2', UNMIS: 'NP',
  DESCRIPTION: 'GROSS YIELD OF BENCHMARK 10-YEAR BTP',
}).map(([field, code]) => [key, field, '', '', '', code].join(';')).join('\n')
const header = 'DATA_OSS;' + key + ';MFN_BMK.D.020.922.0.EUR.205\n'
function zip(body: string, structure = metadata, extra = {}) {
  const bytes = zipSync({
    'BMK0200_STRUCTURE.csv': strToU8(structure + '\nLegend;VC;Classification Variable'),
    'BMK0200_DATA.csv': strToU8(body),
    ...extra,
  })
  return new Response(new Uint8Array(bytes), { headers: { 'Content-Type': 'application/zip' } })
}
const read = (response: Response) => fetchItalyBonds('2026-04', async () => response)

it('只取 10 年基准 BTP 的指定交易月，排除其他期限、周末空行和其他月份', async () => {
  const request = vi.fn<typeof fetch>(async () => zip(header + [
    '2026/05/04;3.7;3.2', '2026/04/13;3.85782;3.3', '2026/04/11;;',
    '2026/04/10;3.80158;3.2', '2026/04/09;3.77645;3.1', '2026/03/31;3.5;3.4',
  ].join('\n')))
  expect(await fetchItalyBonds('2026-04', request)).toEqual(italyBondsSample)
  expect(request).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/\/EN\/CSV\/ALL\/CUBE\/BANKITALIA\/DIFF\/BMK0200$/),
    expect.objectContaining({ redirect: 'error' }))
  expect(await read(zip(header + '2026/04/09;;3.5'))).toEqual([])
  expect((await read(zip(header + '2026/04/09;0;3.5\n2026/04/10;-0.23;3.6')))
    .map(row => row.observations[0].value)).toEqual([0, -0.23])
})

it('交叉核对期限、日频、币种与毛收益率，拒绝缺项或变化的元数据和多余 ZIP 条目', async () => {
  const body = header + '2026/04/10;3.7;3.1'
  for (const test of [
    zip(body, metadata.replace('DURORI;;;;210', 'DURORI;;;;205')),
    zip(body, metadata.replace('FREQ;;;;D', 'FREQ;;;;M')),
    zip(body, metadata.replace('VALUTA_DENOM;;;;EUR', 'VALUTA_DENOM;;;;USD')),
    zip(body, metadata.replace('GROSS', 'NET')), zip(body, metadata + '\n' + metadata),
    zip(body, metadata, { '../extra.csv': strToU8('other') }),
    zip(body, metadata, { 'BMK0200_DOMAIN.csv': new Uint8Array(70_000) }),
    zip(body.replace(key, 'other')), zip(body.replace('EUR.205', 'EUR.210')),
    zip(body.replace('3.7', '3,7')), zip(body.replace('04/10', '04/11')),
    zip(body + '\n2026/04/10;;3.1'), zip(body.replace('04/10', '04/31')),
  ]) await expect(read(test)).rejects.toEqual(new Error('check_manually'))
})

it('仅取已结束月份，拦截错误归档、超限内容与限流，不记录正文', async () => {
  const request = vi.fn<typeof fetch>(async () => new Response('sensitive', { status: 403 }))
  await expect(fetchItalyBonds('2026-13', request)).rejects.toThrow('check_manually')
  await expect(fetchItalyBonds('2026-12', request)).rejects.toThrow('not_due')
  expect(request).not.toHaveBeenCalled()
  await expect(fetchItalyBonds('2026-04', request)).rejects.toEqual(new Error('http_403'))
  for (const response of [new Response('sensitive'), new Response('sensitive', { headers: { 'content-type': 'application/zip' } }),
    new Response(new Uint8Array(1_048_577), { headers: { 'content-type': 'application/zip' } })]) {
    await expect(read(response)).rejects.toEqual(new Error('check_manually'))
  }
})

it('法德利差要求同版，意德利差只在双方同日数据均可见后计算，缺列重发不沿用旧值', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'macro-bond-spreads-'))
  const db = openWriter(join(dir, 'replay.sqlite'), 'replay')
  onTestFinished(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  initializeCatalog(db)
  const day = '2026-04-10'
  const early = euBondsSample[1].knownAt, late = italyBondsSample[1].knownAt
  expect(await collectBatch(db, 'eu-bonds', '2026-04', 'eu', async () => euBondsSample)).toMatchObject({ status: 'ok' })
  expect(await collectBatch(db, 'it-bonds', '2026-04', 'it', async () => italyBondsSample)).toMatchObject({ status: 'ok' })
  expect(calculate(db, 'fr.de.10y', day, early)).toMatchObject({ value: 64.15, knownAt: early })
  expect(calculate(db, 'it.de.10y', day, early)).toEqual({ value: null, reason: 'missing_input' })
  expect(calculate(db, 'it.de.10y', day, late)).toMatchObject({
    value: 73.498, knownAt: late, unit: '基点',
    alignment: { mode: 'same_trading_day', simultaneous: false, sources: ['banca-italia', 'riksbank'], knownAt: [late, early] },
  })
  const de = observationAt(db, 'de.bond.10y', day, late)!
  const fr = observationAt(db, 'fr.bond.10y', day, late)!
  const it = observationAt(db, 'it.bond.10y', '2026-04-09', late)!
  const sameDay = observationAt(db, 'it.bond.10y', day, late)!
  expect(combine('it.de.10y', day, [{ ...sameDay, release: { ...sameDay.release, sourceId: 'other' } }, de]))
    .toMatchObject({ reason: 'basis_mismatch' })
  expect(combine('fr.de.10y', day, [{ ...fr, release: { ...fr.release, id: -1 } }, de])).toMatchObject({ reason: 'edition_mismatch' })
  expect(combine('it.de.10y', day, [it, de])).toMatchObject({ reason: 'period_mismatch' })
  const missing = '2026-12-28T07:00:00.000Z'
  vi.setSystemTime(missing)
  const partial = { ...euBondsSample[1], knownAt: missing, firstSeenAt: missing, observations: euBondsSample[1].observations.slice(1) }
  expect(await collectBatch(db, 'eu-bonds', '2026-04', 'de-missing', async () => [partial])).toMatchObject({ status: 'partial' })
  for (const metric of ['fr.de.10y', 'it.de.10y']) {
    expect(calculate(db, metric, day, missing)).toEqual({ value: null, reason: 'missing_input' })
    expect(calculate(db, metric, day, late).value).not.toBeNull()
  }
})
