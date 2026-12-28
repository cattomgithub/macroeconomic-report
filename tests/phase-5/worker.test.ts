import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { buildApi } from '../../server/api.ts'
import { openWriter, transaction } from '../../server/db.ts'
import { listEditions, publishDue } from '../../server/monitor/editions.ts'
import { eventProgress, processInputs } from '../../server/monitor/flashes.ts'
import { releases } from '../../server/data/fixtures.ts'
import { recordRelease } from '../../server/data/store.ts'
import { listReports, readReport } from '../../server/reports.ts'
import { audit } from '../../server/research/audit.ts'
import { prepareTrial, verified } from '../../server/research/trial.ts'
import type { Model, Evidence } from '../../server/research/types.ts'
import { workOnce } from '../../server/research/worker.ts'
import { sampleDraft, sampleReview } from './sample.ts'

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'macro-review-'))
  const path = join(dir, 'replay.sqlite')
  const db = openWriter(path, 'replay')
  onTestFinished(() => { db.close(); rmSync(dir, { recursive: true, force: true }) })
  prepareTrial(db)
  let time = Date.parse(verified)
  const now = () => time
  const tick = (ms: number) => { time += ms }
  const iso = () => new Date(time).toISOString()
  const run = (model: Model, signal?: AbortSignal) => workOnce(db, { now, model }, signal)
  const event = () => eventProgress(db, 'US-CPI', '2026-03', iso())
  return { db, path, event, run, tick, iso }
}
const data = (prompt: string): Evidence => JSON.parse(prompt.split('\n').at(-1)!).evidence
const ok: Model = async (role, prompt) => role === 'writer' ? sampleDraft(data(prompt)) : sampleReview('approved')

it('isolates parallel replay clocks, publishes five approved reports once, and protects against early reads', async () => {
  const {db, path} = fixture()
  const issues = listEditions(db, '2026-05-01T00:00:00.000Z').reverse()
  const results = await Promise.all(issues.map(t => workOnce(db, {
    now: () => Date.parse(t.cutoff) + 10, model: ok, key: t.jobKey,
  })))
  expect(results.map(r => r?.result)).toEqual(Array(5).fill('approved'))
  expect(listReports(db)).toHaveLength(1)
  for (const t of issues.slice(1)) {
    expect(readReport(db, t.report.id)).toBeNull()
    expect(publishDue(db,t.targetAt)).toBe(1)
    expect(publishDue(db,t.targetAt)).toBe(0)
  }
  const app = buildApi(path)
  try {
    for (const t of issues) {
      const url = '/api/reports/' + t.report.id
      expect((await app.inject(url+'?asOf='+t.cutoff)).statusCode).toBe(404)
      const response = await app.inject(url)
      expect(response.json().report).toMatchObject({ version: 1, cutoff: t.cutoff })
      expect(response.body).not.toMatch(/findings|模拟审阅通过|research_packets|"lease"/)
      expect(response.json().report.parts.every((p: {evidence: unknown[]}) => p.evidence.length)).toBe(true)
    }
  } finally { await app.close() }
})

it('revises against one frozen packet, keeps independent findings and measures slow finalization', async () => {
  const {db, run, event, tick, iso} = fixture()
  const packets: Evidence[] = []
  const phases: string[] = []
  const result = await run(async (role, prompt) => {
    expect(db.isTransaction).toBe(false)
    phases.push(event().status)
    expect(event().analysis).toBeNull()
    packets.push(data(prompt))
    if (packets.length > 2) expect(prompt).toContain('请核查数字')
    tick(480_000)
    return role === 'writer' ? sampleDraft(data(prompt)) : sampleReview(packets.length === 2 ? 'revise' : 'approved')
  })
  expect(result?.result).toBe('approved')
  expect(phases).toEqual(['writing','reviewing','revising','reviewing'])
  expect(packets).toEqual(Array(4).fill(packets[0]))
  expect(event().analysis).toMatchObject({version: 1})
  const { reports,over30Minutes } = audit(db, iso())
  expect(reports[0].calls.map(c => c.outcome)).toEqual(['written','revise','written','approved'])
  expect(over30Minutes[0]).toMatchObject({ elapsedMs: 1_920_000, delayReasons: expect.arrayContaining(['revision']) })
  expect(() => db.exec('DELETE FROM research_packets')).toThrow('immutable_packet')
  expect(() => db.exec('DELETE FROM research_results')).toThrow('immutable_result')
  expect(await run(ok)).toBeNull()
})

