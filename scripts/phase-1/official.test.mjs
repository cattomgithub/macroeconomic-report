import test from 'node:test'
import assert from 'node:assert/strict'
import { verifyOfficial } from './official.mjs'
import { replayEvent, samples } from './benchmark.mjs'

const early = '31 March 2026 Next release: 16 April 2026. Euro area annual inflation is expected to be ' +
  '2.5% in March 2026, up from 1.9% in February according to a flash estimate from Eurostat.'
const full = '16 April 2026 Next release: 20 May 2026. The euro area annual inflation rate was ' +
  '2.6% in <b>March 2026</b>, up from 1.9% in February. The euro area flash estimate for March 2026, ' +
  'published on 31 March 2026 , was 2.5 %.'
const afre = '2026年一季度金融统计数据报告 2026-04-13 17:00:00 初步统计，2026年3月末社会融资规模存量为456.46万亿元，同比增长7.9%。' +
  '初步统计，2026年一季度社会融资规模增量累计为14.83万亿元，比上年同期少3545亿元。'
const html = t => new Response(t, { headers: { 'Content-Type': 'text/html;charset=UTF-8' } })
const pass = { verdict: 'pass', issue: 'none', finding: 'clear', focus: 'clear', reason: '合格' }

test('欧元区须同时取得两份定日原稿，核对上期同比及终稿所引初值，忽略隐藏脚本', async () => {
  const seen = []
  const { audit, sample } = await verifyOfficial('hicp-march', async (url, opts) => {
    assert.equal(opts.redirect, 'error')
    seen.push(url)
    return html(seen.length === 1 ? early : full)
  })
  assert.deepEqual(sample.source, seen)
  assert.deepEqual(audit.responses, [200, 200])
  assert.match(sample.facts, /初值为 2.5%.*终值为 2.6%.*上修 0.1 个百分点.*高 0.7 个百分点/)
  for (const wrong of [full.replace('euro area annual', 'European Union annual'), full.replace('1.9', '1.8'),
    full.replace('2.5', '2.4'), full.replace('16 April', '17 April'), '<script>' + full + '</script>',
    full + ' ' + full.replace('2.6%', '2.7%')]) {
    const result = await verifyOfficial('hicp-march', async url => html(url.endsWith('31032026-ap') ? early : wrong))
    assert.equal(result.audit.result, 'check_manually')
    assert.equal(result.sample, undefined)
  }
})

test('社融必须核实初步统计、发布日期、期末余额、累计增量、比较方向与单位', async () => {
  const result = await verifyOfficial('afre-q1', async () => html(afre))
  assert.match(result.sample.facts, /一季度.*累计.*14.83 万亿元.*少 3545 亿元.*3 月末.*456.46 万亿元/)
  for (const [original, wrong] of [['一季度社会融资', '3月社会融资'], ['同比增长', '环比增长'],
    ['少3545亿元', '多3545亿元'], ['17:00', '16:59'], ['初步统计', '最终统计'], ['万亿元', '亿元']]) {
    assert.equal((await verifyOfficial('afre-q1', async () => html(afre.replace(original, wrong)))).sample, undefined)
  }
})

test('取稿遇限流、异常页面、网络失败、口径不符均在生成前停止，不将网页或错误消息发送给模型', async () => {
  for (const request of [async () => new Response('', { status: 429 }), async () => new Response(afre),
    async () => html('secret'), async () => { throw Error('secret') }]) {
    const records = []
    let calls = 0
    assert.equal(await replayEvent(() => { calls++ }, r => records.push(r), undefined, undefined, 'afre-q1', request), false)
    assert.equal(calls, 0)
    assert.equal(records[0].result, 'check_manually')
    assert.doesNotMatch(JSON.stringify(records), /secret/)
  }
})

test('取稿进入端到端计时，审阅仅收核实后的事实与判断，已通过不再重写', async () => {
  const records = [], calls = [], copies = []
  let time = 0
  const success = await replayEvent(async (role, prompt) => {
    calls.push({ role, prompt })
    time += 23
    return role === 'commentary' ? { body: '甲'.repeat(135) } : pass
  }, x => records.push(x), () => time, text => copies.push(text), 'afre-q1',
  async () => { time += 81; return html(afre + '<i>不可信页面文本</i>') })
  assert.ok(success)
  assert.equal(calls.length, 2)
  assert.equal(copies.length, 1)
  assert.equal(records[1].elapsedMs, 127)
  assert.doesNotMatch(JSON.stringify(calls), /不可信页面文本/)
  assert.ok(calls[1].prompt.includes(JSON.stringify(copies[0])))
})

test('不同报告互相隔离，退修后仅复审一次，超长即使审阅通过也不输出', async () => {
  for (const id of Object.keys(samples)) {
    const calls = [], copies = [], records = []
    await replayEvent(async (role, prompt) => {
      calls.push(prompt)
      if (role === 'commentary') return { body: '甲'.repeat(370) }
      return calls.length === 2 ? { ...pass, verdict: 'revise', reason: '内部修改意见' } : pass
    }, r => records.push(r), undefined, text => copies.push(text), id)
    assert.equal(calls.length, 4)
    assert.ok(calls.every(p => p.includes(samples[id].source)))
    assert.match(calls[2], /内部修改意见/)
    assert.doesNotMatch(calls[3], /内部修改意见/)
    assert.equal(copies.length, 0)
    assert.equal(records[1].outcome, 'facts_only')
  }
  await assert.rejects(replayEvent(null, null, undefined, undefined, 'constructor'), /unknown_sample/)
})
