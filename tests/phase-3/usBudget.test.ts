import { afterEach, expect, it, vi } from 'vitest'
import { fetchUsBudget, parseUsBudget, usBudgetSample } from '../../server/collection/usBudget.ts'

const seen = usBudgetSample[0].knownAt
const period = '2026-11'
const dollars = (amount: number) => (amount * 1e6).toFixed(2)
function payload(october = false, current = -50) {
  const date = october ? '2026-10-31' : '2026-11-30'
  const fields = {
    table_nbr: '1', record_date: date, record_fiscal_year: '2027', record_calendar_year: '2026',
    record_calendar_month: date.slice(5, 7), record_calendar_day: date.slice(8),
  }
  const fy = (id: string, year: string) => ({ ...fields, classification_id: id, classification_desc: 'FY ' + year,
    sequence_number_cd: id, data_type_cd: 'S', record_type_cd: 'SL' })
  function row(seq: string, name: string, line: string, amount: number, receipts = 300_000) {
    const total = name === 'Year-to-Date'
    return {
      ...fields, sequence_number_cd: seq, parent_id: seq[0], classification_desc: name, line_code_nbr: line,
      data_type_cd: total ? 'T' : 'D', record_type_cd: total ? 'SL' : 'MTH',
      current_month_gross_rcpt_amt: dollars(receipts), current_month_gross_outly_amt: dollars(receipts + amount),
      current_month_dfct_sur_amt: dollars(amount),
    }
  }
  const data: Record<string, string>[] = [
    fy('1', '2026'), row('1.2', 'November', '30', 123), row('1.12', 'September', '130', 75),
    fy('2', '2027'), row('2.1', 'October', '160', 100),
    ...(october ? [row('2.2', 'Year-to-Date', '280', 100)] :
      [row('2.2', 'November', '170', current), row('2.3', 'Year-to-Date', '280', current + 100, 600_000)]),
  ]
  return { data, meta: { count: data.length, 'total-count': data.length, 'total-pages': 1, dataTypes: {
    current_month_gross_rcpt_amt: 'CURRENCY', current_month_gross_outly_amt: 'CURRENCY', current_month_dfct_sur_amt: 'CURRENCY',
  } } }
}
afterEach(() => { vi.useRealTimers() })

it('MTS 表 1 按当前财年归属和月份选行，区分累计、当月、盈余和真零', () => {
  for (const value of [-50, 0, 25]) {
    const body = payload(false, value)
    body.data.reverse()
    const [row] = parseUsBudget(period, body, seen)
    expect(row.locator).toContain('财年累计 ' + (value + 100) + ' 百万美元')
    expect(row.observations).toEqual([{ indicatorId: 'us.budget.deficit', period, value, previous: 100, before: null }])
    expect(row).toMatchObject({ family: 'US-BUDGET', vintage: 'current', firstSeenAt: seen, releasedAt: null })
  }
})

it('跨财年时前值取同版九月行，十月的累计与当月一致', () => {
  const [row] = parseUsBudget('2026-10', payload(true), seen)
  expect(row.observations[0]).toMatchObject({ value: 100, previous: 75 })
  expect(row.locator).toContain('FY 2027')
  const bad = payload(true)
  bad.data[2].parent_id = '2'
  expect(() => parseUsBudget('2026-10', bad, seen)).toThrow('check_manually')
})

it('拒绝错月、错财年、账户不平、单位变化和重复行', () => {
  const parse = (body: ReturnType<typeof payload>) => parseUsBudget(period, body, seen)
  for (const patch of [
    { record_calendar_month: '10' }, { record_fiscal_year: '2026' }, { table_nbr: '2' }, { parent_id: '1' },
    { line_code_nbr: '30' }, { classification_desc: 'Year-to-Date' }, { current_month_dfct_sur_amt: 'null' },
    { current_month_dfct_sur_amt: '-50000000.01' }, { current_month_gross_outly_amt: '299949999999.99' },
    { current_month_gross_outly_amt: '299949000000.00', current_month_dfct_sur_amt: '-51000000.00' },
    { current_month_gross_rcpt_amt: '300000.00', current_month_gross_outly_amt: '299950.00', current_month_dfct_sur_amt: '-50.00' },
  ]) {
    const body = payload()
    Object.assign(body.data[5], patch)
    expect(() => parse(body)).toThrow('check_manually')
  }
  const duplicate = payload()
  duplicate.data[1] = duplicate.data[5]
  expect(() => parse(duplicate)).toThrow('check_manually')
  const paged = payload()
  paged.meta['total-pages'] = 2
  expect(() => parse(paged)).toThrow('check_manually')
})

it('请求按月末过滤，拒绝提前查询、重定向、空结果误填和被限流后重试', async () => {
  vi.useFakeTimers().setSystemTime(seen)
  const read = vi.fn(async () => Response.json(payload()))
  await expect(fetchUsBudget('2026-12', read)).rejects.toThrow('not_due')
  expect(read).not.toHaveBeenCalled()
  await fetchUsBudget(period, read)
  expect(read).toHaveBeenCalledWith(expect.stringContaining('filter=record_date:eq:2026-11-30'), expect.objectContaining({ redirect: 'error' }))
  await expect(fetchUsBudget(period, async () =>
    Response.json({ data: [], meta: { count: 0, 'total-count': 0 } }))).resolves.toEqual([])
  await expect(fetchUsBudget(period, async () => new Response('<!DOCTYPE html>'))).rejects.toThrow('check_manually')
  const limited = vi.fn(async () => new Response('', { status: 429 }))
  await expect(fetchUsBudget(period, limited)).rejects.toThrow('http_429')
  expect(limited).toHaveBeenCalledTimes(1)
})
