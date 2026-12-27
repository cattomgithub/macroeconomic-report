import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openWriter } from '../../server/db.ts'
import { observationAt, observationsByScope } from '../../server/data/store.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { collectBatch } from '../../server/collection/pipeline.ts'
import {
  fetchLpr, fetchOvernight, fetchPolicyCn, fetchRepo7d, fetchRrr, parsePolicyCn,
  policyCnIndicators, policyCnSample,
} from '../../server/collection/policyCn.ts'

const [lpr, seven, overnight, rrr] = policyCnSample
const quote = (html: string) => new Response(html, { headers: { 'content-type': 'text/html; charset=UTF-8' } })
const link = (url: string, title: string) => '<a href="' + new URL(url).pathname + '">' + title + '</a>'
const page = (title: string, stamp: string, text: string) =>
  '<title>' + title + '</title><meta name="ArticleTitle" content="' + title + '">' +
  '<meta name="PubDate" content="' + stamp.slice(0, 10) + '"><h2>' + title + '</h2>' +
  stamp + '<div id="zoom">' + text + '</div>'
const headline = '2026年12月21日全国银行间同业拆借中心受权公布贷款市场报价利率（LPR）公告'
const ratePage = page(headline, '2026-12-21 09:00:00',
  '中国人民银行授权全国银行间同业拆借中心公布，2026年12月21日贷款市场报价利率（LPR）为：' +
  '1年期LPR为3.0%，5年期以上LPR为3.5%。以上LPR在下一次发布LPR之前有效。')
const cutTitle = '中国人民银行决定下调金融机构存款准备金率'
const cut = page(cutTitle, '2025-05-07 10:00:00',
  '中国人民银行决定，自2025年5月15日起，下调金融机构存款准备金率0.5个百分点（不含已执行5%存款准备金率的金融机构），' +
  '下调汽车金融公司和金融租赁公司存款准备金率5个百分点。')
