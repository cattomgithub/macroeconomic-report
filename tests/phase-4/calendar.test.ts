import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { recordForecast } from '../../server/data/store.ts'
import { openWriter } from '../../server/db.ts'
import {
  calendarHistory, dueChecks, listCalendar, syncCalendar, upsertCalendar, type CalendarInput,
} from '../../server/monitor/calendar.ts'

beforeEach(() => vi.stubGlobal('fetch', vi.fn(async () => { throw Error('unexpected_request') })))
afterEach(() => vi.unstubAllGlobals())

function database() {
  const dir = mkdtempSync(join(tmpdir(), 'macro-calendar-'))
  const path = join(dir, 'calendar.sqlite')
  let db = openWriter(path, 'replay')
  onTestFinished(() => {
    db.close()
    rmSync(dir, { force: true, recursive: true })
  })
  return {
    get db() { return db },
    restart() { db.close(); db = openWriter(path, 'replay') },
  }
}

const start = '2026-12-28T01:00:00.000Z'
const cpi: CalendarInput = {
  family: 'US-CPI', period: '2026-12', zone: 'America/New_York', date: '2027-01-13', time: '08:30',
  source: 'https://www.bls.gov/schedule/2027/01_sched.htm', observedAt: start,
}
const jan = '2027-01-13T13:30:00.000Z'

it('按发布地分别换算冬夏令时，拒绝不存在或重复的墙上时刻和错配的时区', () => {
  const { db } = database()
  expect(upsertCalendar(db,cpi).plannedAt).toBe(jan)
  expect(upsertCalendar(db,{ ...cpi, period: '2027-05', date: '2027-06-10' }).plannedAt)
    .toBe('2027-06-10T12:30:00.000Z')
  const ecb = { ...cpi, zone: 'Europe/Berlin', family: 'EA-RATES', time: '14:15' }
  for (const [period, hour] of [['2027-03-25','13'],['2027-04-20','12']]) {
    expect(upsertCalendar(db,{ ...ecb, period, date: period })).toMatchObject({
      plannedAt: period + 'T' + hour + ':15:00.000Z', feed: 'ecb-rates', target: period.slice(0,7),
    })
  }
  for (const [date, time] of [['2027-03-14','02:15'],['2027-11-07','01:15']]) {
    expect(() => upsertCalendar(db,{ ...cpi, date, time })).toThrow('ambiguous_or_missing_local_time')
  }
  expect(() => upsertCalendar(db,{ ...cpi, zone: 'Asia/Shanghai' })).toThrow('invalid_calendar_zone')
})

it('临时改期撤销旧计划，保留每次公告，按原截点读旧版，重启后补查而不回退', () => {
  const h = database()
  const changeAt = '2027-01-13T12:00:00.000Z'
  const change: CalendarInput = { ...cpi, observedAt: changeAt, status: 'rescheduled', date: '2027-01-15',
    source: 'https://www.bls.gov/schedule/2027/' }
  const first = upsertCalendar(h.db, cpi)
  const second = upsertCalendar(h.db, change)
  expect(second.version).toBe(2)
  expect(upsertCalendar(h.db, cpi)).toEqual(first)
  expect(upsertCalendar(h.db, { ...change, observedAt: jan })).toEqual(second)
  expect(listCalendar(h.db, '2027-01-13T11:59:59.999Z')).toEqual([first])
  expect(dueChecks(h.db,jan)).toEqual([])
  expect(dueChecks(h.db,second.plannedAt!)).toEqual([second])
  h.restart()
  const later = '2027-02-20T12:00:00.000Z'
  expect(dueChecks(h.db,later)).toEqual([second])
  const cancelled = upsertCalendar(h.db, { ...change, status: 'cancelled', observedAt: later })
  expect(cancelled).toMatchObject({ version: 3, checkAt: null })
  expect(dueChecks(h.db,later)).toEqual([])
  expect(calendarHistory(h.db,cpi.family,cpi.period,jan)).toEqual([first,second])
  expect(calendarHistory(h.db,cpi.family,cpi.period,later)).toEqual([first,second,cancelled])
  expect(() => upsertCalendar(h.db,{ ...change, time: '10:30' })).toThrow('conflicting_calendar_revision')
  expect(() => h.db.exec('DELETE FROM calendar_versions')).toThrow('immutable_calendar')
  expect(() => h.db.exec("UPDATE calendar_versions SET status='scheduled'")).toThrow('immutable_calendar')
})

