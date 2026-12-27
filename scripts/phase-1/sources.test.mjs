import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { archive, checkPdfText, compareCopies, diagnoseArchive, fetchArchive, matchesSample, parseRelease } from './bls.mjs'
import { readLevels, study, studyCase } from './study.mjs'
import { summarize } from './futunn.mjs'

const samples = JSON.parse(readFileSync(new URL('../../docs/phase-1/releases.json', import.meta.url)))
const cpi = 'embargoed until 8:30 a.m. (ET) Friday, April 10, 2026 USDL-26-0599 ' +
  'CONSUMER PRICE INDEX – MARCH 2026 Consumers (CPI-U) increased 0.9 percent on a seasonally adjusted basis in March ' +
  'Table A. Percent changes in CPI for All Urban Consumers (CPI-U): U.S. city average ' +
  'Seasonally adjusted changes from preceding month | Un- adjusted 12-mos. ended Mar. 2026 ' +
  '<th>All items</th><td>0.3</td> | - | - | 0.3 | 0.2 | 0.3 | 0.9 | 3.3 ' +
  'All items less food and energy | 0.2 | - | - | 0.2 | 0.3 | 0.2 | 0.2 | 2.6'
const parseCpi = raw => parseRelease('US-CPI', '2026-04-10', '2026-03', raw)
const jobs = 'embargoed until USDL-26-0580 8:30 a.m. (ET) Friday, April 3, 2026 THE EMPLOYMENT SITUATION -- March 2026 ' +
  'Total nonfarm payroll employment increased by 178,000 in March. ' +
  'change in total nonfarm payroll employment for January was revised up by 34,000, from +126,000 to +160,000, ' +
  'and the change for February was revised down by 41,000, from -92,000 to -133,000.'
const parseJobs = raw => parseRelease('US-NFP', '2026-04-03', '2026-03', raw)

test('可选联系信息仅进入 BLS 固定地址请求，禁止跳转、回显及非法头', async () => {
  const args = ['US-CPI', '2026-04-10', '2026-03']
  let calls = 0
  const request = async (url, options) => {
    calls++
    assert.equal(url, samples[0].source)
    assert.equal(options.redirect, 'error')
    assert.match(options.headers['User-Agent'], /researcher@example.org/)
    return new Response(cpi)
  }
  const result = await fetchArchive(...args, 'researcher@example.org', request)
  assert.ok(matchesSample(result, samples[0]))
  assert.doesNotMatch(JSON.stringify(result), /example.org/)
  for (const value of ['a@b.org\r\nHost: fake', 'a@b.org extra', 'nobody']) {
    await assert.rejects(fetchArchive(...args, value, request), /check_manually/)
  }
  assert.equal(calls, 1)
  await assert.rejects(fetchArchive(...args, '', async () => new Response('', { status: 403 })), /http_403/)
})

test('按日期生成官方归档链接并核对两份首发样本', () => {
  for (const release of [parseCpi(cpi), parseJobs(jobs)]) {
    assert.ok(matchesSample(release, samples.find(x => x.event === release.event)))
    assert.equal(release.consensus, null)
  }
  assert.throws(() => archive('US-CPI', '2026-02-30'))
  assert.throws(() => archive('https://example.org', '2026-04-01'))
  assert.equal(matchesSample(parseCpi(cpi.replace('0599', '0600')), samples[0]), false)
})

test('拒收错误期次、矛盾的环比方向、核心缺值、错版表头和拼接稿', () => {
  for (const input of [cpi.replace('MARCH', 'MAY'), cpi.replace('8:30', '9:30'), cpi.replace('increased', 'decreased'),
    cpi.replace('2.6', '-'), cpi.replace('Mar.', 'Feb.'), cpi + jobs, '<html>Access Denied</html>']) {
    assert.throws(() => parseCpi(input), /check_manually/)
  }
  const negative = parseCpi(cpi.replace('increased', 'decreased').replace('| 0.9', '| -0.9'))
  assert.equal(negative.seasonalMoM.headline, -0.9)
})