const notice = (n: number) => '公开市场业务交易公告 [2026]第' + n + '号'
function operation(day: string, issue: number, tenor: string, rate: string) {
  const [y, m, d] = day.split('-')
  const label = tenor === '7天' ? '7天期' : '隔夜'
  return page(notice(issue), day + ' 09:20:30', y + '年' + +m + '月' + +d +
    '日中国人民银行以固定利率、数量招标方式开展了180亿元' + label + '逆回购操作。' +
    label + '逆回购操作情况<table><tr><td>期限</td><td>操作利率</td><td>投标量</td><td>中标量</td></tr>' +
    '<tr><td>' + tenor + '</td><td>' + rate + '%</td><td>180亿元</td><td>180亿元</td></tr></table>')
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime('2026-12-28T03:00:00.000Z')
  vi.stubGlobal('fetch', vi.fn(async () => { throw Error('no_network') }))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('LPR 按正式公布日认定月份，两个期限分别核验，不能当作恰好五年', async () => {
  const index = link(lpr.url, headline) + link(lpr.url, headline)
  const request = vi.fn<typeof fetch>(async url => quote(url === lpr.url ? ratePage : index))
  const [result] = await fetchLpr('2026-12', request)
  expect(request).toHaveBeenCalledTimes(2)
  expect(result.observations).toEqual(lpr.observations)
  expect(result.releasedAt).toBe(lpr.releasedAt)
  for (const bad of [ratePage.replace('5年期以上', '5年期'), ratePage.replace('3.0%', '--'),
    ratePage.replace('21日贷款', '20日贷款'), ratePage.replace('2026-12-21', '2026-12-20')]) {
    expect(() => parsePolicyCn('CN-LPR', lpr.period, lpr.url, bad)).toThrow('check_manually')
  }
  vi.setSystemTime(Date.parse(lpr.releasedAt!) - 1)
  expect(() => parsePolicyCn('CN-LPR', lpr.period, lpr.url, ratePage)).toThrow()
})

it('改革前只收固定七天表，正文另列的隔夜操作量不产生隔夜利率', async () => {
  const old = operation('2026-10-30', 210, '7天', '1.40').replace('</div>', '同时开展了隔夜逆回购操作。</div>')
  const request = vi.fn<typeof fetch>(async () => quote(old))
  expect((await fetchRepo7d('2026-10', request))[0].observations).toEqual(seven.observations)
  expect(await fetchOvernight('2026-10', request)).toEqual([])
  expect(await fetchRepo7d('2026-11', request)).toEqual([])
  expect(request).toHaveBeenCalledOnce()
  expect(parsePolicyCn('CN-OVERNIGHT', '2026-10', seven.url, old)).toEqual([])
})

it('隔夜按最新操作日动态发现，12 月 28 日已更新时绝不回读 25 日旧样本', async () => {
  const latest = overnight.url.replace('20261225', '20261228')
  const index = link(overnight.url, notice(252)) + link(latest, notice(253))
  const calls: string[] = []
  const rows = await fetchOvernight('2026-12', async url => {
    calls.push(String(url))
    return quote(url === latest ? operation('2026-12-28', 253, '隔夜', '1.20') : index)
  })
  expect(calls).toEqual([new URL('../index.html', latest).href, latest])
  expect(rows).toMatchObject([{ family: 'CN-OVERNIGHT', period: '2026-12-28',
    observations: [{ indicatorId: 'cn.repo.overnight', value: 1.2 }] }])
  const empty = vi.fn<typeof fetch>(async () => quote(''))
  expect(await fetchOvernight('2026-12', empty)).toEqual([])
  expect(empty).toHaveBeenCalledOnce()
})

it('同日另有央票时只取对应逆回购操作表，拒绝列错位、旧正文及多重价位中标', async () => {
  const bill = overnight.url.replace('32864/', '32865/')
  const index = link(bill, notice(253)) + link(overnight.url, notice(252))
  const html = operation('2026-12-25', 252, '隔夜', '1.25')
  const rows = await fetchOvernight('2026-12', async url => quote(url === bill
    ? page(notice(253), '2026-12-25 10:20:00', '发行央行票据，中标利率 1.5%。') : url === overnight.url ? html : index))
  expect(rows[0].observations).toEqual(overnight.observations)
  expect(parsePolicyCn('CN-REPO', '2026-12', overnight.url, html)).toEqual([])
  for (const bad of [html.replace('操作利率', '中标利率'), html.replace('>隔夜<', '>7天<'),
    html.replace('数量招标', '多重价位中标'), html.replaceAll('2026-12-25', '2026-12-24')]) {
    expect(() => parsePolicyCn('CN-OVERNIGHT', '2026-12', overnight.url, bad)).toThrow('check_manually')
  }
})

it('按生效日和适用机构分别记录两项降准，保留公告日，不用迁移目录日期', async () => {
  const result = parsePolicyCn('CN-RRR', '2025-05', rrr.url, cut, rrr.knownAt)
  expect(result).toEqual([rrr])
  expect(result[0]).toMatchObject({ period: '2025-05-15', releasedAt: '2025-05-07T02:00:00.000Z',
    observations: [{ scope: '一般机构（不含已执行5%者）', value: -50 }, { scope: '汽车金融公司、金融租赁公司', value: -500 }] })
  expect(parsePolicyCn('CN-RRR', '2025-09', rrr.url, cut)).toEqual([])
  expect((await fetchRrr('2025-05', async () => quote(cut)))[0].observations).toEqual(rrr.observations)
  for (const bad of [cut.replace('不含已执行', '包括已执行'), cut.replace('金融租赁公司', '其他机构'),
    cut.replace('5月15日', '5月5日'), cut.replace('个百分点', '%')]) {
    expect(() => parsePolicyCn('CN-RRR', '2025-05', rrr.url, bad)).toThrow('check_manually')
  }
  expect(policyCnIndicators.map(i => i.id)).toHaveLength(5)
})

it('当前月份可查动态降准公告，明确不存在时不生成零值，拒绝外站和限流后重试', async () => {
  const url = rrr.url.replace('20250922', '20261207')
  const article = cut.replaceAll('2025-05', '2026-12').replace('2025年5月', '2026年12月')
  expect((await fetchRrr('2026-12', async path => quote(path === url ? article : link(url, cutTitle))))[0].period)
    .toBe('2026-12-15')
  expect(await fetchRrr('2026-12', async () => quote(''))).toEqual([])
  const request = vi.fn<typeof fetch>(async () => new Response('', { status: 429 }))
  await expect(fetchPolicyCn('CN-LPR', lpr.period, request, lpr.url.replace('www.pbc.gov.cn', 'other.invalid')))
    .rejects.toThrow('check_manually')
  expect(request).not.toHaveBeenCalled()
  await expect(fetchOvernight('2026-12', request)).rejects.toThrow('http_429')
  expect(request).toHaveBeenCalledOnce()
})

it('四份公告可重复写入，降准读取必须指明机构或返回完整分组，绝不产生全国平均值', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'macro-policy-'))
  const db = openWriter(join(dir, 'test.sqlite'), 'replay')
  try {
    initializeCatalog(db)
    for (const [feed, sample] of [['lpr', lpr], ['repo-7d', seven], ['overnight', overnight], ['rrr', rrr]] as const) {
      const ingest = (slot: string) => collectBatch(db, feed, sample.period.slice(0, 7), slot, async () => [sample])
      expect(await ingest('first')).toMatchObject({ status: 'ok', inserted: 1 })
      expect(await ingest('again')).toMatchObject({ status: 'ok', unchanged: 1 })
    }
    const at = rrr.knownAt
    expect(observationAt(db, 'cn.rrr', rrr.period, at)).toBeUndefined()
    expect(observationAt(db, 'cn.rrr', rrr.period, at, '汽车金融公司、金融租赁公司')?.observation.value).toBe(-500)
    expect(observationsByScope(db, 'cn.rrr', rrr.period, at)?.observations).toHaveLength(2)
    expect(observationAt(db, 'cn.repo.7d', overnight.period, at)).toBeUndefined()
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

it('同一天手动或定时核对只认当日公告，先见旧稿不误报，下一窗口再取数', async () => {
  const { overnightCheck, runSlot, runTasks } = await import('../../server/collection/schedule.ts')
  const dir = mkdtempSync(join(tmpdir(), 'macro-overnight-window-'))
  const db = openWriter(join(dir, 'check.sqlite'))
  try {
    initializeCatalog(db)
    const latest = overnight.url.replace('20261225', '20261228')
    let today = false
    const request = vi.fn<typeof fetch>(async url => {
      if (url === latest) return quote(operation('2026-12-28', 253, '隔夜', '1.25'))
      if (url === overnight.url) return quote(operation('2026-12-25', 252, '隔夜', '1.25'))
      return quote(link(overnight.url, notice(252)) + (today ? link(latest, notice(253)) : ''))
    })
    vi.setSystemTime('2026-12-27T19:00:00Z')
    const check = (kind: 'manual' | 'scheduled') =>
      runTasks(db, [overnightCheck()], runSlot(new Date(), kind), request)
    expect(await check('manual')).toMatchObject([{ status: 'pending', issues: [{ code: 'no_current_operation' }] }])
    expect(db.prepare('SELECT count(*) n FROM observations').get()?.n).toBe(0)
    vi.setSystemTime('2026-12-28T01:40:00Z')
    today = true
    expect(await check('scheduled')).toMatchObject([{ status: 'ok', inserted: 1 }])
    expect(await check('scheduled')).toMatchObject([{ status: 'skipped' }])
    expect(request).toHaveBeenCalledTimes(4)
    const at = (instant: string) => observationAt(db, 'cn.repo.overnight', '2026-12-28', instant)
    expect(at('2026-12-28T01:39:59.999Z')).toBeUndefined()
    expect(at('2026-12-28T01:40:00.000Z')?.release.url).toBe(latest)
    expect(observationAt(db, 'cn.repo.7d', '2026-12-28', '2026-12-28T01:40:00.000Z')).toBeUndefined()
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
