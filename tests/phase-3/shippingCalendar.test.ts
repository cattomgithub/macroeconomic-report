import { expect, it } from 'vitest'
import { shippingCalendar } from '../../server/collection/commercial/shippingCalendar.ts'

const cutoff = '2026-12-28T08:39:26.000Z'
const all = (day: string) => shippingCalendar(day,cutoff)
const byMetric = (day: string, metric: string) => all(day).find(e => e.metric === metric)!
const scfi = (day: string) => byMetric(day,'shipping.scfi')
const bdi = (day: string) => byMetric(day,'shipping.bdi')

it('按本机可知截点显示日历，未知年份和未复核的历史截点没有后见证据', () => {
  for (const entries of [shippingCalendar('2026-12-17','2026-12-28T08:39:25.999Z'),
    shippingCalendar('2026-12-31','2026-11-23T16:00:00.000Z'),all('2025-12-31'),all('2028-01-07')]) {
    expect(entries).toHaveLength(3)
    for (const entry of entries) expect(entry).toEqual({ day:entry.day, metric:entry.metric, status:'unknown' })
  }
  expect(scfi('2026-12-18')).toMatchObject({ status:'scheduled', verifiedAt:cutoff, noticeDate:'2025-12-05' })
})

it('SCFI 元旦调期跨过年度，前后两次相隔六日，停发周及其他调期不重复', () => {
  expect(scfi('2026-12-25').status).toBe('scheduled')
  expect(scfi('2026-12-31')).toMatchObject({ status:'scheduled', noticeDate:'2026-11-24', movedFrom:'2027-01-01' })
  expect(scfi('2027-01-01')).toMatchObject({ status:'not_scheduled', movedTo:'2026-12-31' })
  expect(scfi('2027-01-08').status).toBe('scheduled')
  expect(scfi('2026-09-30')).toMatchObject({ status:'scheduled', movedFrom:'2026-10-02' })
  expect(scfi('2027-02-04')).toMatchObject({ status:'scheduled', movedFrom:'2027-02-05' })
  for (const d of ['2026-01-02','2026-02-20','2026-10-02','2027-02-12','2027-10-01']) {
    expect(scfi(d).status).toBe('not_scheduled')
  }
})

it('BDI 按干散货公告判定，不采用油轮、亚洲或上海的节假日', () => {
  for (const d of ['2026-02-17','2026-05-01','2026-07-03','2026-12-24','2027-12-24']) {
    expect(bdi(d).status).toBe('scheduled')
  }
  for (const d of ['2026-04-06','2026-05-04','2026-12-19','2026-12-25','2026-12-31',
    '2027-03-26','2027-05-31','2027-08-30','2027-12-30']) {
    expect(bdi(d).status).toBe('not_scheduled')
  }
})

it('逐月校验公告中的 SCFI 次数，并按两年工作日和假期复核 BDI 年度合计', () => {
  for (const year of [2026,2027]) {
    const counts = Array<number>(12).fill(0)
    let dry = 0
    for (let t=Date.UTC(year,0,1); t<Date.UTC(year+1,0,1); t+=86400000) {
      const day = new Date(t).toISOString().slice(0,10)
      if (scfi(day).status === 'scheduled') counts[Number(day.slice(5,7))-1]++
      if (bdi(day).status === 'scheduled') dry++
    }
    // The January 2027 shift into December 2026 yields identical monthly counts.
    expect(counts).toEqual([4,3,4,5,4,4,5,4,5,4,4,5])
    expect(dry).toBe(250)
  }
})

it('Drewry 当期评估日期不代表固定周历、已知发布时分或取得样本', () => {
  expect(byMetric('2026-12-17','shipping.wci')).toEqual({ day:'2026-12-17', metric:'shipping.wci',
    status:'unknown', assessmentConfirmed:true, verifiedAt:cutoff })
  for (const day of ['2026-12-10','2026-12-24','2026-12-31']) {
    expect(byMetric(day,'shipping.wci')).toEqual({day,metric:'shipping.wci',status:'unknown'})
  }
})

it('仅接受有效公历日和带毫秒的 UTC 截点', () => {
  for (const d of ['2026-12','2026-Q1','2026-02-29','2026-11-31','2026-00-01']) {
    expect(() => all(d)).toThrow('invalid_market_day')
  }
  expect(() => shippingCalendar('2026-12-31','2026-12-28T16:40:00+08:00')).toThrow('invalid_utc_instant')
})
