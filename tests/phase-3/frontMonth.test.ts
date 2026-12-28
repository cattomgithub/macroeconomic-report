import { expect, it } from 'vitest'
import { frontMonths } from '../../server/collection/commercial/frontMonth.ts'

const checked = '2026-12-28T08:39:47.000Z'
const sample = () => frontMonths('2026-12-17', '2026-12-23', checked)

it('按交易所近月排期定位五个样本日，WTI 到期当日仍核对原合约', () => {
  const report = sample()
  expect(report).toMatchObject({ status: 'covered', checkedAt: checked, calendarOnly: true })
  expect(report.products).toHaveLength(4)
  expect(report.products.find(p => p.target === 'oil.wti')).toMatchObject({
    exchange: 'NYMEX', product: 'CL',
    contracts: [
      { contract: 'CLF27', deliveryMonth: '2027-01', lastTradeDay: '2026-12-21',
        dates: ['2026-12-17', '2026-12-18', '2026-12-21'] },
      { contract: 'CLG27', deliveryMonth: '2027-02', previousLastTradeDay: '2026-12-21',
        dates: ['2026-12-22', '2026-12-23'] },
    ],
  })
  for (const p of report.products) {
    expect(p.contracts.flatMap(c => c.dates)).toEqual(['2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23'])
    expect(p.excludedDates).toEqual(['2026-12-19', '2026-12-20'].map(day => ({ day, reason: 'weekend' })))
  }
  expect(JSON.stringify(report)).not.toMatch(/candidate|Wind|price|value|observed|checked_only/i)
})

it('ICE 的最终结算日不能延长原合约，铜优先核对交割月而非主力月', () => {
  const products = frontMonths('2026-12-29', '2026-12-31', checked).products
  for (const [product, oldMonth, newMonth] of [['B', '2027-02', '2027-03'], ['TFM', '2027-01', '2027-02']]) {
    expect(products.find(p => p.product === product)?.contracts).toMatchObject([
      { deliveryMonth: oldMonth, lastTradeDay: '2026-12-30', finalSettlementDay: '2026-12-31',
        dates: [], plannedDates: ['2026-12-29', '2026-12-30'] },
      { deliveryMonth: newMonth, previousLastTradeDay: '2026-12-30', dates: [], plannedDates: ['2026-12-31'] },
    ])
  }
  expect(products.find(p => p.product === 'HG')?.contracts).toMatchObject([
    { contract: 'HGZ26', plannedDates: ['2026-12-29'] },
    { contract: 'HGF27', plannedDates: ['2026-12-30', '2026-12-31'] },
  ])
})

it('截点早于本轮核验时隐藏日历，按交易所当地日期分开当日排期', () => {
  expect(frontMonths('2026-12-17', '2026-12-23', '2026-12-28T08:39:46.999Z')).toEqual({
    status: 'not_known', checkedAt: null, products: [],
  })
  const day = '2026-12-28'
  const { products } = frontMonths(day, day, '2026-12-28T23:30:00.000Z')
  expect(products.find(p => p.product === 'TFM')).toMatchObject({
    asOfDate: '2026-12-29', contracts: [{ dates: [day], plannedDates: [] }],
  })
  for (const p of products.filter(p => p.product !== 'TFM')) {
    expect(p).toMatchObject({ asOfDate: day, contracts: [{ dates: [], plannedDates: [day] }] })
  }
})

it('节日无结算的日期单独返回，美国结算假日不外推到 ICE', () => {
  for (const day of ['2026-12-25', '2027-01-01']) {
    for (const p of frontMonths(day, day, checked).products) {
      expect(p).toMatchObject({ contracts: [], excludedDates: [{ day, reason: 'no_settlement' }] })
    }
  }
  for (const day of ['2027-01-18', '2027-02-15']) {
    for (const p of frontMonths(day, day, checked).products) {
      if (['CL', 'HG'].includes(p.product)) expect(p.contracts).toEqual([])
      else expect(p.contracts).toMatchObject([{ plannedDates: [day] }])
    }
  }
})

it('明确标出部分覆盖或无覆盖范围，不沿用最后一份合约', () => {
  expect(frontMonths('2026-11-20', '2026-11-30', checked)).toMatchObject({ status: 'outside_calendar', products: [] })
  expect(frontMonths('2027-03-01', '2027-03-01', checked)).toMatchObject({ status: 'outside_calendar', products: [] })
  const first = frontMonths('2026-11-30', '2026-12-01', checked)
  expect(first.status).toBe('partial')
  for (const p of first.products) expect(p.contracts).toMatchObject([{ dates: ['2026-12-01'] }])
  const last = frontMonths('2027-02-26', '2027-03-01', checked)
  expect(last.status).toBe('partial')
  for (const p of last.products) expect(p.contracts).toMatchObject([{ plannedDates: ['2027-02-26'] }])
})

it('已核范围各自然日只归属一份近月合约或一项排除原因，跨月顺序连续', () => {
  for (const [month, end] of [['2026-12', '31'], ['2027-01', '31'], ['2027-02', '28']]) {
    const { products } = frontMonths(month + '-01', month + '-' + end, checked)
    for (const { contracts, excludedDates } of products) {
      const scheduled = contracts.flatMap(c => [...c.dates, ...c.plannedDates])
      const all = [...scheduled, ...excludedDates.map(d => d.day)].sort()
      expect(all).toEqual(Array.from({ length: Number(end) }, (_, i) => month + '-' + String(i + 1).padStart(2, '0')))
      for (const c of contracts) {
        expect(c.finalSettlementDay >= c.lastTradeDay).toBe(true)
        for (const day of [...c.dates, ...c.plannedDates]) {
          expect(day > (c.previousLastTradeDay ?? '') && day <= c.lastTradeDay).toBe(true)
        }
      }
    }
  }
})

it('拒绝无效日期、区间和非标准截点', () => {
  for (const start of ['2026-12', '2027-02-29', '2027-03-01']) {
    expect(() => frontMonths(start, '2027-02-28', checked)).toThrow('invalid_review_range')
  }
  expect(() => frontMonths('2026-12-01', '2026-12-31', '2026-12-31')).toThrow('invalid_utc_instant')
})
