import { check, gdpReleaseValues, one } from './beaTables.ts'
import { fetchWorkbook, readWorkbookSheet } from './workbook.ts'

export type GdpVintage = 'initial' | 'second' | 'third' | 'updated'
type Edition = [date: string, slug: string]

// Canonical article names before BEA changed its GDP release package in
// February 2026. Some old calendar links point to superseded URLs.
const archive: Record<string, Partial<Record<GdpVintage, Edition>>> = {
  '2024-Q1': {
    initial: ['2024-04-25', 'first-quarter-2024-advance-estimate'],
    second: ['2024-05-30', 'first-quarter-2024-second-estimate-and-corporate-profits'],
    third: ['2024-06-27', 'third-estimate-corporate-profits-revised-estimate-and-gdp-industry'],
  },
  '2024-Q2': {
    initial: ['2024-07-25', 'second-quarter-2024-advance-estimate'],
    second: ['2024-08-29', 'second-estimate-corporate-profits-preliminary-estimate-second'],
    third: ['2024-09-26', 'third-estimate-corporate-profits-revised-estimate-and-gdp-0'],
  },
  '2024-Q3': {
    initial: ['2024-10-30', 'third-quarter-2024-advance-estimate'],
    second: ['2024-11-27', 'third-quarter-2024-second-estimate-and-corporate-profits'],
    third: ['2024-12-19', 'third-estimate-corporate-profits-revised-estimate-and-gdp-1'],
  },
  '2024-Q4': {
    initial: ['2025-01-30', '4th-quarter-and-year-2024-advance-estimate'],
    second: ['2025-02-27', '4th-quarter-and-year-2024-second-estimate'],
    third: ['2025-03-27', '4th-quarter-and-year-2024-third-estimate-gdp-industry-and'],
  },
  '2025-Q1': {
    initial: ['2025-04-30', '1st-quarter-2025-advance-estimate'],
    second: ['2025-05-29', 'second-estimate-corporate-profits-preliminary-estimate-1st-quarter'],
    third: ['2025-06-26', '1st-quarter-2025-third-estimate-gdp-industry-and-corporate-profits'],
  },
  '2025-Q2': {
    initial: ['2025-07-30', '2nd-quarter-2025-advance-estimate'],
    second: ['2025-08-28', '2nd-quarter-2025-second-estimate-and-corporate-profits-preliminary'],
    third: ['2025-09-25', '2nd-quarter-2025-third-estimate-gdp-industry-corporate-profits'],
  },
  // The shutdown cancelled advance and second. BEA labelled the two
  // actual publications Initial and Updated.
  '2025-Q3': {
    initial: ['2025-12-23', '3rd-quarter-2025-initial-estimate-and-corporate-profits'],
    updated: ['2026-01-22', '3rd-quarter-2025-updated-estimate-gdp-industry-and-corporate'],
  },
}

export function earlierGdp(period: string, vintage: GdpVintage) {
  const entry = archive[period]?.[vintage]
  if (!entry) return null
  const [date, slug] = entry
  return { date, path: '/news/' + date.slice(0, 4) + '/gross-domestic-product-' + slug }
}

type Article = {
  period: string, date: string, published: string, title: string,
  paragraphs: string[], rows: string[][], links: string[],
}

export async function earlierGdpValues(page: Article, vintage: GdpVintage, request: typeof fetch) {
  const { period, date, published, title, rows } = page
  const q = +period[6], year = period.slice(0, 4)
  const word = ['First', 'Second', 'Third', 'Fourth'][q - 1]
  const label = period < '2024-Q4' ? word : ['1st', '2nd', '3rd', '4th'][q - 1]
  const edition = vintage === 'initial' && period === '2025-Q3' ? 'Initial' :
    { initial: 'Advance', second: 'Second', third: 'Third', updated: 'Updated' }[vintage]
  check(date === earlierGdp(period, vintage)?.date && title.startsWith('Gross Domestic Product') &&
    title.includes(label + ' Quarter' + (q === 4 ? ' and Year ' : ' ') + year) && title.includes('(' + edition + ' Estimate)'))
  const lead = one(page.paragraphs.filter(p => p.startsWith('Real gross domestic product (GDP)')))
  const headline = /^Real gross domestic product \(GDP\) (increased|decreased) at an annual rate of (\d+\.\d) percent in the (\w+) quarter of (\d{4}) \([^)]+\), according to the "?([a-z]+)"? estimate released by/.exec(lead)
  check(headline && headline[3] === word.toLowerCase() && headline[4] === year && headline[5] === edition.toLowerCase())
  const value = (headline[1] === 'decreased' ? -1 : 1) * +headline[2]

  // The oldest advance releases contain no GDP comparison table. Never
  // parse an unrelated release schedule or the average-revision table.
  let before: number | null = null
  if (vintage !== 'initial' || period >= '2024-Q4') {
    const row = one(rows.filter(r => r[0] === 'Real GDP'))
    const columns = period === '2025-Q3' ? ['Initial', 'Updated'] : ['Advance', 'Second', 'Third']
    const expected = columns.slice(0, columns.indexOf(edition) + 1).map(name => name + ' Estimate')
    if (!(period === '2024-Q4' && vintage === 'initial')) {
      const header = one(rows.filter(r => r[1] === expected[0]))
      check(header.join('|') === '|' + expected.join('|'))
    }
    check(row.length === expected.length + 1 && row.slice(1).every(n => /^-?\d+\.\d$/.test(n)) && +row.at(-1)! === value)
    if (vintage !== 'initial') before = +row.at(-2)!
  }

  const suffix = edition === 'Initial' ? 'ini' : { initial: 'adv', second: '2nd', third: '3rd', updated: 'updated' }[vintage]
  const path = '/sites/default/files/' + date.slice(0, 7) + '/gdp' + q + 'q' + year.slice(2) + '-' + suffix + '.xlsx'
  check(page.links.filter(link => link === path).length === 1)
  const file = 'https://www.bea.gov' + path
  const data = await fetchWorkbook(file, request)
  if (!data) throw new Error('http_404')
  const contents = await readWorkbookSheet(data, 'Contents')
  const table = await readWorkbookSheet(data, 'Table 2')
  const [growth, pce, equipment, net] = gdpReleaseValues(contents, table, period, published)
  check(growth.value === value)
  return {
    locator: edition + ' Estimate，Real GDP (SAAR)，发布包表 2 第 1、2、30、43 行，' + file,
    values: {
      'us.gdp.annualized': { ...growth, before }, 'us.gdp.pce': pce, 'us.gdp.equipment': equipment, 'us.gdp.net_exports': net,
    },
  }
}
