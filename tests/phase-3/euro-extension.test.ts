import { expect, it, afterEach, vi } from 'vitest'
import { fetchEurostat, type EuroFeed } from '../../server/collection/eurostat.ts'
import { fetchEuWages, euWageSample } from '../../server/collection/euWages.ts'

const period = '2026-10'
function cube(code: string, fields: Record<string, string | string[]>, value: (number | null)[]) {
  const keys = { freq: 'M', geo: 'EA21', ...fields, time: period }
  const dimensions = Object.entries(keys).map(([key, field]) => {
    const values = Array.isArray(field) ? field : [field]
    const index = Object.fromEntries(values.map((v, i) => [v, i]))
    return { key, category: { index }, size: values.length }
  })
  return {
    version: '2.0', class: 'dataset', source: 'ESTAT', extension: { agencyId: 'ESTAT', id: code },
    updated: '2026-12-10T11:00:00+0100', id: dimensions.map(d => d.key), size: dimensions.map(d => d.size),
    dimension: Object.fromEntries(dimensions.map(d => [d.key, { category: d.category }])), value,
  }
}
const read = (feed: EuroFeed, data: object) => fetchEurostat(period, async () => Response.json(data), feed)
afterEach(() => vi.useRealTimers())
it('区外贸易按流向代码匹配，拒绝区内、未季调及差额不一致', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime('2026-12-28T00:00:00Z')
  const trade = { partner: 'EXT_EA21', unit: 'MIO-EUR-SA', indic: 'ET-T', stk_flow: ['BAL_RT','IMP','EXP'] }
  const response = (fields = {}, values = [-20, 120, 100]) =>
    read('eu-trade', cube('EI_ETEA_M', { ...trade, ...fields }, values))
  expect((await response())[0].observations.map(r => [r.indicatorId, r.value])).toEqual([
    ['ea.trade.exports', 100], ['ea.trade.imports', 120], ['ea.trade.balance', -20],
  ])
  for (const wrong of [{ partner: 'INT_EA21' }, { unit: 'MIO-EUR-NSA' }, { indic: 'ET-CAP' }]) {
    await expect(response(wrong)).rejects.toThrow('check_manually')
  }
  await expect(response({}, [20, 120, 100])).rejects.toThrow('check_manually')
})
it('核心通胀、能源和服务必须对应各自分类，禁止用总体替代核心或零售金额替代数量', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime('2026-12-28T00:00:00Z')
  const p = (axis: string[]) => read('eu-prices', cube('PRC_HICP_MINR', { geo: 'EA', coicop18: axis, unit: 'RCH_A' }, [3, 2, 0]))
  expect((await p(['SERV','TOT_X_NRG_FOOD','NRG']))[0].observations.map(o => o.value)).toEqual([2, 0, 3])
  await expect(p(['SERV','TOTAL','NRG'])).rejects.toThrow('check_manually')
  const retail = { indic_bt: 'TOVT', unit: 'PCH_PRE', nace_r2: 'G47', s_adj: 'SCA' }
  await expect(read('eu-retail', cube('STS_TRTU_M', retail, [2]))).rejects.toThrow('check_manually')
  for (const [key, label, opts, n] of [
    ['eu-unemployment', 'UNE_RT_M', { unit: 'PC_ACT', sex: 'T', age: 'TOTAL', s_adj: 'SA' }, 6.6],
    ['eu-confidence', 'EI_BSCO_M', { indic: 'BS-CSMCI', unit: 'BAL', s_adj: 'SA' }, -17.9],
    ['de-output', 'STS_INPR_M', { indic_bt: 'PRD', unit: 'PCH_PRE', geo: 'DE', nace_r2: 'C', s_adj: 'SCA' }, -3],
    ['eu-retail', 'STS_TRTU_M', { ...retail, indic_bt: 'VOL_SLS' }, 0.4],
  ] as const) {
    expect((await read(key, cube(label, opts, [n])))[0].observations[0].value).toBe(n)
    await expect(read(key, cube(label, { ...opts, geo: 'EU27_2020' }, [n]))).rejects.toThrow('check_manually')
  }
})
it('协商工资核对 ECB INW 季度实绩和两种口径，不能用月度跟踪或旧区域替换', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(euWageSample[0].knownAt)
  const csv = [
    'KEY,FREQ,REF_AREA,ADJUSTMENT,BCS_CONCEPT,BCS_CLASS,DATA_PROVIDER,TRANSFORMATION,UNIT_MEASURE,TIME_PERIOD,OBS_VALUE,OBS_STATUS,CONF_STATUS,UNIT_MULT',
    'INW.Q.I10.N.INWX.000000.4F0.GY.IX,Q,I10,N,INWX,000000,4F0,GY,IX,2026-Q3,2.51,A,F,0',
    'INW.Q.I10.N.INWR.000000.4F0.GY.IX,Q,I10,N,INWR,000000,4F0,GY,IX,2026-Q3,2.57,A,F,0',
  ].join('\n')
  const wages = (body: string) => fetchEuWages('2026-Q3', async () =>
    new Response(body, { headers: { 'content-type': 'text/csv' } }))
  expect(await wages(csv)).toEqual(euWageSample)
  expect(await wages('')).toEqual([])
  for (const wrong of [csv.replace('I10','I9'), csv.replace('INW.Q','EWT.M'), csv.replace('2026-Q3','2026-Q2'),
    csv.replaceAll('INWX', 'INWR'), csv.replace('2.57',''), csv.slice(0,csv.lastIndexOf('\n'))]) {
    await expect(wages(wrong)).rejects.toThrow('check_manually')
  }
})