test('非农修订方向、差额与前两个月份必须对应', () => {
  assert.deepEqual(parseJobs(jobs).revisions.map(r => r.after), [160000, -133000])
  for (const raw of [jobs.replace('down', 'up'), jobs.replace('41,000', '42,000'), jobs.replace('January', 'December')]) {
    assert.throws(() => parseJobs(raw))
  }
})

function pair(event, date, html, pdf) {
  const url = archive(event, date)
  return { html: { url, text: html }, pdf: { url: url.replace('.htm', '.pdf'), text: pdf } }
}
const prose = cpi.split('Table A.')[0].trim() +
  ', after rising 0.3 percent in February. Over the last 12 months, the all items index increased 3.3 percent before seasonal adjustment. ' +
  'The index for all items less food and energy rose 0.2 percent in March. ' +
  'The all items index rose 3.3 percent for the 12 months ending March, after rising 2.4 percent for the 12 months ending February. ' +
  'The all items less food and energy index rose 2.6 percent over the year, following a 2.5-percent increase over the 12 months ending February.'
const twoCopies = pair('US-CPI', '2026-04-10', prose + ' Table A.' + cpi.split('Table A.')[1], prose)
const compareCpi = docs => compareCopies('US-CPI', '2026-04-10', '2026-03', docs)

test('BLS 403 与 429 仅保留标准参考号及重试提示，不记录错误页或自动重试', async () => {
  for (const status of [403, 429]) {
    let count = 0
    const result = await diagnoseArchive('US-CPI', '2026-04-10', '2026-03', '', async () => {
      count++
      return new Response('Access Denied private Reference #18.deadbeef.1798391065.1234ab', {
        status, headers: { 'Retry-After': '600' },
      })
    })
    assert.equal(count, 1)
    assert.equal(result.reference, '18.deadbeef.1798391065.1234ab')
    assert.equal(result.automaticRetry, false)
    assert.equal(result.outcome, 'pending_sync')
    assert.equal(result.retryAfterSeconds, 600)
    assert.doesNotMatch(JSON.stringify(result), /private|Access Denied/)
  }
  const check = raw => diagnoseArchive('US-CPI', '2026-04-10', '2026-03', '', async () => new Response(raw))
  assert.equal((await check('Access Denied')).outcome, 'check_manually')
  assert.equal((await check(cpi)).outcome, 'release_parsed')
})

test('本地 PDF 正文与原稿样本核对，表 A 缺失的前值保持空，不冒充直连', () => {
  const local = text => checkPdfText('US-CPI', '2026-04-10', '2026-03', text, samples)
  const result = local(prose)
  assert.equal(result.directAccessVerified, false)
  assert.equal(result.confirmsFirstRelease, false)
  assert.equal(result.release.source, undefined)
  assert.equal(result.release.seasonalMoM.previousCore, null)
  assert.equal(result.comparison, 'available_fields_match')
  assert.equal(local(prose.replace('0599', '0600')).outcome, 'check_manually')
  assert.equal(local(prose.replace('2.6 percent', '2.3 percent')).comparison, 'different')
  assert.throws(() => local(jobs))
  assert.throws(() => local('HTTP 403'))
  const nfp = checkPdfText('US-NFP', '2026-04-03', '2026-03', jobs, samples)
  assert.equal(nfp.comparison, 'available_fields_match')
  assert.equal(nfp.release.revisions[1].after, -133000)
})

test('两版同号同日并交叉核对表 A 和正文，只标注输入一致，不自动认定首发', () => {
  const result = compareCpi(twoCopies)
  assert.equal(result.outcome, 'copies_agree')
  assert.equal(result.confirmsFirstRelease, false)
  assert.equal(result.provenance, 'caller_supplied')
  assert.deepEqual(result.release.unadjustedYoY, { headline: 3.3, core: 2.6, previousHeadline: 2.4, previousCore: 2.5 })
  assert.ok(matchesSample(result.release, samples[0]))
  result.release.unadjustedYoY.previousCore = 0
  assert.equal(matchesSample(result.release, samples[0]), false)
})

