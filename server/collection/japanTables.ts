import type { SheetData } from 'read-excel-file/node'
import type { Observation } from '../data/types.ts'

export function check(value: unknown): asserts value {
  if (!value) throw new Error('check_manually')
}

export const clean = (value: unknown) => String(value ?? '').normalize('NFKC').replace(/\s+/g, '')
export const monthLabel = (period: string) => period.slice(0, 4) + '年' + Number(period.slice(5)) + '月'
const previous = (period: string) => new Date(Date.UTC(+period.slice(0, 4), +period.slice(5) - 2, 1)).toISOString().slice(0, 7)

function rate(value: unknown) {
  if (value == null || ['-', '*', ''].includes(clean(value))) return null
  check(typeof value === 'number' && Number.isFinite(value) && value >= -100)
  return value === 0 ? 0 : value
}

export const tables = {
  '1-1': { title: '中分類指数(全国)', items: [
    ['0161', '生鮮食品を除く総合', 'jp.core_cpi'],
    ['0178', '生鮮食品及びエネルギーを除く総合', 'jp.core_core_cpi'],
    ['0167', 'エネルギー', 'jp.cpi.energy'],
  ] },
  '2-1': { title: '財・サービス分類指数(全国)', items: [['0220', 'サービス', 'jp.cpi.services']] },
  '1-2': { title: '中分類指数(東京都区部)', items: [
    ['0001', '総合', 'jp.tokyo.cpi'], ['0161', '生鮮食品を除く総合', 'jp.tokyo.core_cpi'],
  ] },
}
export type Table = keyof typeof tables

export function prices(rows: SheetData, table: Table, period: string, latest: string): Observation[] {
  const tokyo = table === '1-2'
  const spec = tables[table]
  check(clean(rows[3]?.[8]) === '2025年基準消費者物価指数' && clean(rows[4]?.[8]) === '第' + table + '表' &&
    clean(rows[5]?.[8]) === spec.title && clean(rows[6]?.[7]) === '月次,前年同月比(%)')
  if (tokyo) check(clean(rows[7]?.[7]).includes('最新月の数値は速報値'))
  const header = rows.findIndex(r => clean(r[11]) === '類・品目')
  check(header > 0 && clean(rows[header - 1][11]) === '類・品目符号')
  check(rows.at(-1)?.[1] === latest.replace('-', ''))
  function find(ref: string) {
    const matches = rows.filter(r => r[1] === ref.replace('-', ''))
    check(matches.length <= 1)
    const row = matches[0]
    if (row) check(row[0] === 'm0' + table && row[2] === '03' && clean(row[8]) === monthLabel(ref)
      && row[9] === (tokyo ? '13100' : '00000') && row[10] === (tokyo ? '東京都区部' : '全国'))
    return row
  }
  const current = find(period)
  const prior = find(previous(period))
  if (!current) return []
  return spec.items.flatMap(([code, name, indicatorId]) => {
    const col = rows[header - 1].indexOf(code)
    check(col >= 12 && rows[header - 1].lastIndexOf(code) === col && clean(rows[header][col]) === name &&
      clean(rows[header + 3]?.[col]) === '前年同月比' && clean(rows[header + 4]?.[col]) === '%')
    const value = rate(current[col])
    return value === null ? [] : [{ indicatorId, period, value, previous: rate(prior?.[col]), before: null }]
  })
}

export function wages(rows: SheetData, period: string, preliminary: boolean): Observation[] {
  const cell = (r: number, c = 0) => clean(rows[r]?.[c])
  check(cell(0) === '時系列表第1表賃金指数' && cell(2) === '(事業所規模5人以上)' && cell(3, 2) === '調査産業計')
  check(cell(5, 3) === '前年比' && cell(5, 4) === '実質前年比' && cell(6, 3) === '%' && cell(6, 4) === '%')
  check(cell(7) === '現金給与総額' && cell(rows.length - 1).includes('消費者物価指数(持家の帰属家賃を除く総合)'))
  const end = rows.findIndex(r => clean(r[0]) === 'きまって支給する給与')
  check(end > 8)
  const months = new Map<string, number>()
  let year = ''
  for (let i = 8; i < end; i++) {
    const label = cell(i)
    if (/^\d{4}年$/.test(label)) continue
    const match = /^(?:(\d{4})年)?(0?[1-9]|1[012])月(\(速報\))?$/.exec(label)
    check(match)
    year = match[1] ?? year
    const ref = year + '-' + match[2].padStart(2, '0')
    check(year && !months.has(ref) && !!match[3] === (preliminary && ref === period))
    months.set(ref, i)
  }
  check(months.get(period) === end - 1)
  const prior = months.get(previous(period))
  return ['jp.wages.nominal', 'jp.wages.real'].flatMap((indicatorId, i) => {
    const value = rate(rows[end - 1][3 + i])
    return value === null ? [] : [{ indicatorId, period, value,
      previous: prior === undefined ? null : rate(rows[prior][3 + i]), before: null }]
  })
}
