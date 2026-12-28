import { unzipSync } from 'fflate'
import { parse } from 'csv-parse/sync'
import type { Indicator, Release, Source } from '../data/types.ts'
import { checkTradingDate, localDate, validateMonth } from './csv.ts'

export const italyBondSource: Source = {
  id: 'banca-italia', name: "Banca d'Italia, BDS",
  usage: "Banca d’Italia，BMK0200。按月公布 MTS 基准券毛到期收益率日数据，摘录和利差计算由本项目完成。",
}
export const italyBondIndicators: Indicator[] = [{
  id: 'it.bond.10y', family: 'IT-BONDS', economy: '意大利', dimension: '财政信用', name: '意大利国债收益率',
  frequency: '日', unit: '%', change: '年收益率', adjustment: '不适用', level: 'B', annualized: false,
  basis: 'BDS BMK0200，MTS 原始期限 10 年的基准 BTP 毛到期收益率，按来源交易日',
  sourceId: italyBondSource.id, validFrom: null,
}]
const url = 'https://a2a.bancaditalia.it/infostat/dataservices/export/EN/CSV/ALL/CUBE/BANKITALIA/DIFF/BMK0200'
const series = 'MFN_BMK.D.020.922.0.EUR.210'
const zone = 'Europe/Rome'
const maxBytes = 1024 * 1024

function daily(period: string, value: number, capturedAt: string): Release {
  return {
    family: 'IT-BONDS', period, vintage: 'daily', sourceId: italyBondSource.id, url, zone,
    locator: 'BMK0200，' + series + '，DATA_OSS ' + period.replaceAll('-', '/') + '，单位 %',
    timeBasis: 'retrieval', firstSeenAt: capturedAt, knownAt: capturedAt, releasedAt: null, plannedAt: null,
    observations: [{ indicatorId: 'it.bond.10y', period, value, previous: null, before: null }],
  }
}

// The official A2A archive holds one time-series table and three metadata files.
// Check the series definition before reading its column. BMK0100 contains monthly averages.
function table(archive: Uint8Array) {
  const files = new Set<string>()
  const data = unzipSync(archive, { filter({ name, originalSize }) {
    if (!/^BMK0200_(?:DATA|STRUCTURE|DOMAIN|LEGEND)\.csv$/.test(name) || files.has(name)
      || originalSize > (name === 'BMK0200_DATA.csv' ? 2 * maxBytes : 65_536)) throw Error()
    files.add(name)
    return name === 'BMK0200_DATA.csv' || name === 'BMK0200_STRUCTURE.csv'
  } })
  const csv = (name: string, metadata = false): string[][] => parse(data[name], {
    delimiter: ';', skip_empty_lines: true, bom: true, max_record_size: 2048,
    // The legend at the bottom of STRUCTURE.csv uses shorter rows.
    relax_column_count_less: metadata,
  })
  const metadata = csv('BMK0200_STRUCTURE.csv', true)
  const expected = {
    FREQ: 'D', COMP_TIT: '020', TDATO: '922', VALUTA_DENOM: 'EUR', DURORI: '210', SCALA: '-2', UNMIS: 'NP',
    DESCRIPTION: 'GROSS YIELD OF BENCHMARK 10-YEAR BTP',
  }
  for (const [key, value] of Object.entries(expected)) {
    const matches = metadata.filter(row => row[0] === series && row[1] === key)
    if (matches.length !== 1 || matches[0][5] !== value) throw Error()
  }
  return csv('BMK0200_DATA.csv')
}

function parseItaly(month: string, archive: Uint8Array, capturedAt: string) {
  try {
    const [header, ...rows] = table(archive)
    const index = header.indexOf(series)
    if (header[0] !== 'DATA_OSS' || index < 1 || new Set(header).size !== header.length) throw Error()
    const today = localDate(zone, capturedAt)
    const seen = new Set<string>()
    const releases: Release[] = []
    for (const row of rows) {
      if (!/^\d{4}\/\d{2}\/\d{2}$/.test(row[0])) throw Error()
      const period = row[0].replaceAll('/', '-')
      if (period.slice(0, 7) !== month) continue
      if (seen.has(period)) throw Error()
      seen.add(period)
      const cell = row[index]
      if (cell === '') continue // Weekends, public holidays, unavailable observations.
      checkTradingDate(period, month, today)
      if (!/^-?\d+(?:\.\d+)?$/.test(cell) || !Number.isFinite(+cell)) throw Error()
      releases.push(daily(period, +cell, capturedAt))
    }
    return releases.sort((a, b) => a.period.localeCompare(b.period))
  } catch { throw new Error('check_manually') }
}

export async function fetchItalyBonds(month: string, request: typeof fetch = fetch): Promise<Release[]> {
  validateMonth(month)
  if (month >= localDate(zone, new Date().toISOString()).slice(0, 7)) throw new Error('not_due')
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(30_000) })
    .catch(() => { throw new Error('read_failed') })
  if (response.status !== 200) throw new Error('http_' + response.status)
  if (!/^application\/zip(?:;|$)/i.test(response.headers.get('content-type') ?? '') || !response.body
    || Number(response.headers.get('content-length')) > maxBytes) throw new Error('check_manually')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for await (const chunk of response.body) {
      size += chunk.byteLength
      if (size > maxBytes) break
      chunks.push(chunk)
    }
  } catch { throw new Error('read_failed') }
  if (size > maxBytes) throw new Error('check_manually')
  return parseItaly(month, Buffer.concat(chunks), new Date().toISOString())
}

// Banca d’Italia, BDS BMK0200. Selected observations, retrieval time in UTC.
const seen = '2026-12-28T06:12:50.353Z'
export const italyBondsSample = [
  daily('2026-04-09', 3.77645, seen), daily('2026-04-10', 3.80158, seen), daily('2026-04-13', 3.85782, seen),
]
