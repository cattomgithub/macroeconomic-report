import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { cpiEvidence, cpiFacts, decode, execute, failure, measure, ready, replayCpi } from './benchmark.mjs'

const releases = JSON.parse(readFileSync(new URL('../../docs/phase-1/releases.json', import.meta.url), 'utf8'))
const samples = id => releases.filter(r => r.event === id)

test('目标机启动参数仅允许指定组合，不能绕过授权或对合成任务输出稿件', () => {
  const script = new URL('./mac-session.sh', import.meta.url).pathname
  for (const args of [['cpi'], ['cpi', '--show-reviewed'], ['run', '--quota-confirmed', '--show-reviewed'],
    ['cpi', '--quota-confirmed', '--other'], ['futunn-auth', 'x'], ['futunn;false']]) {
    const result = spawnSync('/bin/sh', [script, 'test', ...args], { env: { PATH: '/nonexistent' } })
    assert.equal(result.status, 2)
  }
})

test('仓库样稿保留已审的 374 字符、事实段、分项和报告出处', () => {
  const file = readFileSync(new URL('../../docs/phase-1/cpi-replay.md', import.meta.url), 'utf8')
  const body = file.split('\n').filter(l => l.startsWith('> ')).map(s => s.slice(2)).join('\n')
  assert.equal(Array.from(body).length, 374)
  assert.ok(body.includes(cpiFacts().text))
  assert.ok(file.includes(cpiEvidence.source))
  assert.match(body, /10.9% 和 21.2%.*贡献接近四分之三/)
})

test('六类发布和八份原文都有报告期、时间依据、单位与独立出处', () => {
  assert.equal(new Set(releases.map(r => r.event)).size, 6)
  assert.equal(new Set(releases.map(r => r.source)).size, 8)
  for (const item of releases) {
    assert.equal(new URL(item.source).protocol, 'https:')
    assert.match(item.period, /^2026-(03|Q1)$/)
    assert.ok(['schedule', 'embargo', 'page'].includes(item.timeBasis))
    assert.match(item.date, /^2026-\d\d-\d\d$/)
    assert.match(item.time, /^\d\d:\d\d$/)
    assert.ok(Intl.supportedValuesOf('timeZone').includes(item.zone))
    assert.equal(item.consensus, null)
    assert.ok(item.observations.every(o => Number.isFinite(o.value) && o.measure && o.unit && o.basis))
  }
})

test('同批 CPI 四个口径，社融累计与期末余额均不能作为单月增量', () => {
  assert.equal(samples('US-CPI').length, 1)
  assert.deepEqual(samples('US-CPI')[0].observations.map(o => o.value), [0.9, 3.3, 0.2, 2.6])
  const [flow, stock] = samples('CN-AFRE')[0].observations
  assert.match(flow.basis, /累计/)
  assert.match(stock.basis, /月末/)
  assert.equal(flow.previous, null)
})

test('非农两期修订合计少 7000 人，HICP 和日本 GDP 初值仍可追溯', () => {
  assert.equal(samples('US-NFP')[0].revisions.reduce((n, r) => n + r.after - r.before, 0), -7000)
  for (const event of ['EA-HICP', 'JP-GDP']) {
    const [first, second] = samples(event)
    assert.ok(first.date < second.date)
    assert.equal(first.period, second.period)
    assert.equal(second.revisions[0].before, first.observations.at(-1).value)
    assert.equal(second.revisions[0].after, second.observations.at(-1).value)
  }
})

test('解析 CLI 封装，不接受空稿、非结构化意见或额外字段', () => {
  assert.deepEqual(decode('{"result":"{\\"body\\":\\"合成稿\\"}"}', 'draft'), { body: '合成稿' })
  for (const text of ['{"body":" "}', '[]', 'null', '文本']) assert.throws(() => decode(text, 'draft'), /invalid_format/)
  for (const text of ['{"verdict":"pass"}', '{"verdict":"pass","reason":"合格","extra":true}', 'pass']) {
    assert.throws(() => decode(text, 'review'), /invalid_format/)
  }
  assert.equal(failure('401 Unauthorized'), 'auth')
  assert.equal(failure('429 resource_exhausted'), 'quota')
  assert.throws(() => decode('{"error":"quota exhausted"}', 'review'), /quota/)
})

test('三组任务各撰写和独立审阅一次，返修只引用短稿，日志无正文', async () => {
  const calls = [], records = []
  let clock = 0
  const ok = await measure(async (role, prompt) => {
    calls.push([role, prompt])
    clock += role === 'draft' ? 20 : 30
    return role === 'draft'
      ? { body: ('测试正文' + calls.length).padEnd(calls.length === 3 ? 2000 : 300, '字') }
      : { verdict: 'pass', issue: 'none', reason: '测试意见' }
  }, x => records.push(x), () => clock)
  assert.ok(ok)
  assert.deepEqual(calls.map(c => c[0]), ['draft', 'review', 'draft', 'review', 'draft', 'review'])
  assert.match(calls[4][1], /测试正文1/)
  assert.match(calls[4][1], /测试意见/)
  assert.doesNotMatch(calls[4][1], /测试正文3/)
  assert.doesNotMatch(calls[5][1], /测试意见/)
  assert.deepEqual(records.map(r => r.kind), ['short', 'long', 'revision'])
  assert.deepEqual(records.map(r => r.queueMs), [0, 50, 50])
  assert.ok(records.every(r => r.totalMs === r.queueMs + 50 && r.draftMs === 20 && r.reviewMs === 30))
  assert.doesNotMatch(JSON.stringify(records), /测试正文|测试意见/)
})

