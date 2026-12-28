import { instant, validPeriod } from '../../data/store.ts'
import { localDate } from '../csv.ts'

// This is one dated review of exchange calendars. Keep it for earlier cutoffs
// if a later bulletin changes a last trading day. It contains no vendor quotes.
const checkedAt = '2026-12-28T08:39:47.000Z'
const coverage = { from: '2026-12-01', to: '2027-02-28' }
const holidays = ['2026-12-25', '2027-01-01']
const cmeHolidays = [...holidays, '2027-01-18', '2027-02-15']

// ICE lists the month separately from the product symbol. CME lists the full
// contract code. Never use either as an assumed Wind identifier.
type Calendar = {
  target: string
  exchange: string
  product: string
  zone: string
  source: string
  noSettlement: string[]
  expiries: [contract: string, deliveryMonth: string, lastTradeDay: string, finalSettlementDay: string][]
}

const calendars: Calendar[] = [
  {
    target: 'oil.brent', exchange: 'ICE Futures Europe', product: 'B', zone: 'Europe/London',
    source: 'https://www.ice.com/products/219/Brent-Crude-Futures/expiry',
    noSettlement: holidays,
    expiries: [
      ['Feb27', '2027-02', '2026-12-30', '2026-12-31'],
      ['Mar27', '2027-03', '2027-01-29', '2027-02-01'],
      ['Apr27', '2027-04', '2027-02-26', '2027-03-01'],
    ],
  },
  {
    target: 'oil.wti', exchange: 'NYMEX', product: 'CL', zone: 'America/New_York',
    source: 'https://www.cmegroup.com/markets/energy/crude-oil/light-sweet-crude/calendar',
    noSettlement: cmeHolidays,
    expiries: [
      ['CLF27', '2027-01', '2026-12-21', '2026-12-21'],
      ['CLG27', '2027-02', '2027-01-20', '2027-01-20'],
      ['CLH27', '2027-03', '2027-02-22', '2027-02-22'],
      ['CLJ27', '2027-04', '2027-03-22', '2027-03-22'],
    ],
  },
  {
    target: 'gas.ttf', exchange: 'ICE Endex', product: 'TFM', zone: 'Europe/Amsterdam',
    source: 'https://www.ice.com/products/27996665/Dutch-TTF-Natural-Gas-Futures/expiry',
    noSettlement: holidays,
    expiries: [
      ['Jan27', '2027-01', '2026-12-30', '2026-12-31'],
      ['Feb27', '2027-02', '2027-01-28', '2027-01-29'],
      ['Mar27', '2027-03', '2027-02-25', '2027-02-26'],
      ['Apr27', '2027-04', '2027-03-30', '2027-03-31'],
    ],
  },
  {
    target: 'metals.comex_copper', exchange: 'COMEX', product: 'HG', zone: 'America/New_York',
    source: 'https://www.cmegroup.com/markets/metals/base/copper/calendar',
    noSettlement: cmeHolidays,
    expiries: [
      ['HGZ26', '2026-12', '2026-12-29', '2026-12-29'],
      ['HGF27', '2027-01', '2027-01-27', '2027-01-27'],
      ['HGG27', '2027-02', '2027-02-24', '2027-02-24'],
      ['HGH27', '2027-03', '2027-03-29', '2027-03-29'],
    ],
  },
]

// A lookup date identifies the required contract only. It cannot prove a
// trading session, a settlement, or the contract underlying a continuous series.
export function frontMonths(from: string, to: string, asOf: string) {
  if (![from, to].every(d => validPeriod(d) && d.length === 10) || from > to) throw new Error('invalid_review_range')
  if (instant(asOf) < checkedAt) return { status: 'not_known', checkedAt: null, products: [] }

  const start = from < coverage.from ? coverage.from : from
  const end = to > coverage.to ? coverage.to : to
  const basis = { checkedAt, coverage: { ...coverage }, rule: 'through_last_trade_day', calendarOnly: true }
  if (start > end) return { ...basis, status: 'outside_calendar', products: [] }

  const stop = Date.parse(end)
  const products = calendars.map(({ noSettlement, expiries, ...product }) => {
    const asOfDate = localDate(product.zone, asOf)
    const contracts = expiries.map(([contract, deliveryMonth, lastTradeDay, finalSettlementDay], i) => ({
      contract, deliveryMonth, lastTradeDay, finalSettlementDay,
      previousLastTradeDay: i === 0 ? null : expiries[i - 1][2],
      dates: [] as string[], plannedDates: [] as string[],
    }))
    const excludedDates: Array<{ day: string, reason: 'weekend' | 'no_settlement' }> = []
    for (let t = Date.parse(start); t <= stop; t += 86400000) {
      const date = new Date(t)
      const day = date.toISOString().slice(0, 10)
      if ([0, 6].includes(date.getUTCDay())) excludedDates.push({ day, reason: 'weekend' })
      else if (noSettlement.includes(day)) excludedDates.push({ day, reason: 'no_settlement' })
      else {
        const nearby = contracts.find(c => day <= c.lastTradeDay)
        if (!nearby) throw new Error('incomplete_expiry_calendar')
        // Do not infer today's settlement from an intraday review.
        if (day < asOfDate) nearby.dates.push(day)
        else nearby.plannedDates.push(day)
      }
    }
    return { ...product, asOfDate, excludedDates, contracts: contracts.filter(c => c.dates.length || c.plannedDates.length) }
  })
  return { ...basis, status: from === start && to === end ? 'covered' : 'partial', products }
}
