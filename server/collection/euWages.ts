import type { Indicator, Release, Source } from '../data/types.ts'
import { csvRows, downloadCsv, localDate } from './csv.ts'

export const wageSource: Source = {
  id: 'ecb-inw', name: 'European Central Bank, INW',
  usage: '欧洲中央银行协商工资指标。项目摘录实际季度同比，保留一次性支付的范围和系列键。',
}
export const wageSeries: Indicator = {
  id: 'ea.wages', family: 'EA-WAGES', economy: '欧元区', dimension: '就业与消费', name: '协商工资增速',
  sourceId: wageSource.id, unit: '%', basis: 'EA21 固定构成，含与不含一次性支付分别记录',
  frequency: '季', change: '同比', adjustment: '未季调', annualized: false, validFrom: '2026-01-01', level: 'A',
}

const scopes = { INWR: '含一次性支付', INWX: '不含一次性支付' }
const zone = 'Europe/Berlin'
function sourceUrl(period: string) {
  return 'https://data-api.ecb.europa.eu/service/data/INW/Q.I10.N.INWR+INWX.000000.4F0.GY.IX?startPeriod='
    + period + '&endPeriod=' + period + '&format=csvdata'
}

function issue(period: string, seen: string, values: Map<string, number>): Release {
  return {
    family: wageSeries.family, period, sourceId: wageSource.id, vintage: 'current', zone,
    url: sourceUrl(period),
    locator: 'ECB INW，I10 固定构成，季度同比，INWR 含、INWX 不含一次性支付',
    knownAt: seen, firstSeenAt: seen, plannedAt: null, releasedAt: null, timeBasis: 'retrieval',
    observations: Object.entries(scopes).map(([code, scope]) => ({
      indicatorId: wageSeries.id, period, scope, value: values.get(code)!, previous: null, before: null,
    })),
  }
}

// The discontinued STS series and the forward-looking EWT tracker are not substitutes for INW.
export async function fetchEuWages(period: string, request: typeof fetch = fetch): Promise<Release[]> {
  if (!/^20\d\d-Q[1-4]$/.test(period) || period < '2026') throw new Error('invalid_target')
  const today = localDate(zone, new Date().toISOString())
  if (period >= today.slice(0, 4) + '-Q' + Math.ceil(+today.slice(5, 7) / 3)) throw new Error('not_due')
  const values = new Map<string, number>()
  const csv = await downloadCsv(sourceUrl(period), request)
  if (!csv.trim()) return []
  const [header, ...rows] = csvRows(csv)
  if (!header || new Set(header).size !== header.length || !header.includes('OBS_VALUE')) throw new Error('check_manually')
  for (const fields of rows) {
    const row = Object.fromEntries(header.map((k, i) => [k, fields[i]]))
    const code = row.BCS_CONCEPT
    if (!Object.hasOwn(scopes, code) || values.has(code) || row.KEY !== 'INW.Q.I10.N.' + code + '.000000.4F0.GY.IX' ||
      row.FREQ !== 'Q' || row.REF_AREA !== 'I10' || row.ADJUSTMENT !== 'N' || row.BCS_CLASS !== '000000' ||
      row.DATA_PROVIDER !== '4F0' || row.TRANSFORMATION !== 'GY' || row.UNIT_MEASURE !== 'IX' || row.UNIT_MULT !== '0'
      || row.TIME_PERIOD !== period || row.OBS_STATUS !== 'A' || row.CONF_STATUS !== 'F' ||
      !/^-?\d+(?:\.\d+)?$/.test(row.OBS_VALUE) || !Number.isFinite(Number(row.OBS_VALUE))) throw new Error('check_manually')
    values.set(code, Number(row.OBS_VALUE))
  }
  if (!values.size) return []
  if (values.size !== 2) throw new Error('check_manually')
  return [issue(period, new Date().toISOString(), values)]
}

export const euWageSample = [issue('2026-Q3', '2026-12-27T19:26:51.884Z', new Map([['INWR', 2.57], ['INWX', 2.51]]))]