it.each(['cli_timeout','cli_unavailable','review_format'])('preserves flash and resumes only the missing review after %s', async error => {
  const { db, run, event, tick, iso } = fixture()
  const first = await run(async (role, prompt) => {
    if (role === 'writer') return sampleDraft(data(prompt))
    tick(1_860_000)
    if (error === 'review_format') return '{"verdict":"approved"}'
    throw Error(error)
  })
  expect(first?.result).toBe(error)
  expect(event()).toMatchObject({ status: 'retryable', analysis: null, flash: { version: 1 } })
  expect(audit(db,iso()).over30Minutes[0].delayReasons).toContain(error)
  expect(listReports(db)).toHaveLength(0)
  const second = await run(async role => {
    expect(role).toBe('reviewer')
    return sampleReview('approved')
  })
  expect(second?.result).toBe('approved')
  expect(event().analysis).toMatchObject({version: 1})
  expect(audit(db,iso()).reports[0].calls).toHaveLength(3)
})

it.each([['必然持续','overconfident'],['增加十个基点','unsupported_unit'],['声称“改善”','unsupported_quote']])(
  'persists a correction request for %s without submitting invalid text for review', async (text, code) => {
    const {db,run,iso} = fixture()
    let count = 0
    await run(async (role,prompt) => {
      if (!count++) return sampleDraft(data(prompt)).replace('回放样稿', text)
      expect(prompt).toContain(code)
      return ok(role,prompt)
    })
    expect(audit(db,iso()).reports[0].calls.map(c=>c.outcome)).toEqual(['invalid','written','approved'])
  })

it('does not publish when the revision also fails, or on terminal review rejection', async () => {
  const {db,run,iso,event} = fixture()
  expect((await run(async () => '{'))?.result).toBe('draft_format')
  expect(audit(db,iso()).reports[0].calls).toHaveLength(2)
  expect(event().analysis).toBeNull()
  const other = fixture()
  expect((await other.run(async (role,prompt) => role === 'writer' ? sampleDraft(data(prompt))
    : sampleReview('blocked')))?.result).toBe('blocked')
  expect(other.event()).toMatchObject({ status: 'blocked', analysis: null })
})

it('discards late approval for a superseded flash and never exposes the old draft', async () => {
  const {db,run,iso,event,tick} = fixture()
  const result = await run(async (role, prompt) => {
    if (role === 'reviewer') {
      tick(1000)
      const cpi = releases.find(r=>r.family === 'US-CPI')!
      recordRelease(db, { ...cpi, vintage: 'correction', firstSeenAt: iso(), knownAt: iso(),
        observations: cpi.observations.map(o => ({ ...o, value: o.value + 1 })) })
      transaction(db, () => processInputs(db,iso(),verified))
    }
    return ok(role,prompt)
  })
  expect(result?.result).toBe('superseded_research')
  expect(event()).toMatchObject({ flash: {version: 2}, analysis: null, status: 'queued' })
  expect(listReports(db)).toEqual([])
})

it('yields between calls for shutdown and refuses a mocked live model', async () => {
  const {run,db,path} = fixture()
  const stop = new AbortController()
  const first = await run(async (role,prompt) => { stop.abort(); return ok(role,prompt) },stop.signal)
  expect(first?.result).toBe('worker_stopped')
  expect((await run(ok))?.result).toBe('approved')
  await expect(workOnce(db)).rejects.toThrow('wrong_research_mode')
  const live = openWriter(path+'.live')
  try {
    await expect(workOnce(live, { now: Date.now, model: ok })).rejects.toThrow('wrong_research_mode')
    expect(()=>prepareTrial(live)).toThrow('replay_database_required')
  } finally { live.close() }
})

it('pins the release URL and the verification window without using the publication target as a market timestamp', async () => {
  const {run,event} = fixture()
  await run(ok)
  const result = JSON.stringify(event().analysis?.parts.at(-1))
  expect(result).toContain('相隔 47 秒')
  expect(result).toContain('不计入观察窗口')
  expect(result).toContain('https://www.bls.gov/news.release/archives/cpi_04102026.htm')
})

it('treats archival input discovered in the report window as background only', async () => {
  const {db} = fixture()
  const cpi = releases.find(r=>r.family==='US-CPI')!
  const knownAt = '2026-04-13T06:00:00.000Z'
  recordRelease(db, {...cpi, vintage:'correction', firstSeenAt:knownAt, knownAt})
  const now = Date.parse('2026-04-13T22:00:00.000Z')
  const {scheduleEditions} = await import('../../server/monitor/editions.ts')
  const {buildEvidence} = await import('../../server/research/evidence.ts')
  scheduleEditions(db,new Date(now).toISOString(),new Date(now).toISOString())
  const next = listEditions(db,new Date(now).toISOString())[0]
  const facts = buildEvidence(db,next).facts.filter(f=>f.family==='US-CPI')
  expect(facts).toHaveLength(4)
  expect(facts.every(f=>f.timing==='background')).toBe(true)
})

