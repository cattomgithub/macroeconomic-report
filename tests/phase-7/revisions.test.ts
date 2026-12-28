import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import {
  after,
  discover,
  draftFor,
  first,
  issue,
  replayUpdates,
  runIssue,
  second,
} from '../../scripts/phase-7/seed.ts'
import { buildApi } from '../../server/api.ts'
import { beaSample } from '../../server/collection/bea.ts'
import { ecbSample } from '../../server/collection/ecb.ts'
import { releases } from '../../server/data/fixtures.ts'
import { recordRelease } from '../../server/data/store.ts'
import { openWriter } from '../../server/db.ts'
import { listEditions, publishDue, scheduleEditions } from '../../server/monitor/editions.ts'
import { scheduleRevisions } from '../../server/monitor/revisions.ts'
import { replayTick } from '../../server/monitor/scheduler.ts'
import { readerReport, readerUpdate, readerViews } from '../../server/reader/reports.ts'
import { readerSeries } from '../../server/reader/markets.ts'
import { backupDatabase, restoreDatabase } from '../../server/recovery.ts'
import { readReport } from '../../server/reports.ts'
import { prepareTrial, slots } from '../../server/research/trial.ts'
import { workOnce } from '../../server/research/worker.ts'
import type { Evidence } from '../../server/research/types.ts'
import { sampleDraft, sampleReview } from '../phase-5/sample.ts'

const decode = (s: string): Evidence => JSON.parse(s.split('\n').at(-1)!).evidence
const key = 'research:' + issue + ':2'
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'updates-'))
  const file = join(dir, 'sample.sqlite')
  const db = openWriter(file, 'replay')
  onTestFinished(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  return { db, file }
}

async function base() {
  const f = fixture()
  prepareTrial(f.db)
  expect(await runIssue(f.db, slots.quarterly)).toBe('approved')
  return f
}

it('walks from the original to a scoped addition and a full re-review, keeping all timestamps and sources', async () => {
  const { db, file } = fixture()
  await replayUpdates(db)
  const app = buildApi(file)
  onTestFinished(() => app.close())
  const get = async (path: string) => {
    const response = await app.inject('/api/reader/' + path)
    expect(response.statusCode).toBe(200)
    return response.json().result
  }
  const one = readerReport(db, issue, 1, after)!
  const two = readerReport(db, issue, 2, after)!
  const three = readerReport(db, issue, undefined, after)!
  expect(three.versions.map((r) => r.version)).toEqual([1, 2, 3])
  expect(two.revision).toEqual({
    mode: 'partial',
    changed: false,
    headings: ['核心速览', '日本', '跨资产验证', '本期引用数据', '出处、日程与资料限制'],
  })
  expect(three.revision).toMatchObject({ mode: 'full', changed: true })
  expect(three.revision!.headings.length).toBe(three.parts.length)
  for (const part of one.parts.filter((p) => !two.revision!.headings.includes(p.heading))) {
    expect(two.parts[part.position]).toEqual(part)
  }
  const gdp = (r: typeof one) =>
    r.parts.find((p) => p.kind === 'chart')!.evidence.filter((f) => f.indicatorId === 'jp.gdp.annualized')
  expect(gdp(one)).toHaveLength(0)
  expect(gdp(two)).toMatchObject([
    { value: 2.1, vintage: 'first', period: '2026-Q1', url: expect.stringContaining('esri.cao.go.jp') },
  ])
  expect(gdp(three)).toMatchObject([{ value: 1.8, before: 2.1, vintage: 'second' }])
  expect((await get('reports/' + issue + '?asOf=' + first)).versions).toHaveLength(1)
  expect(await get('reports/' + issue + '?version=1')).toEqual(one)
  expect((await app.inject('/api/reader/reports/' + issue + '?version=3&asOf=' + second)).statusCode).toBe(404)
  expect((await get('updates/' + issue + '?asOf=' + first)).progress).toMatchObject({
    state: 'writing',
    headings: ['核心速览', '日本', '跨资产验证'],
  })
  const roles = db
    .prepare(
      `SELECT role,code,outcome FROM research_calls c JOIN research_results r ON r.call_id=c.id
    WHERE c.job_key=? ORDER BY c.id`,
    )
    .all('research:' + issue + ':3')
  expect(roles).toMatchObject([
    { role: 'writer', code: 'full_research_required' },
    { role: 'writer', outcome: 'written' },
    { role: 'reviewer', outcome: 'approved' },
  ])
  const views = await get('views')
  expect(views.map((v: typeof one) => v.version)).toEqual([3, 2, 1])
  expect(JSON.stringify(views)).not.toMatch(/jobKey|draftId|research_queue|lease|模拟审阅/)
  expect(views[1].allocations[1]).toMatchObject({
    asset: '债券',
    stance: '暂不判断',
    outcome: expect.stringContaining('下修'),
    outcomeUrl: expect.stringContaining('esri.cao.go.jp'),
    verifiedAt: three.publishedAt,
  })
  expect(views[1].allocations[1].performance).toBeFalsy()
  expect(views[0].allocations[1].invalidation).not.toContain('验证结果')
  expect((await get('views?asOf=' + second))[0].allocations[1].outcome).toBeNull()
  expect(two.allocations[1].outcome).toBeNull()
  for (const [table, message] of [
    ['report_revisions', 'immutable_plan'],
    ['revision_decisions', 'immutable_revision'],
    ['allocation_checks', 'immutable_check'],
  ]) {
    expect(() => db.exec('DELETE FROM ' + table)).toThrow(message)
  }
})

