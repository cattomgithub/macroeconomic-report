import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchPce } from '../../server/collection/bea.ts'

const seen = '2026-12-28T09:30:00.000Z'
beforeEach(() => { vi.useFakeTimers({ toFake:['Date'] }).setSystemTime(seen) })
afterEach(() => { vi.useRealTimers() })

function page(slug: string, title: string, time: string, body: string, table?: string[][]) {
  const html = table ? '<table>' + table.map(r => '<tr><td>' + r.join('</td><td>') + '</td></tr>').join('') + '</table>' : ''
  return '<article about="/news/' + slug + '"><h1>Personal Income and Outlays, ' + title + '</h1>' +
    '<div class="field--name-field-release-date">EMBARGOED UNTIL RELEASE AT ' + time + '</div>' + body + html + '</article>'
}

const read = (period: string, html: string) =>
  fetchPce(period, async () => new Response(html,{headers:{'content-type':'text/html'}}))
const core = '. Excluding food and energy, the PCE price index '
const mom = '<p>From the preceding month, the PCE price index '
const yoy = '<p>From the same month one year ago, the PCE price index '
const monthlyPrices = (month: string, m = 'increased 0.3 percent', c = 'increased 0.2 percent') =>
  mom + 'for ' + month + ' ' + m + core + c + '.</p>' +
  yoy + 'for ' + month + ' increased 2.5 percent' + core + 'increased 2.7 percent from one year ago.</p>'

it('五个月表按两个价格区块取本期和同版前月，跳过正文中相邻的商品与服务价格',async () => {
  const html = page('2024/personal-income-and-outlays-january-2024','January 2024',
    '8:30 a.m. EST, Thursday, February 29, 2024',
    monthlyPrices('January','increased 0.3 percent (table 5). Prices for goods decreased 0.9 percent'),[
      ['','2023','2024'],['Sept.','Oct.','Nov.','Dec.','Jan.'],['Percent change from preceding month'],
      ['Price indexes:',''],['PCE','0.1','0.2','0.1','0.4','0.3'],
      ['PCE, excluding food and energy','0.5','0.3','0.1','0.0','0.2'],
      ['Price indexes:','Percent change from month one year ago'],['PCE','2.2','2.2','2.1','2.4','2.5'],
      ['PCE, excluding food and energy','2.2','2.2','2.1','2.3','2.7'],
    ])
  const [row] = await read('2024-01',html)
  expect(row).toMatchObject({period:'2024-01',releasedAt:'2024-02-29T13:30:00.000Z',knownAt:seen,observations:[
    {value:0.3,previous:0.4},{value:2.5,previous:2.4},{value:0.2,previous:0},{value:2.7,previous:2.3},
  ]})
  for(const change of ['2023','Jan.','Dec.','Price indexes:','PCE, excluding food and energy','2.5 percent','0.3 percent']) {
    await expect(read('2024-01',html.replace(change,'wrong'))).rejects.toThrow('check_manually')
  }
})

it('只接受核实的无 HTML 表原稿，前月字段留空，缺少明确数字时不将近零描述写成零',async () => {
  const html = page('2025/personal-income-and-outlays-january-2025','January 2025',
    '8:30 a.m. EST, Friday, February 28, 2025',monthlyPrices('January').replace(yoy+'for ',yoy))
  const [row] = await read('2025-01',html)
  expect(row.observations.map(c=>c.value)).toEqual([0.3,2.5,0.2,2.7])
  expect(row.observations.every(c=>c.previous===null)).toBe(true)
  await expect(read('2025-01',html.replace('0.3 percent','less than 0.1 percent'))).rejects.toThrow('check_manually')
  await expect(read('2025-01',html.replace('February 28','February 21'))).rejects.toThrow('check_manually')
  const empty = page('2025/personal-income-and-outlays-may-2025','May 2025',
    '8:30 a.m. EDT, Friday, June 27, 2025',monthlyPrices('May'),[])
  await expect(read('2025-05',empty)).rejects.toThrow('check_manually')
})

