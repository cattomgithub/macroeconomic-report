import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { openWriter } from '../../server/db.ts'
import { recordRelease, registerDictionary } from '../../server/data/store.ts'
import { catalog, initializeCatalog } from '../../server/collection/catalog.ts'
import { calculate } from '../../server/collection/derived.ts'
import { calendarDay, dailyContinuity, jgbEarliest } from '../../server/collection/historyCalendar.ts'
import { sessions } from '../../server/collection/historySessions.ts'
import { fetchJgb } from '../../server/collection/jgb.ts'
import { fetchRrp } from '../../server/collection/rrp.ts'

const asOf = '2026-12-28T12:00:00.000Z'
afterEach(() => vi.useRealTimers())

function fixture() {
  const dir = mkdtempSync(join(tmpdir(),'macro-calendar-'))
  const db = openWriter(join(dir,'sample.sqlite'),'replay')
  onTestFinished(() => { db.close(); rmSync(dir,{recursive:true,force:true}) })
  initializeCatalog(db)
  const add = (indicatorId: string, period: string, value: number, locator = '合成样本', knownAt = asOf, vintage = 'current') => {
    const { family, sourceId } = catalog.find(c => c.id === indicatorId)!
    recordRelease(db, {
      family, period, sourceId, url:'https://example.invalid/', zone:'UTC', vintage,
      plannedAt:null, releasedAt:null, firstSeenAt:null, knownAt, timeBasis:'retrieval', locator,
      observations:[{indicatorId, period, value, previous:null, before:null}],
    })
  }
  return {db,add}
}

it('逐来源区分提前收盘、周末、联储停做与 TARGET 关闭，未知年份不推测', () => {
  for (const day of ['2023-04-07','2026-04-03']) {
    for (const f of ['US-UST','US-TIPS','JP-JGB']) expect(calendarDay(f,day)).toBe('expected')
    for (const f of ['US-RRP','ECB-FX']) expect(calendarDay(f,day)).toBe('closed')
  }
  for (const f of ['US-UST','US-TIPS','US-RRP']) {
    expect(calendarDay(f,'2025-01-09')).toBe('expected')
    expect(calendarDay(f,'2026-07-03')).toBe('closed')
    expect(calendarDay(f,'2026-12-24')).toBe('expected')
    expect(calendarDay(f,'2023-11-10')).toBe('expected')
    expect(calendarDay(f,'2024-03-29')).toBe('closed')
  }
  expect(calendarDay('ECB-FX','2026-04-06')).toBe('closed')
  expect(calendarDay('ECB-FX','2026-07-03')).toBe('expected')
  expect(calendarDay('JP-JGB','2026-09-22')).toBe('closed')
  expect(calendarDay('JP-JGB','2026-12-25')).toBe('expected')
  expect(calendarDay('JP-JGB','2026-12-31')).toBe('closed')
  for (const invalid of ['2026-Q1','2025-02-29','2024-12','2021-12-31','2028-01-01']) {
    expect(calendarDay('US-UST',invalid)).toBe('unknown')
  }
  expect(calendarDay('EU-BONDS','2026-04-04')).toBe('closed')
  expect(dailyContinuity('US-UST',['2021-12-31','2022-01-03'])).toBe('observed_only')
  expect(dailyContinuity('US-UST',['2021-12-31','2022-01-04'])).toBe('incomplete_window')
})

it('2027 年跨年和年度排期按来源核算，下一年不沿用未核假期', () => {
  const days = Array.from({ length: 365 }, (_, i) => new Date(Date.UTC(2027,0,1+i)).toISOString().slice(0,10))
  for (const [family,total,prior] of [
    ['US-UST',249,'31'], ['US-TIPS',249,'31'], ['US-RRP',249,'31'], ['ECB-FX',258,'31'],
    ['EU-BONDS',253,'30'], ['IT-BONDS',256,'30'], ['JP-JGB',244,'30'],
  ] as const) {
    expect(days.filter(d => calendarDay(family,d) === 'expected')).toHaveLength(total)
    expect(days.filter(d => calendarDay(family,d) === 'unknown')).toEqual(
      family === 'US-RRP' ? ['2027-03-26','2027-06-18','2027-12-24'] : [])
    expect(dailyContinuity(family,['2026-12-' + prior,'2027-01-04'])).toBe('calendar_checked')
    expect(dailyContinuity(family,['2026-12-' + prior,'2027-01-05'])).toBe('incomplete_window')
    expect(calendarDay(family,'2028-01-01')).toBe('unknown')
  }
})