test('错版、伪造域名、口径冲突、异月前值、重复表和未标注时点均转人工核对', () => {
  for (const [key, field, find, replacement] of [
    ['pdf', 'url', 'www.bls.gov', 'www.bls.gov.invalid'], ['html', 'url', '0410', '0411'],
    ['pdf', 'text', '0599', '0598'], ['pdf', 'text', '2.5-', '2.3-'], ['pdf', 'text', 'February', 'January'],
    ['html', 'text', '8:30', '8:00'], ['html', 'text', '| 3.3', '| 3.1'],
    ['html', 'text', '2.6 percent', '2.5 percent'], ['html', 'text', 'Table A.', twoCopies.html.text + ' Table A.'],
    ['pdf', 'text', 'before seasonal adjustment', 'after seasonal adjustment'],
  ]) {
    const docs = structuredClone(twoCopies)
    docs[key][field] = docs[key][field].replace(find, replacement)
    assert.throws(() => compareCpi(docs), /check_manually/)
  }
  assert.throws(() => compareCpi({ html: twoCopies.html }))
  assert.throws(() => compareCpi({ ...twoCopies, pdf: { ...twoCopies.pdf, text: twoCopies.html.text } }))
})

test('负环比及两项缺失的上月同比保持原样，缺少其中一项则拦截', () => {
  const docs = structuredClone(twoCopies)
  for (const item of [docs.html, docs.pdf]) {
    item.text = item.text.replace('increased 0.9', 'decreased 0.9').replace('| 0.9', '| -0.9')
      .replace(', after rising 2.4 percent for the 12 months ending February', '')
      .replace(', following a 2.5-percent increase over the 12 months ending February', '')
  }
  const { release } = compareCpi(docs)
  assert.equal(release.seasonalMoM.headline, -0.9)
  assert.equal(release.unadjustedYoY.previousHeadline, null)
  assert.equal(release.unadjustedYoY.previousCore, null)
  for (const item of [docs.html, docs.pdf]) item.text = item.text.replace('ending March.',
    'ending March, after rising 2.4 percent for the 12 months ending February.')
  assert.throws(() => compareCpi(docs))
})

test('非农双版本分别核验两项修订，不接受算术自洽的另一版或矛盾的重复首报', () => {
  const compare = pdf => compareCopies('US-NFP', '2026-04-03', '2026-03', pair('US-NFP', '2026-04-03', jobs, pdf))
  const copy = jobs.replace('--', '—')
  assert.ok(matchesSample(compare(copy).release, samples[1]))
  assert.throws(() => compare(copy.replace('34,000', '35,000').replace('160,000', '161,000')))
  assert.throws(() => compare(copy + ' Total nonfarm payroll employment decreased by 178,000 in March.'))
})

const labels = ['CPIAUCSL', 'CPILFESL', 'CPIAUCNS', 'CPILFENS']
const header = 'observation_date,' + labels.map(s => s + '_20260410').join(',')
const fixture = [header, '2025-02-01,90,90,100,100', '2025-03-01,90,90,100,100',
  '2026-01-01,100,100,99,99', '2026-02-01,100,100,101,102', '2026-03-01,99,102,104,105'].join('\n')
const rates = (s, previous = true) => readLevels(s, 'US-CPI', '2026-03', '2026-04-10', previous)

test('独立计算季调环比和未季调同比，允许零增速，按月份定位而非数组偏移', () => {
  assert.deepEqual(rates(fixture), [-1, 4, 2, 5, 0, 1, 0, 2])
  const absent = fixture.replace('90,90,100,100', '90,90,,')
  assert.deepEqual(rates(absent, false), [-1, 4, 2, 5])
  assert.throws(() => rates(absent))
})

test('版本、缺失、重复、零基数、未来行和列顺序不明时停止', () => {
  for (const csv of [fixture.replace('20260410', '20260508'), fixture.replace('CPIAUCSL', 'CPIAUCNS'),
    fixture.replace('99,102,104', '.,102,104'), fixture.replace('100,100,101', '0,100,101'),
    fixture + '\n2026-03-01,1,2,3,4', fixture + '\n2026-05-01,1,2,3,4']) assert.throws(() => rates(csv))
  for (const stamp of ['2026-02-30', '2026-03-31', '2099-04-01', '']) {
    assert.throws(() => studyCase('US-CPI', '2026-03', stamp))
  }
  assert.throws(() => studyCase('other', '2026-03', 'latest'))
})

