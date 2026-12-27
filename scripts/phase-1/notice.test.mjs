import test from 'node:test'
import assert from 'node:assert/strict'
import { checkNotices } from './notice.mjs'

const did = 'did:plc:dzpnwlfj7kwi32oxkhxm4dbr'
const base = 'https://www.bls.gov/news.release/'
const received = () => Date.parse('2026-12-11T18:00:00.000Z')
const target = ['US-CPI', '2026-11', '2026-12-10']
function entry(key = '3n4cyhc2zg22w', text = 'November CPI secret', link = 'cpi.nr0.htm',
  createdAt = '2026-12-10T13:31:04.000Z') {
  return { post: {
    uri: 'at://' + did + '/app.bsky.feed.post/' + key, author: { did, handle: 'usbls.bsky.social' },
    record: { $type: 'app.bsky.feed.post', text, createdAt, facets: [
      { features: [{ $type: 'app.bsky.richtext.facet#link', uri: base + link }] },
      { features: [{ $type: 'app.bsky.richtext.facet#tag', tag: 'private' }] },
    ] },
    indexedAt: new Date(Date.parse(createdAt) + 2000).toISOString(),
  } }
}
const probe = (feed, args = target) => checkNotices(args, async () => Response.json({ feed }), received)

test('官方发布通知每类只选最近一日，区分滚动链接、定日链接和三个观测时刻', async () => {
  const earlier = entry('3mzxkejqbik2a', 'CPI for October', 'archives/cpi_11102026.htm', '2026-11-10T13:31:00Z')
  const jobs = entry('3n3tvlyaxh22z', 'Nov. payroll test', 'empsit.nr0.htm', '2026-12-04T13:32:00Z')
  const feed = [earlier, jobs, entry()]
  const result = await probe(feed, [])
  assert.equal(result.outcome, 'notice_observed')
  assert.equal(result.confirmsRelease, false)
  assert.equal(result.confirmsFirstRelease, false)
  assert.equal(result.observedAt, '2026-12-11T18:00:00.000Z')
  assert.deepEqual(result.notices.map(r => [r.event, r.period]), [['US-CPI', '2026-11'], ['US-NFP', '2026-11']])
  assert.equal(result.notices[0].source, 'https://bsky.app/profile/usbls.bsky.social/post/3n4cyhc2zg22w')
  assert.equal(result.notices[0].postedAt, '2026-12-10T13:31:04.000Z')
  assert.equal(result.notices[0].indexedAt, '2026-12-10T13:31:06.000Z')
  assert.equal(result.notices[0].linkKind, 'rolling')
  assert.doesNotMatch(JSON.stringify(result), /private|secret|test/)
  const dated = await probe(feed, ['US-CPI', '2026-10', '2026-11-10'])
  assert.equal(dated.notices[0].linkKind, 'dated')
  assert.equal(dated.notices[0].link, base + 'archives/cpi_11102026.htm')
  assert.equal((await probe([jobs], [])).outcome, 'not_found_in_page')
})

test('假冒账号、转载、回复、引用、预告、错表和非官方链接均不能当作匹配通知', async () => {
  for (const mutate of [
    item => { item.reason = { $type: 'repost' } },
    item => { item.post.author.did = 'did:plc:other' },
    item => { item.post.author.handle = 'other.bsky.social' },
    item => { item.post.uri = item.post.uri.replace(did, 'did:plc:other') },
    item => { item.post.uri += '/../../' },
    item => { item.post.record.reply = {} },
    item => { item.post.record.embed = { record: {} } },
    item => { item.post.record.text = 'November CPI delayed' },
    item => { item.post.record.text = 'November CPI will be released tomorrow' },
    item => { item.post.record.text = 'October CPI' },
    item => { item.post.record.text = 'November 2025 CPI' },
    item => { item.post.record.text = 'November payrolls' },
    item => { item.post.record.facets[0].features[0].uri = base + 'archives/cpi_12112026.htm' },
    item => { item.post.record.facets[0].features[0].uri = 'https://www.bls.gov.example.org/news.release/cpi.nr0.htm' },
    item => { item.post.record.facets[0].features[0].uri = base + 'cpi.nr0.htm?secret' },
    item => { item.post.record.facets.push(item.post.record.facets[0]) },
    item => { item.post.record.facets[0].features[0].$type = 'tag' },
  ]) {
    const item = entry()
    mutate(item)
    assert.deepEqual((await probe([item])).notices, [])
  }
  assert.equal((await probe([entry(), entry('3n4cyhc2zg22x')])).outcome, 'check_manually')
})

test('纽约夏令时与冬令时均按当地 08:30 核对，排除未来、错日及倒序时间', async () => {
  for (const [args, day, hour, month] of [
    [target, '2026-12-10', '13', 'November'],
    [['US-CPI', '2026-03', '2026-04-10'], '2026-04-10', '12', 'March'],
    [['US-CPI', '2025-12', '2026-01-13'], '2026-01-13', '13', 'December'],
  ]) {
    const notice = time => entry(undefined, month + ' CPI', undefined, day + 'T' + hour + time)
    assert.equal((await probe([notice(':29:59Z')], args)).notices.length, 0)
    assert.equal((await probe([notice(':30:00Z')], args)).notices.length, 1)
  }
  const item = entry()
  assert.equal((await probe([item], ['US-CPI', '2026-11', '2026-12-09'])).notices.length, 0)
  for (const timestamp of ['2026-12-10T13:30:00Z', '2026-12-12T00:00:00Z', '2026-02-30T00:00:00Z', null]) {
    item.post.indexedAt = timestamp
    assert.equal((await probe([item])).notices.length, 0)
  }
})

test('固定免登录接口只读一页，拒绝跳转，不访问帖子链接或将上游错误返回给调用者', async () => {
  for (const response of [Response.json({ feed: [entry()] }), Response.json({ error: 'secret' }),
    new Response('secret', { status: 403 }), new Response('secret', { status: 429 }),
    new Response('<html>secret</html>'), null]) {
    const calls = []
    const result = await checkNotices(target, async (url, options) => {
      calls.push([url, options])
      if (!response) throw Error('secret')
      return response
    }, received)
    assert.equal(calls.length, 1)
    assert.equal(calls[0][0], 'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=usbls.bsky.social&filter=posts_no_replies&limit=80')
    assert.equal(calls[0][1].redirect, 'error')
    assert.deepEqual(Object.keys(calls[0][1].headers), ['User-Agent'])
    assert.doesNotMatch(JSON.stringify(result), /secret/)
    assert.equal(result.confirmsRelease, false)
    if (response?.status !== 200) assert.equal(result.outcome, 'notice_unavailable')
  }
  let count = 0
  for (const args of [['US-CPI'], ['US-CPI', '2026-11', '2026-02-30'], ['US-CPI', '2026-01', '2026-02-30'],
    ['US-CPI', '2026-10', '2026-12-10'], ['OTHER', '2026-11', '2026-12-10']]) {
    await assert.rejects(checkNotices(args, () => { count++ }), /usage/)
  }
  assert.equal(count, 0)
})