it('2027 年区分美债提前收盘、瑞典银行日、MTS 仅结算日与 TARGET 关闭日', () => {
  for (const f of ['US-UST','US-TIPS']) {
    for (const day of ['03-25','05-28','07-02','11-26','12-23','12-31']) {
      expect(calendarDay(f,'2027-' + day)).toBe('expected')
    }
    for (const day of ['03-26','06-18','07-05','12-24']) expect(calendarDay(f,'2027-' + day)).toBe('closed')
  }
  for (const day of ['2027-03-26','2027-03-29']) {
    for (const f of ['EU-BONDS','IT-BONDS','ECB-FX']) expect(calendarDay(f,day)).toBe('closed')
  }
  for (const day of ['2027-01-06','2027-05-06','2027-06-25']) {
    expect(calendarDay('EU-BONDS',day)).toBe('closed')
    for (const f of ['IT-BONDS','ECB-FX']) expect(calendarDay(f,day)).toBe('expected')
  }
  for (const day of ['2027-12-24','2027-12-31']) {
    for (const f of ['EU-BONDS','IT-BONDS']) expect(calendarDay(f,day)).toBe('closed')
    expect(calendarDay('ECB-FX',day)).toBe('expected')
  }
})

it('纽约联储未确认的特殊交易日既不补值也不判停做，仍检查相邻的已核操作日', () => {
  const {db} = fixture()
  const march = sessions(db,'US-RRP','2027-03','2027-04-01T12:00:00.000Z')!
  expect(march.unknown).toEqual(['2027-03-26'])
  expect(march.closed).not.toContain('2027-03-26')
  expect(march.expected).not.toContain('2027-03-26')
  expect(calendarDay('US-RRP','2027-07-05')).toBe('closed')
  expect(dailyContinuity('US-RRP',['2027-07-02','2027-07-06'])).toBe('calendar_checked')
  for (const dates of [['2027-03-25','2027-03-29'],['2027-03-25','2027-03-26','2027-03-29']]) {
    expect(dailyContinuity('US-RRP',dates)).toBe('observed_only')
  }
  expect(dailyContinuity('US-RRP',['2027-03-25','2027-03-30'])).toBe('incomplete_window')
  expect(dailyContinuity('US-RRP',['2027-03-25','2027-03-27','2027-03-29'])).toBe('incomplete_window')
})

it('校验各年日历合计与跨年营业日，无机器时区依赖', () => {
  for (const [family, totals] of [
    ['US-UST',[249,250,250,249,250]], ['US-TIPS',[249,250,250,249,250]],
    ['US-RRP',[249,249,250,249,249]], ['ECB-FX',[257,255,256,255,256]], ['JP-JGB',[244,246,245,243,242]],
  ] as const) {
    for (const [i,total] of totals.entries()) {
      let count = 0
      for (let t=Date.UTC(2022+i,0,1);t<Date.UTC(2023+i,0,1);t+=86400000) {
        if (calendarDay(family,new Date(t).toISOString().slice(0,10)) === 'expected') count++
      }
      expect(count).toBe(total)
    }
  }
  expect(jgbEarliest('2026-12-30')).toBe('2027-01-04T00:30:00.000Z')
  expect(jgbEarliest('2026-09-18')).toBe('2026-09-24T00:30:00.000Z')
  expect(jgbEarliest('2026-09-22')).toBeNull()
  expect(jgbEarliest('2021-12-29')).toBeNull()
})

it('日债遇补假或连休须等次一银行营业日 09:30，不倒填实际发布时间', async () => {
  const read = (d:string) => fetchJgb('2026-09', async () => new Response(
    'Interest Rate (September 2026),,(Unit : %)\nDate,10Y,30Y\n2026/9/'+d+',1,2',
    {headers:{'Content-Type':'text/csv'}},
  ))
  vi.useFakeTimers({toFake:['Date']}).setSystemTime('2026-09-24T00:29:59.999Z')
  await expect(read('18')).rejects.toThrow('check_manually')
  const now = '2026-09-24T00:30:00.000Z'
  vi.setSystemTime(now)
  expect(await read('18')).toMatchObject([{period:'2026-09-18',knownAt:now,releasedAt:null}])
  await expect(read('22')).rejects.toThrow('check_manually')
})

it('日线整日漏采不能用较早的观测补足，跨节假日可以连续，按可见截点重算', () => {
  const {db,add} = fixture()
  const id = 'us.ust.2y', end = '2026-07-06', earlier = '2026-12-27T00:00:00.000Z'
  add(id,'2026-07-01',1,'样本',earlier)
  add(id,end,2,'样本',earlier)
  add(id,'2026-07-02',3)
  expect(calculate(db,'trend.'+id,end,earlier,2)).toEqual({value:null,reason:'incomplete_window'})
  expect(calculate(db,'trend.'+id,end,asOf,2)).toMatchObject({value:-1,continuity:'calendar_checked',knownAt:asOf})
  expect(calculate(db,'percentile.'+id,end,asOf,2)).toMatchObject({value:50,continuity:'calendar_checked'})
  add(id,'2026-07-03',0)
  expect(calculate(db,'trend.'+id,end,asOf,3)).toEqual({value:null,reason:'incomplete_window'})
  expect(dailyContinuity('US-UST',['2026-07-01','2026-07-03','2026-07-06'])).toBe('incomplete_window')
})

