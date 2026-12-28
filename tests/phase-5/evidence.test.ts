import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { captureSurvey } from '../../server/collection/previews.ts'
import { releases } from '../../server/data/fixtures.ts'
import { recordRelease } from '../../server/data/store.ts'
import { openWriter, transaction } from '../../server/db.ts'
import { claim, enqueue } from '../../server/jobs.ts'
import { upsertCalendar } from '../../server/monitor/calendar.ts'
import { listEditions, publishDue } from '../../server/monitor/editions.ts'
import { postFlash, processInputs } from '../../server/monitor/flashes.ts'
import { saveDraft, saveReview, type Report } from '../../server/reports.ts'
import { buildEvidence } from '../../server/research/evidence.ts'
import { prepareTrial, slots, verified } from '../../server/research/trial.ts'

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'macro-evidence-'))
  const db = openWriter(join(dir, 'test.sqlite'), 'replay')
  onTestFinished(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  prepareTrial(db)
  const task = (kind: Report['kind']) => listEditions(db, slots[kind]).find(e => e.report.kind === kind)!
  return { db, task, snapshot: (kind: Report['kind']) => buildEvidence(db, task(kind)) }
}

it('按本次快讯的任务和截点核验，后到更正不能改写旧版，租约和商业数据不进入研究包', () => {
  const { db, task, snapshot } = fixture()
  const work = { ...task('event'), lease: { token: 'secret' } }
  const first = buildEvidence(db, work)
  expect(first.facts).toHaveLength(4)
  expect(first.facts.every(f => f.family === 'US-CPI' && f.knownAt < verified && f.source === 'BLS')).toBe(true)
  expect(JSON.stringify(first)).not.toContain('secret')
  expect(() => buildEvidence(db, { ...work, version: 2 })).toThrow('invalid_flash_evidence')
  const cpi = releases.find(r => r.family === 'US-CPI')!
  const at = '2026-04-10T13:00:00.000Z'
  recordRelease(db, { ...cpi, vintage: 'correction', firstSeenAt: at, knownAt: at,
    observations: cpi.observations.map(o => ({ ...o, value: o.value + 1 })) })
  transaction(db, () => processInputs(db, at, verified.slice(0,10) + 'T00:00:00.000Z'))
  expect(snapshot('event')).toEqual(first)
  expect(snapshot('daily').facts.find(f => f.indicator === 'us.cpi.mom')).toMatchObject({ value: 1.9, vintage: 'correction' })
})

it('周一覆盖周末，区分交易日及统计版本，排除商业收盘、迟到排期与未来实际值', () => {
  const { db, snapshot } = fixture()
  const price = '2026-04-10'
  recordRelease(db, { family: 'CN-INDICES', period: price, vintage: 'daily', sourceId: 'fuyao',
    url: 'https://fuyao.aicubes.cn/', locator: 'private quotes', zone: 'Asia/Shanghai',
    plannedAt: null, releasedAt: null, firstSeenAt: verified, knownAt: verified, timeBasis: 'retrieval',
    observations: [{ indicatorId: 'equity.sse', period: price, value: 123456, previous: null, before: null }] })
  const entry = { family: 'CN-AFRE', period: '2026-Q1', zone: 'Asia/Shanghai',
    date: '2026-04-13', source: 'https://www.pbc.gov.cn/', time: '17:00', observedAt: '2026-04-11T00:00:00.000Z' }
  upsertCalendar(db, entry)
  upsertCalendar(db, { ...entry, status: 'cancelled', observedAt: '2026-04-13T00:01:00.000Z' })
  const daily = snapshot('daily')
  expect(daily.calendar).toContainEqual(expect.objectContaining({ family: 'CN-AFRE', plannedAt: '2026-04-13T09:00:00.000Z' }))
  expect(daily.facts.every(f => f.knownAt > daily.task.startsAt! && f.knownAt <= daily.task.cutoff)).toBe(true)
  expect(daily.facts.filter(f => f.dimension === '跨资产').every(f => f.period === price)).toBe(true)
  expect(daily.facts.some(f => f.family === 'US-CPI')).toBe(true)
  expect(JSON.stringify(daily)).not.toMatch(/private quotes|123456|fuyao|14\.83/)
  const quarter = snapshot('quarterly')
  expect(quarter.facts.find(f => f.indicator === 'cn.afre.stock')).toMatchObject({ period: '2026-03', releasePeriod: '2026-Q1' })
  expect(quarter.facts.filter(f => f.family === 'EA-HICP')).toHaveLength(1)
  expect(quarter.facts.some(f => f.family === 'JP-GDP')).toBe(false)
  expect(quarter.calendar).toContainEqual(expect.objectContaining({ family: 'JP-GDP', period: '2026-Q1' }))
  expect(quarter.calendar.filter(c => c.family === 'CN-AFRE').map(c => c.period)).not.toContain('2026-Q1')
  expect(quarter.gaps.join('')).toMatch(/日本.*增长景气/)
})