it('updates ordinary daily markets without a single new draft job and leaves all prior charts pinned', async () => {
  const { db } = await base()
  const before = readReport(db, issue)
  const at = '2026-05-01T12:00:00.000Z'
  const day = { ...ecbSample[0], firstSeenAt: at, knownAt: at }
  recordRelease(db, day)
  expect(discover(db, at)).toEqual([])
  expect(readerSeries(db, 'fx.eurusd', at)?.points[0].value).toBe(1.1685)
  expect(readReport(db, issue)).toEqual(before)
  expect(db.prepare('SELECT count(*) AS n FROM research_calls').get()!.n).toBe(2)
  expect(db.prepare('SELECT count(*) AS n FROM report_revisions').get()!.n).toBe(0)
})

it('uses the resident scheduling path, handles a release checked before publication, and coalesces matching changes', async () => {
  const { db } = fixture()
  prepareTrial(db)
  const at = '2026-04-29T23:30:00.000Z'
  const us = beaSample[0]
  // Simulate an early verified release after the cutoff but before scheduled publication.
  recordRelease(db, { ...us, knownAt: at, firstSeenAt: at, releasedAt: at })
  expect(discover(db, at)).toEqual([])
  await runIssue(db, slots.quarterly)
  const tick = '2026-04-30T01:01:00.000Z'
  expect(replayTick(db, tick).revisions).toEqual([key])
  expect(replayTick(db, tick).revisions).toEqual([])
  expect(discover(db, first)).toEqual(['research:' + issue + ':3'])
  const pending = readerUpdate(db, issue, first)!.progress!
  expect(pending.headings).toEqual(['核心速览', '美国', '日本', '跨资产验证'])
  expect(listEditions(db, first, issue).find((r) => r.jobKey === key)?.state).toBe('superseded')
  expect(db.prepare("SELECT count(*) AS n FROM event_flashes WHERE family='US-GDP'").get()!.n).toBe(1)
  expect(db.prepare("SELECT count(*) AS n FROM event_flashes WHERE family='JP-GDP'").get()!.n).toBe(0)
  expect(
    await workOnce(db, {
      key,
      now: () => Date.parse(first),
      model: async () => {
        throw Error('unexpected')
      },
    }),
  ).toBeNull()
})

