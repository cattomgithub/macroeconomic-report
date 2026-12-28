import { strToU8, zipSync } from 'fflate'
import { afterEach, expect, it, vi } from 'vitest'
import { fedArchiveDate, fedDates, fedEarliest, fetchFed, fetchFedHistory, parseFedHistory } from '../../server/collection/fed.ts'

afterEach(() => vi.useRealTimers())
const seen = '2026-12-28T09:24:20.087Z'
const table = (name: string, attributes: string, description: string, value: string) =>
  '<kf:Series SERIES_NAME="'+name+'" FREQ="19" '+attributes+' SERIESTYPE="L" UNIT="Currency" UNIT_MULT="1000000" CURRENCY="USD">'+
  '<frb:Annotations><common:Annotation><common:AnnotationText>'+description+'</common:AnnotationText></common:Annotation></frb:Annotations>'+
  '<frb:Obs OBS_STATUS="A" OBS_VALUE="200" TIME_PERIOD="2025-12-31" />'+
  '<frb:Obs OBS_STATUS="A" OBS_VALUE="'+value+'" TIME_PERIOD="2026-01-07" /></kf:Series>'
const a = table('RESPPMA_N.WW','CATEGORY="ASSET" SUBCATEGORY="TA" COMPONENT="TA" DISTRIBUTION="TOTC"',
  'Assets: Total Assets: Total assets (Less eliminations from consolidation): Wednesday level','12345')
const b = table('RESPPLLDT_N.WW','CATEGORY="LIABCAP" SUBCATEGORY="LIAB" COMPONENT="DEPUSTG" DISTRIBUTION="TOT"',
  'Liabilities and Capital: Liabilities: Deposits with F.R. Banks, other than reserve balances: U.S. Treasury, General Account: Wednesday level','0')
const decoy = table('RESPPA_N.WW','CATEGORY="ASSET" SUBCATEGORY="TA" COMPONENT="TA" DISTRIBUTION="TOT"',
  'Assets: Total Assets: Total assets: Wednesday level','998877')
const xml = '<message:MessageGroup xmlns:message="http://www.SDMX.org/resources/SDMXML/schemas/v1_0/message" '+
  'xmlns:frb="http://www.federalreserve.gov/structure/compact/common" xmlns:common="http://www.SDMX.org/resources/SDMXML/schemas/v1_0/common">'+
  '<message:Header><message:ID>H41</message:ID><message:Test>false</message:Test>'+
  '<message:Prepared>2026-12-17T12:05:29Z</message:Prepared><message:Sender id="FRB"/></message:Header>'+
  '<frb:DataSet id="H41" xmlns:kf="http://www.federalreserve.gov/structure/compact/H41_H41">'+
  b+decoy+a+'</frb:DataSet></message:MessageGroup>'
const zip = (body:string) => zipSync({'H41_data.xml':strToU8(body),'frb_common.xsd':strToU8('unused')})
const parse = (body:string) => parseFedHistory(zip(body),'2026-01','2026-01',seen)

it('美联储假日改期不改变统计周，2026 年 12 月改期未到官方时刻不计缺周', async () => {
  expect(fedArchiveDate('2024-07-03')).toBe('2024-07-05')
  expect(fedArchiveDate('2024-11-27')).toBe('2024-11-29')
  expect(fedArchiveDate('2025-01-08')).toBe('2025-01-10')
  expect(fedArchiveDate('2025-06-18')).toBe('2025-06-20')
  expect(fedArchiveDate('2025-11-26')).toBe('2025-11-28')
  expect(fedArchiveDate('2025-12-24')).toBe('2025-12-29')
  expect(fedArchiveDate('2025-12-31')).toBe('2026-01-02')
  expect(fedArchiveDate('2026-11-25')).toBe('2026-11-27')
  expect(fedArchiveDate('2026-12-23')).toBe('2026-12-28')
  expect(fedArchiveDate('2026-12-30')).toBe('2026-12-31')
  expect(fedEarliest('2026-12-23')).toBe('2026-12-28T21:30:00.000Z')
  expect(fedEarliest('2026-12-30')).toBeNull()
  expect(()=>fedArchiveDate('2026-12-24')).toThrow()
  expect(fedDates('2026-11','2026-11-26')).not.toContain('2026-11-25')
  expect(fedDates('2026-11','2026-11-27')).toContain('2026-11-25')
  vi.useFakeTimers({toFake:['Date']}).setSystemTime('2026-12-28T21:29:59.999Z')
  const request = vi.fn<typeof fetch>(async()=>new Response('',{status:404}))
  await fetchFed('2026-12',request)
  expect(request).toHaveBeenCalledTimes(3)
  vi.setSystemTime('2026-12-28T21:30:00.000Z')
  await fetchFed('2026-12',request)
  expect(request).toHaveBeenCalledTimes(7)
  expect(request.mock.calls.at(-1)![0]).toBe('https://www.federalreserve.gov/releases/h41/20261228/')
})

