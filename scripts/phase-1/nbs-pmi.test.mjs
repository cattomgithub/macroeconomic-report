import test from 'node:test'
import assert from 'node:assert/strict'
import { fetchPmiRelease } from './nbs-pmi.mjs'

const root = 'https://www.stats.gov.cn/sj/zxfb/'
const path = '202611/t20261130_1965955.html'
const url = root + path
const period = '2026-11', day = '2026-11-30'
const title = '2026年11月中国采购经理指数运行情况'
const pub = '2026/11/30 09:30'
const now = () => Date.parse('2026-11-30T01:31:00Z')
const page = text => new Response(text, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } })
const row = (...values) => '<tr>' + values.map(v => '<td>' + v + '</td>').join('') + '</tr>'
const content = '<p>11 月份，制造业采购经理指数（<b> PMI </b>）为 49.4% ，</p>' +
  '表 1 中国制造业 PMI 及构成指数（经季节调整）<table>' +
  row('单位：&nbsp;%') + row('', 'PMI', '') + row('生产', '新订单', '原材料 库存', '从业人员', '供应商 配送时间') +
  row('2025 年 11 月', '49.2', '50.0', '49.2', '47.3', '48.4', '50.1') +
  row('2026 年 11 月', '49.4', '50.5', '49.4', '47.8', '48.3', '50.1') + '</table>'
const html = '<title>' + title + ' - 国家统计局</title><meta name="ArticleTitle" content="' + title +
  '"><meta name="PubDate" content="' + pub + '"><h1><script>document.write("ignored")</script></h1>' + pub + content
const article = (body, overrides = {}) => fetchPmiRelease(period, day, { now, url, request: async () => page(body), ...overrides })
const anchor = href => '<a class="fl pc_1600" href="' + href + '" target="_blank" title=\'' + title + '\'>正文</a>'

test('同一期目录链接按 URL 去重，绕过解读、脚本和注释，仅请求目录和正确原稿', async () => {
  const seen = []
  const index = '<a href="./bad" title="解读' + title + '">解读</a><!--' + anchor('./bad') + '-->' +
    '<script>' + anchor('./fake') + '</script>' + anchor('./' + path) + anchor(url)
  const result = await fetchPmiRelease(period, day, { now, request: async (target, opts) => {
    seen.push([target, opts.redirect])
    return page(target === root ? index : html + content)
  } })
  assert.deepEqual(seen, [[root, 'error'], [url, 'error']])
  assert.deepEqual(result, { result: 'verified', value: 49.4, period, day, source: url,
    observedAt: '2026-11-30T01:31:00.000Z', publishedAt: '2026-11-30T09:30:00+08:00' })
})

test('直接指定官方原稿，按发布日期定位网址，允许报告期与发布日期跨月', async () => {
  const delayed = 'https://www.stats.gov.cn/sj/zxfbhjd/202612/t20261201_1234567.html'
  const calls = []
  const result = await fetchPmiRelease(period, '2026-12-01', {
    url: delayed, now: () => Date.parse('2026-12-01T09:30:00+08:00'),
    request: async target => { calls.push(target); return page(html.replaceAll(pub, '2026/12/01 09:30')) },
  })
  assert.deepEqual(calls, [delayed])
  assert.equal(result.result, 'verified')
  assert.equal(result.period, period)
  assert.equal(result.publishedAt, '2026-12-01T09:30:00+08:00')
})

test('禁止错站、非定日、带参数、路径穿越、错期与无效日期，未来日程未到不请求', async () => {
  let count = 0
  const request = async () => { count++; return page(html) }
  for (const source of ['http://www.stats.gov.cn/' + path, url + '?query', url + '#frag', url + '/..',
    url.replace('.gov.cn', '.gov.cn.invalid'), url.replace('www.', 'other.'), url.replace('20261130', '20261129')]) {
    assert.deepEqual(await fetchPmiRelease(period, day, { url: source, request, now }), { result: 'check_manually' })
  }
  for (const [month, date] of [['2026-12', day], [period, '2026-11-31'], ['2026-00', day]]) {
    assert.deepEqual(await fetchPmiRelease(month, date, { request, now }), { result: 'check_manually' })
  }
  assert.deepEqual(await fetchPmiRelease(period, day, { request, now: () => Date.parse('2026-11-29T15:59:59Z') }),
    { result: 'pending_sync' })
  assert.equal(count, 0)
})

test('目录中多个不同地址、错误日期与外部链接均停止，链接尚未出现则待同步', async () => {
  for (const index of [anchor('./' + path) + anchor(url.replace('5955', '5956')), anchor('https://invalid.example/' + path),
    anchor('//www.stats.gov.cn/sj/zxfb/' + path), anchor('../zxfb/' + path), anchor('./' + path.replace('1130', '1129')), '']) {
    let count = 0
    const result = await fetchPmiRelease(period, day, { now, request: async () => { count++; return page(index) } })
    assert.deepEqual(result, { result: index ? 'check_manually' : 'pending_sync' })
    assert.equal(count, 1)
  }
})

test('不接受发布前页面、错标题、时点冲突、行错位、季调和单位不明、桌面及移动版矛盾', async () => {
  assert.deepEqual(await article(html, { now: () => Date.parse('2026-11-30T01:29:59Z') }), { result: 'check_manually' })
  for (const body of [html.replace(title, title + '解读'), html.replace(pub, '2026/11/30 09:29'),
    html.replace('11 月份', '10 月份'), html.replace('制造业采购', '非制造业采购'), html.replace('49.4%', '49.3%'),
    html.replace('经季节调整', '未经季节调整'), html.replace('单位：&nbsp;%', '单位：万亿元'), html.replace('>PMI<', '>生产<'),
    html.replace('2026 年 11 月', '2025 年 11 月'), html.replace('>49.4<', '>50.5<'), html.replace('>49.4<', '><'),
    html.replaceAll('49.4', '101.1'), html + content.replaceAll('49.4', '49.7'), '<script>' + html + '</script>']) {
    assert.deepEqual(await article(body), { result: 'check_manually' })
  }
})

test('网络失败、错误状态及限流不重试，错误内容不可见', async () => {
  for (const response of [null, new Response('private', { status: 302 }), new Response('private', { status: 403 }),
    new Response('private', { status: 429 }), new Response(html)]) {
    let count = 0
    const result = await fetchPmiRelease(period, day, { now, url, request: async () => {
      count++
      if (!response) throw Error('private')
      return response
    } })
    assert.equal(count, 1)
    assert.deepEqual(result, { result: response?.status === 200 ? 'check_manually' : 'pending_sync' })
  }
})