it.each(['cli_timeout', 'cli_auth', 'cli_quota'] as const)(
  'resumes only independent review after %s, even after backup and restoration',
  async (code) => {
    const { db, file } = await base()
    expect(discover(db, first)).toEqual([key])
    const before = readReport(db, issue)
    expect(
      await runIssue(db, first, async (role, prompt) => {
        if (role === 'writer') return draftFor(decode(prompt))
        throw Error(code)
      }),
    ).toBe(code)
    expect(readReport(db, issue)).toEqual(before)
    expect(readerUpdate(db, issue, after)?.progress).toMatchObject({
      state: 'retryable',
      headings: expect.arrayContaining(['日本']),
    })
    expect(discover(db, '2026-05-19T00:01:00.000Z')).toEqual([])
    await backupDatabase(file, file + '.copy')
    await restoreDatabase(file + '.copy', file + '.restored')
    const copy = openWriter(file + '.restored', 'replay')
    try {
      const roles: string[] = []
      expect(
        await runIssue(copy, '2026-05-19T00:10:00.000Z', async (role) => {
          roles.push(role)
          return sampleReview('approved')
        }),
      ).toBe('approved')
      expect(roles).toEqual(['reviewer'])
      expect(publishDue(copy, after)).toBe(0)
      expect(readerReport(copy, issue, undefined, after)!.version).toBe(2)
      expect(scheduleRevisions(copy, after)).toEqual([])
      expect(readReport(db, issue)).toEqual(before)
    } finally {
      copy.close()
    }
  },
)

it.each(['blocked', 'revise'] as const)(
  'never supersedes the previously approved report with a third %s',
  async (verdict) => {
    const { db } = await base()
    discover(db, first)
    const before = readReport(db, issue)
    const roles: string[] = []
    expect(
      await runIssue(db, first, async (role, prompt) => {
        roles.push(role)
        return role === 'writer' ? draftFor(decode(prompt)) : sampleReview(verdict)
      }),
    ).toBe(verdict)
    expect(roles).toHaveLength(6)
    expect(
      await runIssue(db, after, async () => {
        throw Error('unexpected')
      }),
    ).toBeUndefined()
    expect(readReport(db, issue)).toEqual(before)
    expect(readerUpdate(db, issue, after)).toMatchObject({
      latest: { version: 1 },
      progress: { state: verdict, headings: expect.arrayContaining(['日本']) },
    })
    expect(readerViews(db, after).map((item) => item.version)).toEqual([1])
    expect(discover(db, '2026-05-19T00:01:00.000Z')).toEqual([])
  },
)

it('fails closed on missing updated citations, even when a plausible summary references the new data', async () => {
  const { db } = await base()
  discover(db, first)
  expect(
    await runIssue(db, first, async (role, prompt) => {
      if (role === 'reviewer') throw Error('unexpected')
      const e = decode(prompt)
      const d = JSON.parse(draftFor(e))
      for (const part of d.sections.slice(1)) part.observations = [e.facts.find((f) => f.family !== 'JP-GDP')!.id]
      return JSON.stringify(d)
    }),
  ).toBe('missing_revision_evidence')
  expect(readerUpdate(db, issue, after)?.progress?.state).toBe('failed')
  expect(
    db.prepare("SELECT count(*) AS n FROM research_calls WHERE job_key=? AND role='reviewer'").get(key)?.n,
  ).toBe(0)
})

it('elevates a sign change on a cited headline and discards a superseded attempt during review', async () => {
  const { db } = await base()
  discover(db, first)
  const cpi = releases.find((r) => r.family === 'US-CPI')!
  const at = '2026-05-18T23:52:00.000Z'
  const result = await runIssue(db, first, async (role, prompt) => {
    if (role === 'writer') return draftFor(decode(prompt))
    recordRelease(db, {
      ...cpi,
      firstSeenAt: at,
      knownAt: at,
      vintage: 'correction',
      observations: cpi.observations.map((o, i) => (i === 0 ? { ...o, value: -0.1, before: o.value } : o)),
    })
    discover(db, at)
    return sampleReview('approved')
  })
  expect(result).toBe('superseded_research')
  expect(readerUpdate(db, issue, after)?.latest?.version).toBe(1)
  expect(db.prepare('SELECT mode FROM report_revisions ORDER BY job_key DESC LIMIT 1').get()?.mode).toBe('full')
  expect(readerUpdate(db, issue, after)?.progress?.headings).toContain('黄金')
})