it('holds an approved scheduled edition if a source conflict arrives before its publication slot', async () => {
  const {db} = fixture()
  const t = listEditions(db,'2026-04-12T22:01:00.000Z').find(t=>t.report.kind==='daily')!
  expect((await workOnce(db,{ key: t.jobKey, now: () => Date.parse(t.cutoff)+100, model: ok }))?.result).toBe('approved')
  const when = new Date(Date.parse(t.cutoff)+200).toISOString()
  const cpi = releases.find(r=>r.family==='US-CPI')!
  const releaseId = recordRelease(db, {...cpi, vintage:'correction', firstSeenAt:when, knownAt:when})
  db.prepare("INSERT INTO monitor_decisions VALUES(?,?,NULL,'rejected','source_conflict','[]')").run(releaseId,when)
  expect(listEditions(db,t.targetAt,t.report.id)[0].state).toBe('blocked')
  expect(publishDue(db,t.targetAt)).toBe(0)
  expect(readReport(db,t.report.id)).toBeNull()
})

it('caps a supplemental acceptance pass at one call per model and retains the review', async () => {
  const {db, iso} = fixture()
  const result = await workOnce(db,{ now: () => Date.parse(iso()), maxCallsPerRole: 1,
    model: async (role,prompt) => role === 'writer' ? sampleDraft(data(prompt)) : sampleReview('revise') })
  expect(result?.result).toBe('revise')
  expect(audit(db,iso()).reports[0].calls.map(c=>c.outcome)).toEqual(['written','revise'])
  expect(listReports(db)).toEqual([])
})

it('adds exact dated market context and maturities to the body of the Monday edition', async () => {
  const {db} = fixture()
  const t = listEditions(db,'2026-04-12T22:01:00.000Z').find(t=>t.report.kind==='daily')!
  expect((await workOnce(db,{now:()=>Date.parse(t.cutoff)+10,key:t.jobKey,model:ok}))?.result).toBe('approved')
  publishDue(db,t.targetAt)
  const report = readReport(db,t.report.id)!
  expect(report.parts[0]).toMatchObject({ content: expect.stringContaining(t.startsAt!) })
  expect(report.parts[1]).toMatchObject({ content: expect.stringContaining('2026-04-10（交易日）10 年期美债') })
  expect(report.parts[1]).toMatchObject({ content: expect.stringContaining('2026-04-10（交易日）2 年期美债') })
})

it.each(['approved','revise'] as const)('uses at most three calls per model across a restart ending in %s', async final => {
  const {db,iso,event} = fixture()
  const signal = new AbortController()
  const roles: string[] = []
  const model: Model = async (role,prompt) => {
    roles.push(role)
    if (roles.length === 3) signal.abort()
    if (role === 'writer') return sampleDraft(data(prompt))
    return sampleReview(roles.length === 6 ? final : 'revise')
  }
  const replay = {now:()=>Date.parse(iso()),model,maxCallsPerRole:3 as const}
  expect((await workOnce(db,replay,signal.signal))?.result).toBe('worker_stopped')
  expect((await workOnce(db,replay))?.result).toBe(final)
  expect(await workOnce(db,replay)).toBeNull()
  expect(roles).toEqual(['writer','reviewer','writer','reviewer','writer','reviewer'])
  expect(event().analysis).toMatchObject(final === 'approved' ? {version:1} : {status:'with_reservations', version:null})
})

it('keeps the stance first, distinguishes batch labels and revisions, and avoids adding a release basis to a calendar', async () => {
  const {db} = fixture()
  const t = listEditions(db,'2026-04-30T02:00:00.000Z').find(t=>t.report.kind==='quarterly')!
  const result = await workOnce(db,{now:()=>Date.parse(t.cutoff)+10,key:t.jobKey,model:ok})
  expect(result?.result).toBe('approved')
  publishDue(db,t.targetAt)
  const parts = readReport(db,t.report.id)!.parts
  expect(parts.filter(p=>p.kind==='allocation').every(p=>p.content.split('\n')[1].startsWith('暂不判断'))).toBe(true)
  expect(parts.find(p=>p.kind==='chart')!.content).toContain('历史修订（原始批次标签 initial）')
  const sources = parts.at(-1)!.content
  expect(sources).toContain('具体口径待核查')
  expect(sources).toContain('中文摘编')
})
