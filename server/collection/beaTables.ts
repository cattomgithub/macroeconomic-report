import type { Row, SheetData } from 'read-excel-file/node'

export function check(test: unknown): asserts test {
  if (!test) throw new Error('check_manually')
}

export function one<T>(items: T[]): T {
  check(items.length === 1)
  return items[0]
}

export const gdpCodes = ['A191RL', 'DPCERY', 'Y033RY', 'A019RY']
const names = ['Gross domestic product', 'Personal consumption expenditures', 'Equipment', 'Net exports of goods and services']

function adjacent(row: Row, col: number) {
  const value = row[col], previous = row[col - 1]
  check(typeof value === 'number' && Number.isFinite(value) && typeof previous === 'number' && Number.isFinite(previous))
  return { value, previous }
}

// BEA 1.1.2 mixes a growth rate in line 1 with percentage-point contributions below it.
export function gdpValues(rows: SheetData, period: string, publication: string) {
  const current = period.replace('-', '')
  const previous = period.endsWith('Q1') ? (Number(period.slice(0, 4)) - 1) + 'Q4'
    : current.slice(0, -1) + (Number(current.at(-1)) - 1)
  check(rows[0]?.[0] === 'Table 1.1.2. Contributions to Percent Change in Real Gross Domestic Product'
    && rows[1]?.[0] === 'Seasonally adjusted at annual rates'
    && String(rows[2]?.[0]).endsWith(' to ' + current)
    && rows[3]?.[0] === 'Bureau of Economic Analysis' && rows[4]?.[0] === 'Data published ' + publication)
  const header = one(rows.filter(r => r[0] === 'Line'))
  const col = header.length - 1
  check(header[col] === current && header[col - 1] === previous
    && rows[8]?.[1] === 'Percent change at annual rate:' && rows[10]?.[1] === 'Percentage points at annual rates:')
  return gdpCodes.map((code, i) => {
    const row = one(rows.filter(r => r[2] === code))
    check(row[1] === names[i] && String(row[0]) === ['1', '2', '11', '15'][i])
    return adjacent(row, col)
  })
}

// Release-package Table 2 uses different line numbers from NIPA 1.1.2.
// The leftmost columns are annual figures. Only the last two are used here.
export function gdpReleaseValues(contents: SheetData, rows: SheetData, period: string, publication: string) {
  const year = Number(period.slice(0, 4)), q = Number(period[6])
  check(contents[0]?.[0] === 'Release Date' && contents[0][2] === publication &&
    rows[0]?.[0] === 'Table 2. Contributions to Percent Change in Real Gross Domestic Product' &&
    rows[1]?.[0] === 'Line' && rows[2]?.[0] === 'Line' && rows[3]?.[0] === 'Line' &&
    rows[4]?.[1] === 'Percent change at annual rate:' && rows[6]?.[1] === 'Percentage points at annual rates:')
  const col = rows[3].length - 1
  check(col >= 3 && [col - 1, col].every(c => rows[1][c] === 'Seasonally adjusted at annual rates') &&
    rows[2][col] === year && rows[2][col - 1] === year - Number(q === 1) &&
    ['Q' + q, 'Q' + q + ' r'].includes(String(rows[3][col])) && rows[3][col - 1] === 'Q' + (q === 1 ? 4 : q - 1))
  return names.map((label, i) => {
    const row = one(rows.filter(r => r[0] === [1, 2, 30, 43][i]))
    check(row[1] === label && row.length === col + 1)
    return adjacent(row, col)
  })
}

// Exhibit 1 contains several years and cumulative totals. Select the monthly row within its year.
export function tradeValues(rows: SheetData, year: string, month: string) {
  check(rows[1]?.[0] === 'Part A: Seasonally Adjusted (by Commodity/Service)'
    && rows[2]?.[0] === 'Exhibit 1. U.S. International Trade in Goods and Services'
    && String(rows[3]?.[0]).startsWith('In millions of dollars.')
    && rows.some(r => String(r[0]).includes('balance of payments (BOP) basis')))
  const header = one(rows.filter(r => r[0] === 'Period'))
  const totals = rows[rows.indexOf(header) + 1]
  check(header[1] === 'Balance' && header[4] === 'Exports' && header[7] === 'Imports'
    && [1, 4, 7].every(c => totals?.[c] === 'Total'))
  const years = rows.filter(r => /^\d{4}$/.test(String(r[0])))
  const block = years.at(-1)
  check(block && String(block[0]) === year)
  const months = rows.slice(rows.indexOf(block) + 1, rows.indexOf(block) + 14)
  const row = one(months.filter(r => r[0] === month))
  check(months.slice(months.indexOf(row) + 1).every(r => r[1] == null && r[4] == null && r[7] == null))
  const previous = months[months.indexOf(row) - 1]
  function values(input: Row) {
    const [exports, imports, balance] = [input[4], input[7], input[1]]
    check(typeof exports === 'number' && typeof imports === 'number' && typeof balance === 'number'
      && [exports, imports, balance].every(Number.isSafeInteger) && exports >= 0 && imports >= 0
      && Math.abs(exports - imports - balance) <= 1)
    return [exports, imports, balance]
  }
  const prior = previous && / \(R\)$/.test(String(previous[0])) ? values(previous) : undefined
  return values(row).map((value, i) => ({ value, previous: prior?.[i] ?? null }))
}
