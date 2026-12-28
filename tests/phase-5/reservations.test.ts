import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { buildApi } from '../../server/api.ts'
import { openWriter } from '../../server/db.ts'
import { listEditions } from '../../server/monitor/editions.ts'
import { prepareTrial, slots } from '../../server/research/trial.ts'
import type { Model } from '../../server/research/types.ts'
import { workOnce } from '../../server/research/worker.ts'
import { sampleDraft, sampleReview } from './sample.ts'

const eventUrl = '/api/events/US-CPI/2026-03'
const findings = '替代解释仍未充分排除，需用下期数据验证。'
const body = '本次修订仍无法区分需求与供给的影响。'
const reserved = { status: 'with_reservations', version: null }
const iso = (ms: number) => new Date(ms).toISOString()

type Scenario = 'revise' | 'blocked' | 'cli_timeout' | 'review_format' | 'first_timeout'
async function exercise(kind: 'event' | 'daily', limit: 2 | 3 = 3, scenario: Scenario = 'revise') {
  const dir = mkdtempSync(join(tmpdir(), 'macro-reservations-'))
  const path = join(dir, 'trial.sqlite')
  const db = openWriter(path, 'replay')
  prepareTrial(db)
  const app = buildApi(path)
  onTestFinished(async () => {
    await app.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const issue = listEditions(db, slots[kind]).find(t => t.report.kind === kind)!
  const detail = '/api/reports/' + issue.report.id
  let clock = Date.parse(issue.cutoff)
  const roles: string[] = []
  const model: Model = async (role, prompt) => {
    clock += 1000
    roles.push(role)
    if (role === 'writer') {
      const draft = JSON.parse(sampleDraft(JSON.parse(prompt.split('\n').at(-1)!).evidence))
      draft.sections[1].text = roles.length === 5 ? body : '前稿文字不应出现。'
      return JSON.stringify(draft)
    }
    if (roles.length === 2 && scenario === 'first_timeout') throw Error('cli_timeout')
    if (roles.length === 6 && scenario === 'cli_timeout') throw Error(scenario)
    if (roles.length === 6 && scenario === 'review_format') return '{"verdict":"revise"}'
    const review = JSON.parse(sampleReview(scenario === 'blocked' ? 'blocked' : 'revise'))
    if (scenario === 'blocked') review.findings = '核心数值仍需核实。'
    else {
      review.checks.numbers = true
      review.checks.counterevidence = false
      review.findings = roles.length === 6 ? findings : '前轮意见不应替代终审。'
    }
    return JSON.stringify(review)
  }
  const run = () => workOnce(db, { now: () => clock, model, maxCallsPerRole: limit, key: issue.jobKey })
  if (scenario === 'first_timeout') expect((await run())?.result).toBe('cli_timeout')
  const result = await run()
  if (scenario === 'first_timeout') expect(roles).toEqual(['writer', 'reviewer', 'reviewer', 'writer', 'reviewer'])
  else expect(roles).toEqual(Array(limit).fill(['writer', 'reviewer']).flat())
  expect(db.prepare('SELECT count(*) AS n FROM publications').get()?.n).toBe(0)
  const hidden = async (query: string) => {
    expect((await app.inject('/api/reports' + query)).json().reports).toEqual([])
    expect((await app.inject(detail + query)).statusCode).toBe(404)
    if (kind === 'event') {
      const response = await app.inject(eventUrl + query)
      expect(response.json()).toMatchObject({ flash: { version: 1 }, analysis: null })
      expect(response.body).not.toContain(body)
      expect(response.body).not.toContain(findings)
    }
  }
  return { app, issue, detail, clock, result, hidden }
}

it('exposes only the last reviewed text with its reservations, never a numbered publication', async () => {
  const { app, issue, detail, clock, hidden } = await exercise('event')
  await hidden('?asOf=' + iso(clock - 1))
  const list = (await app.inject('/api/reports')).json().reports
  expect(list).toHaveLength(1)
  expect(list[0]).toMatchObject({ ...reserved, id: issue.report.id })
  const response = await app.inject(detail)
  const { report } = response.json()
  expect(report).toMatchObject({ ...reserved, reservations: { findings } })
  expect(report.parts).toContainEqual(expect.objectContaining({ kind: 'body', content: expect.stringContaining(body) }))
  expect(response.body).not.toContain('前稿文字不应出现')
  expect((await app.inject(detail + '?version=1')).statusCode).toBe(404)
  const { analysis } = (await app.inject(eventUrl + '?asOf=' + iso(clock))).json()
  expect(analysis).toMatchObject({ ...reserved, reservations: { findings }, parts: report.parts })
})

it('waits for the scheduled target even after three complete reviews', async () => {
  const { app, issue, detail, clock, hidden } = await exercise('daily')
  const target = Date.parse(issue.targetAt)
  expect(clock).toBeLessThan(target)
  await hidden('?asOf=' + iso(target - 1))
  const response = await app.inject(detail + '?asOf=' + issue.targetAt)
  expect(response.json().report).toMatchObject({ ...reserved, reservations: { findings } })
})

it.each(['revise', 'blocked'] as const)('keeps a two-round %s draft private', async verdict => {
  const { result, hidden } = await exercise('event', 2, verdict)
  expect(result?.result).toBe(verdict)
  await hidden('')
})

it.each(['cli_timeout', 'review_format'] as const)('keeps the text private if review three fails with %s', async error => {
  const { result, hidden } = await exercise('event', 3, error)
  expect(result?.result).toBe(error)
  await hidden('')
})

it('does not count a timeout as a completed review after resumption', async () => {
  const { hidden } = await exercise('event', 3, 'first_timeout')
  await hidden('')
})

it('marks unresolved key facts on both reading paths after three blocked reviews', async () => {
  const { app, detail, clock, hidden } = await exercise('event', 3, 'blocked')
  await hidden('?asOf=' + iso(clock - 1))
  const { report } = (await app.inject(detail)).json()
  const { analysis } = (await app.inject(eventUrl)).json()
  for (const item of [report, analysis]) {
    expect(item).toMatchObject({ ...reserved, reservations: {
      warning: expect.stringContaining('关键事实未核实'), findings: '核心数值仍需核实。',
    } })
    expect(item.parts).toContainEqual(expect.objectContaining({ kind: 'body', content: expect.stringContaining(body) }))
  }
})

it('links two prior historical reviews only for identical replay evidence, without changing prior verdicts', async () => {
  const {linkReviews} = await import('../../scripts/phase-5/link-reviews.ts')
  const dir = mkdtempSync(join(tmpdir(), 'macro-link-'))
  const first = openWriter(join(dir,'first.sqlite'),'replay')
  const next = openWriter(join(dir,'next.sqlite'),'replay')
  const live = openWriter(join(dir,'live.sqlite'))
  try {
    prepareTrial(first)
    prepareTrial(next)
    const model: Model = async (role,prompt) => role === 'writer'
      ? sampleDraft(JSON.parse(prompt.split('\n').at(-1)!).evidence) : sampleReview('revise')
    const now = () => Date.parse(slots.event)
    await workOnce(first,{now,model})
    await workOnce(next,{now,model,maxCallsPerRole:1})
    expect(() => linkReviews(first,live)).toThrow('replay_database_required')
    expect(() => live.prepare("INSERT INTO replay_prior_reviews VALUES('bogus','[1,2]')").run()).toThrow('replay_database_required')
    expect(linkReviews(first,next)).toHaveLength(1)
    expect(linkReviews(first,next)).toHaveLength(1)
    expect(listEditions(next,slots.event)[0].state).toBe('with_reservations')
    expect(listEditions(first,slots.event)[0].state).toBe('revise')
  } finally {
    first.close(); next.close(); live.close()
    rmSync(dir,{recursive:true,force:true})
  }
})