for (const error of ['auth', 'quota', 'timeout', 'invalid_format', 'unavailable', 'sensitive error details']) {
  for (const failedAt of ['draft', 'review']) {
    test(failedAt + ' ' + error + ' 时停止，不重试或暴露初稿', async () => {
      const records = []
      let count = 0
      const ok = await measure(async role => {
        count++
        if (role === failedAt) throw new Error(error)
        return { body: '未审稿件' }
      }, r => records.push(r))
      assert.equal(ok, false)
      assert.equal(count, failedAt === 'draft' ? 1 : 2)
      assert.equal(records.length, 1)
      assert.equal(records[0].outcome, 'facts_only')
      assert.equal(records[0].verdict, null)
      assert.equal(records[0].failedAt, failedAt)
      assert.doesNotMatch(JSON.stringify(records), /未审稿件|sensitive/)
    })
  }
}

test('要求返修的意见不能当作通过', async () => {
  const records = []
  const ok = await measure(async role => role === 'draft' ? { body: '旧稿'.repeat(150) } : { verdict: 'revise', issue: 'numbers', reason: '需核实' },
    r => records.push(r))
  assert.equal(ok, false)
  assert.ok(records.every(r => r.outcome === 'facts_only' && r.issue === 'numbers'))
  assert.doesNotMatch(JSON.stringify(records), /需核实/)
})

test('目标设备、当前会话、模型和额度缺一时不发起撰写', () => {
  const info = {
    macMini: true, consoleUser: true, writerListed: true, chatGptLogin: true, reviewerHighCached: true,
    geminiRemaining: [{ window: 'week', percent: 78 }, { window: 'short', percent: 100 }],
  }
  assert.ok(ready(info))
  for (const key of ['macMini', 'consoleUser', 'writerListed', 'chatGptLogin', 'reviewerHighCached']) {
    assert.ok(!ready({ ...info, [key]: false }))
  }
  assert.ok(!ready({ ...info, geminiRemaining: [] }))
  assert.ok(!ready({ ...info, geminiRemaining: [info.geminiRemaining[0], { window: 'short', percent: 0 }] }))
})

test('空缺命令、非零退出和超时由实际子进程处理，错误不含命令参数或原文', async () => {
  await assert.rejects(execute('/nonexistent/macro-cli', [], process.cwd()), { message: 'unavailable' })
  for (const [message, code] of [['401 Unauthorized', 'auth'], ['429 quota', 'quota'], ['private detail', 'cli_error']]) {
    const script = 'console.error(process.argv[1]);process.exit(1)'
    await assert.rejects(execute(process.execPath, ['-e', script, message], process.cwd()), { message: code })
  }
  await assert.rejects(execute(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], process.cwd(), '', 100),
    { message: 'timeout' })
})

test('不合篇幅的时延样本单独标注，不覆盖审阅判定', async () => {
  const records = []
  const ok = await measure(async role => role === 'draft' ? { body: '字'.repeat(300) } : { verdict: 'pass', issue: 'none', reason: '合格' },
    r => records.push(r))
  assert.equal(ok, true)
  assert.deepEqual(records.map(r => r.lengthInRange), [true, false, true])
  assert.equal(records[1].outcome, 'reviewed_sample')
})

test('退修类别必须来自固定清单且与判定一致', () => {
  const decision = { verdict: 'revise', issue: 'units', reason: '检查单位' }
  assert.deepEqual(decode(JSON.stringify(decision), 'review'), decision)
  for (const wrong of [{ issue: 'none' }, { issue: '自由文本' }, { verdict: 'pass' }]) {
    assert.throws(() => decode(JSON.stringify({ ...decision, ...wrong }), 'review'), /invalid_format/)
  }
})

test('真实回放的来源、截点、数值及前值对应同批 BLS 原文', () => {
  const [release] = samples('US-CPI')
  assert.equal(cpiEvidence.source, release.source)
  assert.equal(cpiEvidence.period, release.period)
  assert.equal(cpiEvidence.cutoff, release.date + 'T' + release.time + ':00-04:00')
  assert.deepEqual([cpiEvidence.headlineMoM, cpiEvidence.headlineYoY, cpiEvidence.coreMoM, cpiEvidence.coreYoY],
    release.observations.map(({ value, previous }) => [value, previous]))
})

