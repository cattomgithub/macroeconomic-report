import type { Release } from '../data/types.ts'
import { checkTradingDate, csvRows, downloadCsv, localDate, validateMonth } from './csv.ts'

const zone = 'Europe/Berlin'
const fx = { USD: 'fx.eurusd', JPY: 'fx.eurjpy' }
const columns = ['KEY', 'FREQ', 'CURRENCY', 'CURRENCY_DENOM', 'EXR_TYPE', 'EXR_SUFFIX',
  'TIME_PERIOD', 'OBS_VALUE', 'OBS_STATUS', 'OBS_CONF', 'UNIT', 'UNIT_MULT']

function csvUrl(month: string) {
  validateMonth(month)
  const end = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).toISOString().slice(0, 10)
  return 'https://data-api.ecb.europa.eu/service/data/EXR/D.USD+JPY.EUR.SP00.A'
    + '?startPeriod=' + month + '-01&endPeriod=' + end + '&format=csvdata'
}

export function parseEcb(month: string, csv: string, capturedAt: string): Release[] {
  const url = csvUrl(month)
  const today = localDate(zone, capturedAt)
  const [header, ...rows] = csvRows(csv)
  if (!header || new Set(header).size !== header.length || columns.some(c => !header.includes(c))) {
    throw new Error('check_manually')
  }
  const days = new Map<string, Map<string, number | null>>()
  for (const cells of rows) {
    const row = Object.fromEntries(header.map((name, i) => [name, cells[i]]))
    const { CURRENCY: currency, TIME_PERIOD: period, OBS_VALUE: value, OBS_STATUS: status } = row
    checkTradingDate(period, month, today)
    if (!Object.hasOwn(fx, currency) || row.KEY !== 'EXR.D.' + currency + '.EUR.SP00.A'
      || row.CURRENCY_DENOM !== 'EUR' || row.FREQ !== 'D' || row.EXR_TYPE !== 'SP00' || row.EXR_SUFFIX !== 'A'
      || row.UNIT !== currency || row.UNIT_MULT !== '0' || row.OBS_CONF !== 'F') throw new Error('check_manually')
    const day = days.get(period) ?? new Map<string, number | null>()
    if (day.has(currency)) throw new Error('check_manually')
    if (status === 'A' && /^\d+(\.\d+)?$/.test(value) && Number.isFinite(+value) && +value > 0) {
      day.set(currency, +value)
    } else if (['M', 'L'].includes(status) && (value === '' || value === '-')) {
      day.set(currency, null)
    } else {
      throw new Error('check_manually')
    }
    days.set(period, day)
  }

  // The feed groups by currency. Pair only the same reference day and retain partial rows.
  const releases: Release[] = []
  for (const period of [...days.keys()].sort()) {
    const day = days.get(period)!
    const observations = Object.entries(fx).flatMap(([currency, indicatorId]) => {
      const value = day.get(currency)
      return value == null ? [] : [{ indicatorId, period, value, previous: null, before: null }]
    })
    if (!observations.length) continue
    releases.push({
      family: 'ECB-FX', sourceId: 'ecb', period, observations, vintage: 'daily', url, zone,
      locator: 'ECB EXR，' + period + '，D.USD+JPY.EUR.SP00.A，OBS_VALUE',
      plannedAt: null, releasedAt: null, timeBasis: 'retrieval', firstSeenAt: capturedAt, knownAt: capturedAt,
    })
  }
  return releases
}

export async function fetchEcb(month: string, request: typeof fetch = fetch): Promise<Release[]> {
  const url = csvUrl(month)
  if (month > localDate(zone, new Date().toISOString()).slice(0, 7)) throw new Error('not_due')
  const csv = await downloadCsv(url, request)
  return parseEcb(month, csv, new Date().toISOString())
}

// European Central Bank, EXR. Selected fields from one monthly retrieval, with original values.
export const ecbSample = parseEcb('2026-04', `KEY,FREQ,CURRENCY,CURRENCY_DENOM,EXR_TYPE,EXR_SUFFIX,TIME_PERIOD,OBS_VALUE,OBS_STATUS,OBS_CONF,UNIT,UNIT_MULT
EXR.D.JPY.EUR.SP00.A,D,JPY,EUR,SP00,A,2026-04-09,185.7,A,F,JPY,0
EXR.D.JPY.EUR.SP00.A,D,JPY,EUR,SP00,A,2026-04-10,186.43,A,F,JPY,0
EXR.D.JPY.EUR.SP00.A,D,JPY,EUR,SP00,A,2026-04-13,186.75,A,F,JPY,0
EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-04-09,1.1685,A,F,USD,0
EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-04-10,1.1711,A,F,USD,0
EXR.D.USD.EUR.SP00.A,D,USD,EUR,SP00,A,2026-04-13,1.1684,A,F,USD,0`, '2026-12-27T18:33:30.094Z')