test('非农序列千人换算为人，现行值不能冒充某日发布', async () => {
  const csv = 'observation_date,PAYEMS\n2026-02-01,1003\n2026-03-01,1001\n2026-06-01,1999'
  const rows = []
  await study(async (url, options) => {
    assert.equal(url.hostname, 'fred.stlouisfed.org')
    assert.equal(options.redirect, 'error')
    return new Response(csv, { headers: { 'Content-Type': 'application/csv' } })
  }, s => rows.push(JSON.parse(s)), async () => {}, [studyCase('US-NFP', '2026-03', 'latest')])
  assert.equal(rows[0].result, 'series_only')
  assert.equal(rows[0].derived.seasonalPayrollChange, -2000)
  assert.equal(rows[0].confirmsRelease, false)
  assert.equal(rows[0].eligibleForModel, false)
  assert.equal(rows[0].vintage, null)
})

test('差异报告非零，批次不打印原值；限流立即停且不把网页当 CSV', async () => {
  const rows = []
  const check = async response => study(async () => response, s => rows.push(JSON.parse(s)), async () => {},
    [['US-CPI', '2026-03', '2026-04-10', [0, 4, 2, 5]]])
  assert.equal(await check(new Response(fixture, { headers: { 'Content-Type': 'text/csv' } })), false)
  assert.equal(rows[0].matched, 3)
  assert.equal(rows[0].result, 'difference')
  assert.equal(rows[0].derived, undefined)
  assert.equal(await check(new Response('<html>login</html>')), false)
  assert.equal(await study(async () => new Response(null, { status: 429 }), s => rows.push(JSON.parse(s))), false)
  assert.equal(rows.length, 3)
  assert.equal(rows[2].status, 429)
})

test('行情和日历只留字段与时间，不暴露报价、正文或将事件时间认作调查时点', () => {
  const row = summarize({ content: [{ text: JSON.stringify({ time_key: '1798084800000', market_state: 'CLOSED',
    event_time: '2026-04-10', predictive: 0, previous: null, announce: 12345, close: 12345, title: '不要输出' }) }] })
  assert.deepEqual(row.fields, ['announce', 'event_time', 'market_state', 'predictive', 'time_key'])
  assert.deepEqual(row.times, ['1798084800000'])
  assert.doesNotMatch(JSON.stringify(row), /12345|不要输出/)
  assert.equal(summarize({ isError: true, text: '私有信息' }).result, 'tool_error')
})

test('个人核对入口只在官方不可达时另取同日截面，保留待同步状态', async () => {
  const { checkDated } = await import('./sources.mjs')
  const calls = []
  const result = await checkDated('US-CPI', '2026-03', '2026-04-10', async url => {
    calls.push(new URL(url).hostname)
    if (calls.length === 1) return new Response(null, { status: 403 })
    assert.equal(url.searchParams.get('vintage_date'), Array(4).fill('2026-04-10').join(','))
    return new Response(fixture, { headers: { 'Content-Type': 'text/csv' } })
  })
  assert.deepEqual(calls, ['www.bls.gov', 'alfred.stlouisfed.org'])
  assert.equal(result.outcome, 'pending_sync')
  assert.equal(result.release, undefined)
  assert.equal(result.personalStudy.confirmsRelease, false)
  assert.equal(result.personalStudy.derived.seasonalMoM.headline, -1)
})

test('原文可用只请求一次，内容不符不以其他来源覆盖', async () => {
  const { checkDated } = await import('./sources.mjs')
  for (const doc of [cpi, 'wrong period']) {
    let n = 0
    const result = await checkDated('US-CPI', '2026-03', '2026-04-10', async () => { n++; return new Response(doc) })
    assert.equal(n, 1)
    assert.equal(result.outcome, doc === cpi ? 'release_parsed' : 'check_manually')
    assert.equal(result.personalStudy, undefined)
  }
})