test('事实快讯离线可读，保留同一原文和统计口径，无稿件推断', () => {
  const { source, text } = cpiFacts()
  assert.equal(source, samples('US-CPI')[0].source)
  assert.match(text, /季调环比 0.9%.*未季调同比 3.3%.*季调环比 0.2%.*未季调同比 2.6%.*暂无可核验预期/)
  assert.doesNotMatch(text, /汽油|超预期|推动/)
})

const pass = { verdict: 'pass', issue: 'none', focus: 'clear', finding: 'clear', reason: '内部意见' }
const revise = { verdict: 'revise', issue: 'units', focus: 'core_yoy', finding: 'wrong_basis', reason: '内部意见' }
test('回放审阅原因与位置必须一致且只允许固定枚举', () => {
  for (const v of [pass, revise]) assert.deepEqual(decode(JSON.stringify(v), 'cpi-review'), v)
  for (const v of [{ ...pass, focus: 'core_yoy' }, { ...revise, focus: 'clear' }, { ...revise, focus: '正文' },
    { ...revise, finding: '自由文本' }, { ...pass, finding: 'unsupported_attribution' }]) {
    assert.throws(() => decode(JSON.stringify(v), 'cpi-review'), /invalid_format/)
  }
})

for (const first of [pass, revise]) {
  for (const last of [pass, revise]) {
    test('CPI ' + first.verdict + ' → ' + last.verdict + ' 仅复审通过才标为已审样本', async () => {
      const calls = [], rows = []
      const ok = await replayCpi(async (role, prompt) => {
        calls.push({ role, prompt })
        if (role === 'commentary') return { body: calls.length === 1 ? '原始正文' : '已改正文' }
        return calls.length === 2 ? first : last
      }, r => rows.push(r), () => calls.length * 10)
      assert.equal(ok, last === pass)
      assert.deepEqual(calls.map(c => c.role), ['commentary', 'cpi-review', 'commentary', 'cpi-review'])
      assert.ok(calls.every(c => c.prompt.includes(cpiEvidence.source)))
      assert.doesNotMatch(calls[1].prompt, /21.2%|内部意见/)
      assert.match(calls[2].prompt, /原始正文.*内部意见/)
      assert.match(calls[3].prompt, /21.2%.*已改正文/)
      assert.doesNotMatch(calls[3].prompt, /内部意见|原始正文/)
      assert.equal(rows[0].focus, first.focus)
      assert.equal(rows[0].finding, first.finding)
      assert.equal(rows[0].outcome, first === pass ? 'editorial_expansion' : 'revision_requested')
      assert.equal(rows[1].outcome, last === pass ? 'reviewed_sample' : 'facts_only')
      assert.equal(rows[1].elapsedMs, 40)
      assert.doesNotMatch(JSON.stringify(rows), /内部意见|正文/)
    })
  }
}

test('CPI 四步任一步报错都停止并隐藏稿件和私有信息', async () => {
  for (const stop of [1, 2, 3, 4]) {
    let n = 0
    const rows = []
    assert.equal(await replayCpi(async role => {
      if (++n === stop) throw new Error('secret')
      return role === 'commentary' ? { body: '正文' } : pass
    }, r => rows.push(r)), false)
    assert.equal(n, stop)
    assert.equal(rows.at(-1).outcome, 'facts_only')
    assert.doesNotMatch(JSON.stringify(rows), /secret|正文/)
  }
})

test('分析三句按语义顺序组合，缺项、加项和空白均拒收', () => {
  const parts = { nextCheck: '观察。', judgment: '判断。', counterpoint: '反证。' }
  assert.equal(decode(JSON.stringify({ structured_output: parts }), 'commentary').body, '判断。反证。观察。')
  for (const bad of [{ ...parts, judgment: '' }, { ...parts, extra: '多余' }, { ...parts, nextCheck: null },
    { body: '绕过格式' }, { ...parts, counterpoint: undefined }]) {
    assert.throws(() => decode(JSON.stringify(bad), 'commentary'), /invalid_format/)
  }
})

test('仅可选择显示复审通过且合篇幅的原样完整短稿，不改写结论或输出退修稿', async () => {
  for (const verdict of [pass, revise]) {
    for (const length of [120, 550]) {
      const copies = [], rows = [], reviews = []
      await replayCpi(async (role, prompt) => {
        if (role === 'commentary') return { body: '评'.repeat(length) }
        reviews.push(prompt)
        return verdict
      }, row => rows.push(row), () => 0, body => copies.push(body))
      assert.equal(copies.length, verdict === pass && length === 120 ? 1 : 0)
      assert.equal(rows[1].lengthInRange, length === 120)
      assert.equal(rows[1].verdict, verdict.verdict)
      assert.doesNotMatch(JSON.stringify(rows), /评|内部意见/)
      if (copies.length) {
        assert.ok(reviews[1].includes(JSON.stringify(copies[0])))
        assert.ok(copies[0].includes(cpiFacts().text))
        assert.match(copies[0], /USDL-26-0599.*21.2%.*当月总体涨幅的贡献接近四分之三/)
        assert.equal(rows[1].characters, Array.from(copies[0]).length)
      }
    }
  }
})