it('未知日历仅按已见日期计数，周、月、季逐期核对，年初重置不生成伪趋势', () => {
  const {db,add} = fixture()
  for (const [id,a,b] of [['de.bond.10y','2023-04-06','2023-04-11'],['us.tga','2026-04-01','2026-04-15'],
    ['cn.cpi.yoy','2026-02','2026-04'],['jp.gdp.qoq','2026-Q1','2026-Q3'],['cn.afre.ytd','2025-Q4','2026-Q1']]) {
    add(id,a,10)
    add(id,b,11)
    const result = calculate(db,'trend.'+id,b,asOf,2)
    if (id === 'de.bond.10y') expect(result).toMatchObject({value:1,continuity:'observed_only'})
    else expect(result).toEqual({value:null,reason:id === 'cn.afre.ytd' ? 'cumulative_reset' : 'incomplete_window'})
  }
  add('us.tga','2026-04-08',11)
  expect(calculate(db,'percentile.us.tga','2026-04-15',asOf,3)).toMatchObject({value:100,continuity:'period_checked'})
})

it('中国物价 2026 换基与字典生效日均阻断跨口径窗口，同口径可查', () => {
  for (const id of ['cn.cpi.yoy','cn.core_cpi.yoy','cn.ppi.yoy']) {
    const {db,add} = fixture()
    for (const day of ['2025-12','2026-01','2026-02']) add(id,day,0)
    expect(calculate(db,'percentile.'+id,'2026-02',asOf,3)).toEqual({value:null,reason:'basis_mismatch'})
    expect(calculate(db,'percentile.'+id,'2026-02',asOf,2)).toMatchObject({value:100,continuity:'period_checked'})
    registerDictionary(db,[],[{...catalog.find(c => c.id === id)!,validFrom:'2026-03-01',unit:'点'}])
    add(id,'2026-03',1)
    expect(calculate(db,'trend.'+id,'2026-03',asOf,2)).toEqual({value:null,reason:'basis_mismatch'})
  }
})

it('Eurostat 的定义差异与断点仅影响自身，窗口可以从新段第一期起算', () => {
  const {db,add} = fixture()
  const id = 'de.gdp.qoq', metric = 'trend.'+id
  for (const [i,flag] of ['EA21=b、DE=p','EA21=p、DE=bp','EA21=d、DE=e','EA21=p、DE=d'].entries()) {
    add(id,'2026-Q'+(i+1),i,'namq_10_gdp，2026-Q'+(i+1)+'，'+flag+'，现行序列')
  }
  expect(calculate(db,metric,'2026-Q2',asOf,2)).toEqual({value:null,reason:'basis_mismatch'})
  expect(calculate(db,metric,'2026-Q3',asOf,2)).toMatchObject({value:1,continuity:'period_checked'})
  expect(calculate(db,metric,'2026-Q4',asOf,2)).toEqual({value:null,reason:'basis_mismatch'})
})

it('HICP 来源冲突只排除已知有问题的版本，从发现时刻起生效，修复后可重算', () => {
  const {db,add} = fixture()
  const id = 'ea.hicp.yoy', metric = 'trend.'+id, seen = '2026-12-28T09:17:14.119Z'
  add(id,'2026-06',2,'合成校验',seen)
  add(id,'2026-07',3,'合成校验',seen)
  expect(calculate(db,metric,'2026-07',seen,2)).toMatchObject({value:1})
  expect(calculate(db,metric,'2026-07','2026-12-28T10:00:00.000Z',2)).toEqual({value:null,reason:'source_conflict'})
  add(id,'2026-07',2.5,'合成修订',asOf,'current.v2')
  expect(calculate(db,metric,'2026-07',asOf,2)).toMatchObject({value:0.5,knownAt:asOf})
})

it('隔夜逆回购按中标额保存，另列结算差额，异常附注和不可能的短款拒绝整批', async () => {
  const day = '2026-09-21'
  const row = {operationDate:day,settlementDate:day,operationId:'RP 092126 26',
    auctionStatus:'Results',operationType:'Reverse Repo',operationMethod:'Fixed Rate',term:'Overnight',
    totalAmtAccepted:8000000,details:[{securityType:'Treasury',amtAccepted:8000000}]}
  const read = (note:unknown) => fetchRrp('2026-09',async () => Response.json({repo:{operations:[{...row,note}]}}))
  const known = 'The settled amount is $0.001 billion less than the trade amount due to unsettled trades'
  vi.useFakeTimers({toFake:['Date']}).setSystemTime(asOf)
  const [result] = await read(known)
  expect(result.observations[0].value).toBe(0.08)
  expect(result.locator).toContain('少 1000000 美元')
  for (const note of [known+' other','small value uncertain',null,known.replace('0.001','0.009'),known.replace('0.001','0'),
    known.replace('less','more'),known.replace('billion','million')]) await expect(read(note)).rejects.toThrow('check_manually')
})