it('按原始代码、分类和单位从 SDMX 取周三合并余额，历史现值不回写为首版，零值保留', () => {
  const rows = parse(xml)
  expect(rows).toHaveLength(2)
  expect(rows).toMatchObject([
    {family:'US-FED',vintage:'current',period:'2026-01-07',observations:[{indicatorId:'us.fed.assets',value:123.45}]},
    {family:'US-TGA',vintage:'current',period:'2026-01-07',observations:[{indicatorId:'us.tga',value:0}]},
  ])
  for (const row of rows) {
    expect(row).toMatchObject({knownAt:seen,firstSeenAt:seen,releasedAt:null,plannedAt:null,timeBasis:'retrieval',
      url:'https://www.federalreserve.gov/releases/h41/data/FRB_h41_xml.zip'})
    expect(row.locator).toContain('现行序列')
  }
  expect(parseFedHistory(zip(xml),'2025-12','2026-01',seen).map(r=>r.period))
    .toEqual(['2025-12-31','2025-12-31','2026-01-07','2026-01-07'])
  expect(parseFedHistory(zip(xml),'2024-01','2024-12',seen)).toEqual([])
})

it('拒收测试包、错误上游、未合并资产、日均值、错单位、重复期次、缺失代码、非周三和非法数值', () => {
  for (const body of [
    xml.replace('false','true'),xml.replace('FRB','other'),xml.replace('id="H41"','id="H42"'),
    xml.replace('TOTC','TOT'),xml.replace('Wednesday level','week average'),xml.replace('1000000','1000'),
    xml.replace('FREQ="19"','FREQ="18"'),xml.replace('USD','EUR'),xml.replace('12345','1e4'),
    xml.replace('2026-01-07','2025-12-31'),xml.replace('2026-01-07','2026-01-08'),
    xml.replace('2026-12-17T','2026-12-31T'),xml.replace('RESPPMA_N.WW','MISSING'),
    xml.replace(a,a+a),xml.replace(b,''),xml.replace('OBS_STATUS="A" OBS_VALUE="0"','OBS_STATUS="ND" OBS_VALUE="0"'),
    '<!DOCTYPE X>'+xml,xml.slice(0,-100),
  ]) expect(()=>parse(body)).toThrow('check_manually')
  expect(()=>parseFedHistory(new Uint8Array(64),'2026-01','2026-01',seen)).toThrow('check_manually')
})

it('跨年回填只读一次批量包，限五年，未来月份不联网，403、429、非 ZIP 和超限响应即停',async()=>{
  vi.useFakeTimers({toFake:['Date']}).setSystemTime(seen)
  const header = {'Content-Type':'application/zip'}
  const read = vi.fn<typeof fetch>(async()=>new Response(new Uint8Array(zip(xml)),{headers:header}))
  for(const [start,end] of [['2022-01','2027-01'],['2027-01','2027-02'],['2025-05','2025-03'],['2026-13','2026-13']]) {
    await expect(fetchFedHistory(start,end,read)).rejects.toThrow()
  }
  expect(read).not.toHaveBeenCalled()
  const rows = await fetchFedHistory('2025-12','2026-01',read)
  expect(read).toHaveBeenCalledExactlyOnceWith('https://www.federalreserve.gov/releases/h41/data/FRB_h41_xml.zip',
    expect.objectContaining({redirect:'error'}))
  expect(rows).toHaveLength(4)
  for (const status of [403,429]) {
    const denied = vi.fn<typeof fetch>(async()=>new Response('',{status}))
    await expect(fetchFedHistory('2025-12','2026-01',denied)).rejects.toThrow('http_'+status)
    expect(denied).toHaveBeenCalledOnce()
  }
  for (const response of [new Response('html'),new Response('x',{headers:{...header,'Content-Length':'30000000'}})]) {
    await expect(fetchFedHistory('2025-12','2026-01',async()=>response)).rejects.toThrow('check_manually')
  }
})