it('单月摘要表须写明起止月，正文微涨微跌只能用表中明确的 0.0',async () => {
  const html = page('2025/personal-income-and-outlays-march-2025','March 2025',
    '10:00 a.m. EDT, Wednesday, April 30, 2025',
    monthlyPrices('March','decreased less than 0.1 percent','increased less than 0.1 percent'),[
      ['Personal Income and Related Measures [Percent change from Feb. to Mar.]'],
      ['PCE price index','0.0'],['PCE price index, excluding food and energy','0.0'],
    ])
  const [row] = await read('2025-03',html)
  expect(row.releasedAt).toBe('2025-04-30T14:00:00.000Z')
  expect(row.observations.map(c=>c.value)).toEqual([0,2.5,0,2.7])
  for (const change of ['Feb.','Mar.','0.0','10:00','EDT']) {
    await expect(read('2025-03',html.replace(change,'wrong'))).rejects.toThrow('check_manually')
  }
  await expect(read('2025-03',html.replace('0.0','0.1'))).rejects.toThrow('check_manually')
})

it('9 月延期解禁限定原稿、时区及时间，不放宽普通 PCE 稿件',async () => {
  const html = page('2025/personal-income-and-outlays-september-2025','September 2025',
    '10:00 a.m. EST, Friday, December 5, 2025',monthlyPrices('September'),[
      ['Personal Income and Related Measures[Percent Change From August to September]'],
      ['PCE price index','0.3'],['PCE price index, excluding food and energy','0.2'],
    ])
  expect((await read('2025-09',html))[0].releasedAt).toBe('2025-12-05T15:00:00.000Z')
  for(const draft of [html.replace('EST','EDT'),html.replace('December 5','December 12'),html.replace('10:00','8:30')]) {
    await expect(read('2025-09',draft)).rejects.toThrow('check_manually')
  }
  vi.setSystemTime('2025-12-05T14:59:59.999Z')
  await expect(read('2025-09',html)).rejects.toThrow('not_due')
})

it('合并稿只按明确月份拆开，两个统计期共用解禁日，标注估算，拒绝列错置及同版数值冲突',async()=>{
  const slug='2026/personal-income-and-outlays-october-and-november-2025'
  const html=page(slug,'October and November 2025','10:00 a.m. EST, Thursday, January 22, 2026',
    mom+'increased 0.1 percent in both October and November'+core+
      'also increased 0.2 percent in both months. (BEA imputed missing BLS October prices.)</p>'+
    yoy+'increased 2.0 percent in October, followed by an increase of 2.1 percent in November'+core+
      'also increased 2.2 percent followed by an increase of 2.3 percent.</p>',[
      ['Personal Income and Related Measures[Percent Change From Preceding Month]'],['','October','November'],
      ['PCE price index','0.1','0.1'],['PCE price index, excluding food and energy','0.2','0.2'],
    ])
  for(const period of ['2025-10','2025-11']){
    const [r]=await read(period,html)
    expect(r).toMatchObject({period,releasedAt:'2026-01-22T15:00:00.000Z',url:'https://www.bea.gov/news/'+slug})
    expect(r.observations.every(c=>c.period===period)).toBe(true)
    expect(r.locator).toContain('估算')
    expect(r.observations.map(c=>c.value)).toEqual(period==='2025-10'?[0.1,2,0.2,2.2]:[0.1,2.1,0.2,2.3])
    expect(r.observations.map(c=>c.previous)).toEqual(period==='2025-10'?[null,null,null,null]:[0.1,2,0.2,2.2])
    for(const draft of [html.replace('<td>October','<td>November'),html.replace('>0.1<','>0.3<'),
      html.replace('in October,','in November,'),html.replace('imputed','changed'),html.replace('January 22','January 15')]) {
      await expect(read(period,draft)).rejects.toThrow('check_manually')
    }
  }
})