it('keeps monthly flow separate from quarterly stock and receives a late PCE bulletin as one update alongside one event', async () => {
  const { db } = fixture()
  prepareTrial(db)
  let now = Date.parse(slots.monthly)
  const reportId = 'monthly-2026-03'
  const result = await workOnce(db, {
    key: 'research:' + reportId + ':1',
    now: () => now,
    model: async (role, prompt) => {
      now += 1000
      return role === 'writer' ? sampleDraft(decode(prompt)) : sampleReview('approved')
    },
  })
  expect(result?.result).toBe('approved')
  publishDue(db, '2026-04-20T01:00:00.000Z')
  const packet = JSON.parse(String(db.prepare('SELECT packet FROM research_packets').get()?.packet))
  expect(packet.missing).toContainEqual({ indicator: 'cn.afre.monthly', period: '2026-03' })
  expect(packet.missing).not.toContainEqual({ indicator: 'cn.afre.stock', period: '2026-03' })
  const pce = beaSample.find((r) => r.family === 'US-PCE')!
  const at = '2026-04-30T12:31:00.000Z'
  recordRelease(db, { ...pce, knownAt: at, firstSeenAt: at })
  expect(discover(db, at)).toEqual(['research:' + reportId + ':2'])
  expect(discover(db, at)).toEqual([])
  expect(db.prepare('SELECT json_array_length(inputs) AS n FROM report_revisions').get()?.n).toBe(4)
  expect(db.prepare("SELECT count(*) AS n FROM event_flashes WHERE family='US-PCE'").get()?.n).toBe(1)
})

it('uses only an approved successor’s cited post-publication market window, independently of a macro assessment', async () => {
  const { db } = fixture()
  prepareTrial(db)
  const firstDay = '2026-04-21',
    lastDay = '2026-04-22'
  const next = '2026-05-19T22:00:00.000Z'
  scheduleEditions(db, next, next, 'monthly')
  for (const [index, period] of [firstDay, lastDay].entries()) {
    // Synthetic trading dates to test visibility independently of the clock.
    const stamp = period + 'T18:00:00.000Z'
    const r = ecbSample[index]
    recordRelease(db, {
      ...r,
      period,
      firstSeenAt: stamp,
      knownAt: stamp,
      observations: r.observations.map((o) => ({ ...o, period })),
    })
  }
  for (const [period, at] of [
    ['2026-03', slots.monthly],
    ['2026-04', next],
  ]) {
    let now = Date.parse(at)
    const result = await workOnce(db, {
      key: 'research:monthly-' + period + ':1',
      now: () => now,
      model: async (role, prompt) => {
        now += 1000
        if (role === 'reviewer') return sampleReview('approved')
        const e = decode(prompt)
        const draft = JSON.parse(sampleDraft(e))
        if (period === '2026-04') draft.sections.at(-1).text += '\n验证结果 增长尚待确认。'
        return JSON.stringify(draft)
      },
    })
    expect(result?.result).toBe('approved')
    publishDue(db, new Date(Date.parse(at) + 3 * 3600000).toISOString())
  }
  expect(readerViews(db, next)[0].allocations.at(-1)?.performance).toBeUndefined()
  const fx = readerViews(db, after).at(-1)!.allocations.at(-1)!
  expect(fx.performance).toContain('EUR/USD')
  expect(fx.performance).toContain('0.22%')
  expect(fx.performanceUrl).toContain('data-api.ecb.europa.eu')
  expect(fx.outcome).toContain('增长尚待确认')
  expect(fx.outcomeUrl).toContain('esri.cao.go.jp')
  expect(readerViews(db, after).at(-1)!.allocations[1].performance).toBeUndefined()
})

it('can escalate on the reviewer’s request within the original input budget', async () => {
  const { db } = await base()
  discover(db, first)
  const modes: string[] = []
  const result = await runIssue(db, first, async (role, prompt) => {
    const e = decode(prompt)
    if (role === 'writer') {
      modes.push(e.revision!.mode)
      return draftFor(e)
    }
    if (modes.length === 1)
      return sampleReview('revise').replace('请核查数字。', '需要全文复核，重新检查未涉及的情景与风险。')
    return sampleReview('approved')
  })
  expect(result).toBe('approved')
  expect(modes).toEqual(['partial', 'full'])
  expect(readerReport(db, issue, 2, after)?.revision).toMatchObject({ mode: 'full', changed: false })
  expect(db.prepare('SELECT count(*) AS n FROM research_calls WHERE job_key=?').get(key)!.n).toBe(4)
})
