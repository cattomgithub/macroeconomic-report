import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { releasePlan, runRelease, showRelease } from '../../scripts/phase-3/release-checks.ts'
import { calendarAgent } from '../../scripts/phase-3/calendar-agent.ts'
import { openReader, openWriter } from '../../server/db.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'

const cases = [
  ['CN-PMI', '2026-12-31T01:40:00.000Z', 12, 31, 9],
  ['US-NFP', '2027-01-08T13:40:00.000Z', 1, 8, 21],
  ['US-CPI', '2027-01-13T13:40:00.000Z', 1, 13, 21],
] as const

function directory() {
  const root = mkdtempSync(join(tmpdir(), 'macro-check-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  return root
}

function database() {
  const root = directory()
  const db = openWriter(join(root,'resident.sqlite'))
  initializeCatalog(db)
  db.close()
  return root
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.stubEnv('BLS_ARCHIVE_ACCESS','restored')
  vi.stubGlobal('fetch', vi.fn(async () => { throw Error('network_forbidden') }))
})
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it.each(cases)('%s 按北京时间触发，不继承开发机环境，提前登录和查看均不会领任务', async (family, utc, month, day, hour) => {
  const plan = releasePlan(family)
  expect(new Date(plan.scheduledAt).toISOString()).toBe(utc)
  expect(Date.parse(plan.closesAt) - Date.parse(utc)).toBe(20 * 60_000)
  const xml = String(calendarAgent(plan.agent, ['print']))
  expect(xml).not.toMatch(/BLS_ARCHIVE_ACCESS|KeepAlive|ssh|NODE_OPTIONS|StartInterval/)
  if (process.platform === 'darwin') {
    const result = spawnSync('/usr/bin/plutil',['-convert','json','-o','-','-'],{ input:xml,encoding:'utf8' })
    expect(result.status).toBe(0)
    const config = JSON.parse(result.stdout)
    expect(config.StartCalendarInterval).toEqual({ Month:month, Day:day, Hour:hour, Minute:40 })
    expect(config.ProgramArguments.slice(-3)).toEqual([expect.stringMatching(/release-checks\.ts$/),'run',family])
  }
  const root = directory()
  vi.setSystemTime(Date.parse(utc)-1)
  expect(await runRelease(root,family)).toMatchObject({ status:'not_due' })
  expect(showRelease(root,family).status).toBe('not_due')
  vi.setSystemTime(utc)
  expect(showRelease(root,family).status).toBe('no_report')
  expect(readdirSync(root)).toHaveLength(0)
  vi.setSystemTime(plan.closesAt)
  expect(await runRelease(root,family)).toMatchObject({ status:'missed_window' })
  expect(readdirSync(root)).toEqual([plan.agent.report])
  vi.setSystemTime(Date.parse(utc)+365*86400000)
  expect((await runRelease(root,family)).status).toBe('missed_window')
})

it.each(['US-CPI','US-NFP'])('%s 单次只取公开通知，运行库和私有文件均支持去重，通知不作原稿', async family => {
  const root = database()
  const { scheduledAt, agent } = releasePlan(family)
  vi.setSystemTime(scheduledAt)
  const day = scheduledAt.slice(0,10)
  const did = 'did:plc:dzpnwlfj7kwi32oxkhxm4dbr'
  const id = family === 'US-CPI' ? 'cpi' : 'empsit'
  const ready = Promise.withResolvers<Response>()
  const request = vi.fn<typeof fetch>(async () => ready.promise)
  const first = runRelease(root,family,request)
  expect(await runRelease(root,family,request)).toMatchObject({ status:'already_attempted' })
  expect(showRelease(root,family).status).toBe('no_report')
  ready.resolve(Response.json({ feed: [{ post: {
    author: { did, handle: 'usbls.bsky.social' }, uri: 'at://' + did + '/app.bsky.feed.post/3n4cyhc2zg22w',
    indexedAt: day + 'T13:33:00.000Z',
    record: { $type: 'app.bsky.feed.post', createdAt: day + 'T13:32:00.000Z',
      text: family === 'US-CPI' ? 'December CPI' : 'December payrolls',
      facets: [{ features: [{ $type: 'app.bsky.richtext.facet#link', uri: 'https://www.bls.gov/news.release/' + id + '.nr0.htm' }] }] },
  } }] }))
  expect(await first).toMatchObject({ status:'notice_only', actual:[], verification:{state:'no_original'},
    period:'2026-12', evidence:[{confirmsRelease:false, noticeDateET:day}] })
  const saved = join(root,agent.report)
  expect(statSync(saved).mode & 0o777).toBe(0o600)
  const before = readFileSync(saved)
  expect(await runRelease(root,family,request)).toEqual(showRelease(root,family))
  expect(readFileSync(saved)).toEqual(before)
  expect(request).toHaveBeenCalledOnce()
  expect(new URL(String(request.mock.calls[0][0])).hostname).toBe('public.api.bsky.app')
  const db = openReader(join(root,'resident.sqlite'))
  try {
    expect(db.prepare("SELECT attempts,maxAttempts FROM job_status WHERE kind='verify'").all()).toEqual([{attempts:1,maxAttempts:1}])
    expect(db.prepare('SELECT count(*) n FROM release_evidence').get()?.n).toBe(1)
    expect(db.prepare('SELECT count(*) n FROM releases').get()?.n).toBe(0)
  } finally { db.close() }
})

it('窗口内一次读取失败保留分类，不能因进程重启、结果查看重试或泄露正文', async () => {
  const root = database()
  vi.setSystemTime('2026-12-31T01:59:59Z')
  const request = vi.fn<typeof fetch>(async () => new Response('private', { status:429 }))
  await runRelease(root,'CN-PMI',request)
  await runRelease(root,'CN-PMI',request)
  expect(request).toHaveBeenCalledOnce()
  expect(showRelease(root,'CN-PMI')).toMatchObject({ status:'http_429' })
  expect(JSON.stringify(showRelease(root,'CN-PMI'))).not.toContain('private')
})

it('拒绝未知核验、同名链接和缺库，不允许新建空库', async () => {
  const root = directory()
  vi.setSystemTime('2027-01-13T13:40:00Z')
  expect(() => releasePlan('constructor')).toThrow('unknown_release')
  expect(await runRelease(root,'US-CPI')).toMatchObject({status:'verification_unavailable'})
  expect(readdirSync(root)).toEqual([releasePlan('US-CPI').agent.report])
  symlinkSync(join(root,releasePlan('US-CPI').agent.report),join(root,releasePlan('US-NFP').agent.report))
  expect(() => showRelease(root,'US-NFP')).toThrow('unsafe_audit_path')
})
