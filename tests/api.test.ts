import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { buildApi } from '../server/api.ts'
import { openWriter } from '../server/db.ts'
import { replay } from '../server/replay.ts'
import { claim, enqueue, fail } from '../server/jobs.ts'
import { publish, saveDraft, saveReview } from '../server/reports.ts'
import { observationAt } from '../server/data/store.ts'

function scenario() {
  const dir = mkdtempSync(join(tmpdir(), 'macro-api-'))
  const path = join(dir, 'replay.sqlite')
  const db = openWriter(path, 'replay')
  const app = buildApi(path)
  onTestFinished(async () => {
    await app.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { db, app, get: (url: string) => app.inject({ url }) }
}

const hicp = '/api/reports/EA-HICP-2026-03'
const cpi = '/api/reports/US-CPI-2026-03'
const old = '2026-04-16T09:01:20Z'
const latest = '2026-04-16T09:01:21Z'

it('按发布时点读整版，指定旧版仍绑定首发数据和原稿，退修内容不可读', async () => {
  const { db, get } = scenario()
  expect((await get('/api/reports')).json()).toEqual({ dataset: 'replay', reports: [] })
  replay(db)
  const first = await get(hicp + '?asOf=' + old)
  expect(first.headers['x-report-dataset']).toBe('replay')
  expect(first.json().report).toMatchObject({ version: 1, cutoff: '2026-03-31T09:00:00.000Z' })
  expect(first.json().report.parts.map((p: { kind: string }) => p.kind)).toEqual(['summary','body','chart','allocation'])
  for (const part of first.json().report.parts) {
    expect(part.evidence).toMatchObject([{ value: 2.5, source: 'Eurostat', url: expect.stringContaining('31032026') }])
  }
  expect((await get(hicp + '?version=2&asOf=' + old)).statusCode).toBe(404)
  expect((await get(hicp + '?version=1')).json()).toEqual(first.json())
  const second = await get(hicp + '?asOf=' + latest)
  expect(second.json().report.version).toBe(2)
  expect(second.json().report.parts[2].evidence).toMatchObject([{ value: 2.5 }, { value: 2.6, before: 2.5 }])
  expect(second.payload).not.toMatch(/退修样本|findings|job_key|draftId/)
  expect((await get(hicp + '?version=3')).statusCode).toBe(404)
  const list = (await get('/api/reports?asOf=' + old)).json().reports
  expect(list).toHaveLength(2)
  expect(list.find((r: { id: string }) => r.id.startsWith('EA-')).version).toBe(1)
})

it('独立连接在模拟生成、审阅超时、发布未提交和回滚期间均读取上一版', async () => {
  const { db, get } = scenario()
  replay(db)
  const url = cpi + '?asOf=2026-04-11T14:00:00Z'
  const saved = (await get(url)).json()
  expect(saved.report.version).toBe(1)
  const cutoff = '2026-04-11T12:30:00.000Z'
  const now = Date.parse(cutoff)
  const iso = (ms: number) => new Date(now + ms).toISOString()
  const worker = { worker: 'fixture', now, leaseMs: 60_000 }
  enqueue(db, { key: 'revise', kind: 'draft', now })
  const lease = claim(db, 'revise', worker)!
  expect(db.isTransaction).toBe(false)
  expect((await get(url)).json()).toEqual(saved)
  const observations = [observationAt(db, 'us.cpi.mom', '2026-03', cutoff)!.observation.id]
  const draftId = saveDraft(db, lease, {
    report: { id: 'US-CPI-2026-03', period: '2026-03', kind: 'event', eventFamily: 'US-CPI' },
    title: '模拟修订稿', author: 'writer', changes: '全版更新', cutoff, createdAt: iso(10),
    parts: [
      { kind: 'summary', content: '新摘要', observations },
      { kind: 'body', content: '新正文', observations },
    ],
  })
  enqueue(db, { key: 'check', kind: 'review', now })
  const review = claim(db, 'check', { ...worker, now: now + 11, leaseMs: 3_600_000 })!
  fail(db, review, { code: 'timeout', retryable: true, now: now + 1_860_000 })
  expect((await get('/api/jobs/check')).json().job).toMatchObject({ state: 'retryable', errorCode: 'timeout' })
  expect((await get(url)).json()).toEqual(saved)
  const retry = claim(db, 'check', { ...worker, now: now + 1_861_000 })!
  expect((await get('/api/jobs/check')).payload).not.toMatch(/token|worker|fixture/)
  saveReview(db, retry, { draftId, reviewer: 'reviewer', reviewedAt: iso(1_862_000), verdict: 'approved', findings: '' })
  expect((await get(url)).json()).toEqual(saved)
  db.exec('BEGIN IMMEDIATE')
  publish(db, draftId, iso(1_863_000))
  expect((await get(url)).json()).toEqual(saved)
  db.exec('ROLLBACK')
  expect((await get(url)).json()).toEqual(saved)
  publish(db, draftId, iso(1_864_000))
  expect((await get(url)).json().report).toMatchObject({
    version: 2, title: '模拟修订稿', parts: [{ content: '新摘要' }, { content: '新正文' }],
  })
  expect((await get(url + '&version=1')).json()).toEqual(saved)
})

it('按可知时点读事实和来源，未发布的预测只返回出处与采集时间', async () => {
  const { db, get } = scenario()
  replay(db)
  const path = '/api/observations/ea.hicp.yoy?period=2026-03&asOf='
  expect((await get(path + '2026-03-31T08:59:59Z')).statusCode).toBe(404)
  expect((await get(path + '2026-04-16T08:59:59.999Z')).json().observation.value).toBe(2.5)
  expect((await get(path + '2026-04-16T09:00:00Z')).json().observation.value).toBe(2.6)
  expect((await get('/api/indicators')).json().indicators).toHaveLength(11)
  const event = '/api/events/CN-PMI/2026-12?asOf='
  expect((await get(event + '2026-12-27T17:50:00Z')).statusCode).toBe(404)
  const response = await get(event + '2026-12-28T00:00:00Z')
  expect(response.json().releases).toEqual([])
  expect(response.json().forecasts).toHaveLength(3)
  expect(response.payload).not.toMatch(/value|details|49\.45/)
})

it('拒绝写操作、无效日期、无效版本和重复参数，出错不回传内部细节', async () => {
  const { app, get } = scenario()
  for (const url of [hicp + '?version=0', hicp + '?version=1&version=2', '/api/observations/x',
    '/api/events/x/2026-13', '/api/reports?asOf=2026-02-30T12:00:00Z', hicp + '?asOf=2026-04-11']) {
    expect((await get(url)).statusCode).toBe(400)
  }
  expect((await app.inject({ method: 'POST', url: '/api/reports' })).statusCode).toBe(404)
  expect((await get('/api/jobs/unknown')).json()).toEqual({ error: 'not_found' })
})