it('周报只见截点前审定且未暂停的事件版本，保留当时观点', () => {
  const { db, task, snapshot } = fixture()
  const { report, cutoff, jobKey } = task('event')
  const observations = [snapshot('event').facts[0].id]
  const now = Date.parse(verified)
  const lease = (key: string) => claim(db, key, { worker: 'test', leaseMs: 60_000, now })!
  const draftId = saveDraft(db, lease(jobKey), { report, cutoff, createdAt: verified, author: 'test-writer',
    title: '回放', changes: '', parts: [
      { kind: 'summary', content: '点评', observations }, { kind: 'body', content: '正文', observations },
      { kind: 'allocation', content: '暂不判断', observations },
    ] })
  expect(snapshot('weekly').history).toHaveLength(0)
  enqueue(db, { kind: 'review', key: 'check', now })
  saveReview(db, lease('check'), { draftId, reviewedAt: verified, reviewer: 'test-review', verdict: 'approved', findings: '' })
  expect(snapshot('weekly').history).toHaveLength(0)
  publishDue(db, slots.weekly)
  expect(snapshot('weekly').history).toMatchObject([{ id: report.id, version: 1, summary: '点评', allocations: ['暂不判断'] }])
  expect(snapshot('event').history).toHaveLength(0)
  const cpi = releases.find(r => r.family === 'US-CPI')!
  recordRelease(db, { ...cpi, vintage: 'correction', firstSeenAt: slots.daily, knownAt: slots.daily,
    observations: cpi.observations.map(o => ({ ...o, value: o.value + 1 })) })
  transaction(db, () => processInputs(db, slots.daily, verified))
  expect(snapshot('daily').history).toHaveLength(0)
  expect(snapshot('weekly').history).toHaveLength(1)
})

it('无数值公告只用绑定原文，不将线索和其他发布的数值作为证据', () => {
  const { db } = fixture()
  const family = 'NEWS-FED-SWAPS'
  const period = '2023-03-19'
  const at = period + 'T21:17:00.000Z'
  const url = 'https://www.federalreserve.gov/newsevents/pressreleases/monetary20230319a.htm'
  transaction(db, () => {
    db.prepare('INSERT INTO events VALUES(?,?)').run(family, period)
    const { lastInsertRowid } = db.prepare(`INSERT INTO incident_evidence (family,period,kind,url,observed_at)
      VALUES (?,?,'original',?,?)`).run(family, period, url, at)
    postFlash(db, { family, period, level: 'S', firstSeenAt: at, releasedAt: null, verifiedAt: at,
      incidentId: Number(lastInsertRowid), content: { title: '公告', source: '美联储', impact: '美元互换', url, private: 'secret' } })
  })
  const e = buildEvidence(db, listEditions(db, at)[0])
  expect(e.facts).toEqual([])
  expect(e.announcement).toMatchObject({ url, title: '公告', impact: '美元互换', releasedAt: null })
  expect(JSON.stringify(e)).not.toContain('secret')
})

it('有效调查回执只传可用性，调查数值、链接、组织与预期差均不转发', () => {
  const { db, snapshot } = fixture()
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime('2026-04-10T11:30:00.000Z')
  onTestFinished(() => { vi.useRealTimers() })
  captureSurvey(db, {
    organization: '测试调查机构', url: 'https://example.invalid/poll', indicatorId: 'us.cpi.mom', period: '2026-03',
    basis: '季调环比', unit: '%', value: 0.1234567, statistic: 'median', surveyCutoff: '2026-04-09T04:00:00.000Z',
    publishedAt: '2026-04-10T04:00:00.000Z', plannedAt: '2026-04-10T12:30:00.000Z',
  })
  const daily = snapshot('daily')
  expect(daily.facts.find(f => f.indicator === 'us.cpi.mom')?.consensusStatus).toBe('survey_not_forwarded')
  expect(JSON.stringify(daily)).not.toMatch(/测试调查机构|example\.invalid|1234567|7765433/)
})

it('月报复盘只用紧邻的上期已发布观点，不用缺期前的旧判断代替', () => {
  const { db, task, snapshot } = fixture()
  const { report, cutoff, jobKey, targetAt } = task('monthly')
  const observations = [snapshot('monthly').facts[0].id]
  const now = Date.parse(cutoff)
  const lease = (key: string) => claim(db, key, { worker: 'test', leaseMs: 60_000, now })!
  const draftId = saveDraft(db, lease(jobKey), { report, cutoff, createdAt: cutoff, author: 'test-writer',
    title: '回放', changes: '', parts: [
      { kind: 'summary', content: '上月观点', observations }, { kind: 'body', content: '正文', observations },
      { kind: 'allocation', content: '暂不判断', observations },
    ] })
  enqueue(db, { kind: 'review', key: 'check', now })
  saveReview(db, lease('check'), { draftId, reviewedAt: cutoff, reviewer: 'test-review', verdict: 'approved', findings: '' })
  publishDue(db, targetAt)
  function lookback(period: string, next: string) {
    return buildEvidence(db, { ...task('monthly'), report: { ...report, period, id: 'monthly-' + period },
      startsAt: period + '-01T00:00:00.000Z', cutoff: next + '-19T22:00:00.000Z' }).history
  }
  expect(lookback('2026-04', '2026-05')).toMatchObject([{ period: '2026-03', summary: '上月观点', cutoff }])
  expect(lookback('2026-05', '2026-06')).toHaveLength(0)
})