it('只知道日期时不推断时刻，核查起点独立于发布时间，拒绝假日期和错误报告期', () => {
  const { db } = database()
  const dateOnly = upsertCalendar(db,{ ...cpi, time: null })
  expect(dateOnly).toMatchObject({ time: null, plannedAt: null, checkAt: null, precision: 'time_pending' })
  expect(dueChecks(db,jan)).toEqual([])
  const check = { ...cpi, observedAt: '2026-12-29T05:00:00.000Z', time: null, checkFrom: jan }
  expect(upsertCalendar(db,check)).toMatchObject({ plannedAt: null, checkAt: jan })
  expect(dueChecks(db,jan)).toHaveLength(1)
  for (const invalid of [{ date: '2027-02-29' },{ date: null },{ time: '25:31' },{ period: '2026-Q4' },
    { source: 'http://example.invalid' },{ source: 'https://example.invalid/?token=abc' },
    { family: 'NOT-A-COLLECTOR' },{ checkFrom: jan },{ ...check, checkFrom: '2027-01-13T03:00:00.000Z' }]) {
    expect(() => upsertCalendar(db, { ...cpi, ...invalid })).toThrow(/invalid_calendar/)
  }
  expect(() => upsertCalendar(db, { ...cpi, family: 'US-UST', period: '2026-12-25' })).toThrow('invalid_calendar_date')
})

it('导入真实改期、跨日和待定窗口，保持月度存量与季末累计分开，日历不充当原稿', () => {
  const { db } = database()
  const count = syncCalendar(db,start)
  expect(listCalendar(db,start)).toHaveLength(count)
  expect(syncCalendar(db,start)).toBe(0)
  expect(listCalendar(db,'2026-12-28T00:59:59.999Z')).toEqual([])
  const entries = listCalendar(db,start)
  const find = (family: string, period: string) => entries.find(r => r.family === family && r.period === period)
  expect(find('US-FED','2026-12-23')).toMatchObject({ status: 'holiday', date: '2026-12-28',
    time: '16:30', zone: 'America/New_York', checkAt: '2026-12-28T21:30:00.000Z', target: '2026-12' })
  expect(find('CN-PMI','2026-12')).toMatchObject({ origin: 'official', plannedAt: '2026-12-31T01:30:00.000Z' })
  expect(find('US-CPI','2026-12')).toMatchObject({ origin: 'official', plannedAt: jan })
  expect(find('JP-GDP','2026-Q4')).toMatchObject({ date: '2027-02-15', time: '08:50',
    plannedAt: '2027-02-14T23:50:00.000Z', target: '2026-Q4' })
  const firstCheck = '2027-01-08T10:15:00.000Z'
  for (const [period, feed] of [['2026-12','pbc'], ['2026-Q4','cn-afre-ytd']]) {
    expect(find('CN-AFRE',period)).toMatchObject({ origin: 'window', date: null, time: null, plannedAt: null,
      precision: 'date_pending', checkAt: firstCheck, feed, target: period })
  }
  expect(dueChecks(db,'2027-01-08T10:14:59.999Z').filter(r => r.family === 'CN-AFRE')).toEqual([])
  expect(dueChecks(db,firstCheck).filter(r => r.family === 'CN-AFRE')).toHaveLength(2)
  expect(db.prepare('SELECT * FROM releases').all()).toEqual([])
  expect(db.prepare('SELECT * FROM jobs').all()).toEqual([])
  expect(fetch).not.toHaveBeenCalled()
})

it('二月确证的 BLS 改期和跨月 PMI 沿用统计月，节假日后的调度不猜测下一年度日程', () => {
  const { db } = database()
  const at = '2026-02-01T12:00:00.000Z'
  syncCalendar(db,at)
  const entries = listCalendar(db,at)
  const find = (family: string, period: string) => entries.find(r => r.family === family && r.period === period)
  expect(find('US-NFP','2026-01')).toMatchObject({ status: 'rescheduled', date: '2026-02-11', target: '2026-01' })
  expect(find('US-CPI','2026-01')).toMatchObject({ status: 'rescheduled', date: '2026-02-13', target: '2026-01' })
  expect(find('CN-PMI','2026-02')).toMatchObject({ status: 'rescheduled', date: '2026-03-04', target: '2026-02' })
  expect(find('CN-PMI','2027-01')).toBeUndefined()
  expect(find('US-CPI','2027-12')).toBeUndefined()
  expect(dueChecks(db,'2026-02-06T13:30:00.000Z').some(r => r.family === 'US-NFP')).toBe(false)
})

it('导入三阶段 Wind 空预期回执与有值的计划时刻，忽略未来和冲突，取消优先于自动日历', () => {
  const h = database()
  const { db } = h
  initializeCatalog(db)
  db.prepare('INSERT INTO events VALUES (?,?)').run(cpi.family,cpi.period)
  const capture = '2026-12-28T10:00:00.000Z'
  db.prepare(`INSERT INTO forecast_receipts (family,period,indicator_id,source_id,series,planned_at,captured_at,status)
    VALUES ('US-CPI','2026-12','us.cpi.mom','wind','G0000032',?,?,'empty')`).run(jan,capture)
  const base = { period: '2026-12', kind: 'vendor' as const, sourceId: 'wind', capturedAt: capture,
    surveyCutoff: null, details: {}, value: 1234.5 }
  recordForecast(db,{ ...base, family: 'US-NFP', series: 'G0000070', indicatorId: 'us.payrolls.change',
    plannedAt: '2027-01-08T13:30:00.000Z' })
  recordForecast(db,{ ...base, family: 'CN-PMI', series: 'M0017126', indicatorId: 'cn.pmi.manufacturing',
    plannedAt: '2026-12-31T00:30:00.000Z' })
  syncCalendar(db,start)
  expect(listCalendar(db,start).some(r => r.origin === 'wind')).toBe(false)
  expect(syncCalendar(db,capture)).toBe(2)
  const rows = listCalendar(db,capture)
  expect(rows.filter(r => r.origin === 'wind').map(r => r.family)).toEqual(['US-NFP','US-CPI'])
  expect(rows.find(r => r.origin === 'wind')?.attribution).toContain('Wind Alice')
  expect(rows.find(r => r.family === 'CN-PMI')).toMatchObject({ origin: 'official', plannedAt: '2026-12-31T01:30:00.000Z' })
  expect(JSON.stringify(rows)).not.toContain('1234.5')
  const conflict = '2026-12-28T11:00:00.000Z'
  db.prepare(`INSERT INTO forecast_receipts (family,period,indicator_id,source_id,series,planned_at,captured_at,status)
    VALUES ('US-CPI','2026-12','us.cpi.mom','wind','G0000032',?,?,'conflict')`).run(jan,conflict)
  expect(syncCalendar(db,conflict)).toBe(1)
  expect(calendarHistory(db,cpi.family,cpi.period,conflict).map(r => r.origin)).toEqual(['official','wind','official'])
  upsertCalendar(db,{ ...cpi, status: 'cancelled', observedAt: '2026-12-28T17:00:00.000Z' })
  h.restart()
  syncCalendar(h.db,jan)
  expect(listCalendar(h.db,jan).find(r => r.family === 'US-CPI' && r.period === '2026-12'))
    .toMatchObject({ status: 'cancelled', origin: 'manual', checkAt: null })
  expect(dueChecks(h.db,jan).some(r => r.family === 'US-CPI')).toBe(false)
})
