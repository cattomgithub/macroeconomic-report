import { expect, it, vi } from 'vitest'
import { readEtfirst, validEtfirst } from '../../server/collection/commercial/etfirst.ts'

const run = (data: unknown) => vi.fn(async () => ({ code: 0, stdout: JSON.stringify({ code: '00000', data }) }))
const date = '2026-01-09T01:30:00.000Z'
const ctime = Date.parse(date)
const article = { id: 321, title: '模拟题名', origin: '研究中心', ctime, modifiedTime: ctime + 60000,
  brief: '不留摘要', content: '<b>不留正文</b>', img: 'https://example.org/private', author: '不留作者' }

it('只允许单次已知的资讯查询，其他命令、额外选项、非法标识不启动子进程', async () => {
  const invoke = run([])
  for (const args of [[], ['config'], ['auth', 'login'], ['macro-list', '--json'], ['macro-detail'],
    ['article-detail', '3;echo'], ['macro-detail', '0'], ['macro-detail', '9223372036854775808']]) {
    expect(validEtfirst(args)).toBe(false)
    expect(await readEtfirst(args, invoke)).toMatchObject({ action: 'invalid', outcome: 'invalid', calls: 0 })
  }
  expect(invoke).not.toHaveBeenCalled()
  expect(validEtfirst(['macro-detail', '9223372036854775807'])).toBe(true)
})

it('专题目录缺少日期时不补齐，不把简报或图片当作来源', async () => {
  const invoke = run([{ id: 4, name: '模拟专题', brief: '不留摘要', img: 'https://example.org/private' }])
  const result = await readEtfirst(['macro-list'], invoke)
  expect(invoke).toHaveBeenCalledExactlyOnceWith(['--json', 'info', 'macro-list'])
  expect(result.leads).toEqual([{ kind: 'topic', id: '4', title: '模拟专题' }])
  expect(result).toMatchObject({ provider: 'etfirst', outcome: 'ok', calls: 1, action: 'macro-list' })
})

it('只使用匹配专题中的文章 ID，同一文章跨模块去重，文字条目和产品不会进入文章列表', async () => {
  const item = { articleId: 321, title: article.title, brief: '不留摘要', ctime, mtime: ctime + 1 }
  const invoke = run({ info: { id: '71' }, modules: [
    { textItems: [{ id: 777, title: '文字' }] },
    { articleItems: [item], prods: [{ id: 777, title: '产品' }] },
    { articleItems: [item] },
  ] })
  const result = await readEtfirst(['macro-detail', '71'], invoke)
  expect(invoke).toHaveBeenCalledExactlyOnceWith(['--json', 'info', 'macro-detail', '--id', '71'])
  expect(result.leads).toEqual([{ kind: 'article', id: '321', title: article.title, listedAt: date }])
  expect(result.outcome).toBe('ok')
  expect((await readEtfirst(['macro-detail', '17'], invoke)).outcome).toBe('invalid')
})

it('同一篇文章在专题中和文章详情中的创建时刻独立，均不记录为机构发布', async () => {
  const listing = await readEtfirst(['macro-detail', '71'], run({ info: { id: 71 }, modules: [{ articleItems: [
    { articleId: 321, title: article.title, ctime: ctime + 3600000, mtime: ctime + 3600001 },
  ] }] }))
  const detail = await readEtfirst(['article-detail', '321'], run(article))
  expect(listing.leads?.[0].id).toBe(detail.leads?.[0].id)
  expect(listing.leads?.[0].listedAt).toBe('2026-01-09T02:30:00.000Z')
  expect(listing.leads?.[0].createdAt).toBeUndefined()
  expect(detail.leads?.[0].listedAt).toBeUndefined()
  expect(detail.leads?.[0].createdAt).toBe(date)
})

it('仅投影文章来源、短题名、创建与修改时刻，不估算首发，不留存其他字段', async () => {
  const result = await readEtfirst(['article-detail', '321'], run(article))
  expect(result.leads).toEqual([{ kind: 'article', id: '321', title: '模拟题名', origin: '研究中心',
    createdAt: date, modifiedAt: '2026-01-09T01:31:00.000Z' }])
  for (const bad of [{ id: 322 }, { ctime: ctime / 1000 }, { ctime: String(ctime) },
    { modifiedTime: ctime - 1 }, { modifiedTime: 9999999999999 }]) {
    expect((await readEtfirst(['article-detail', '321'], run({ ...article, ...bad }))).outcome).toBe('invalid')
  }
})

it('保留超出安全整数的 Java Long 标识，截断、错配、变形的编号不互相替代', async () => {
  const invoke = async () => ({ code: 0, stdout: '{"code":"00000","data":{"id":9007199254740993,"title":"样本"}}' })
  const result = await readEtfirst(['article-detail', '9007199254740993'], invoke)
  expect(result.leads?.[0].id).toBe('9007199254740993')
  expect((await readEtfirst(['article-detail', '9007199254740992'], invoke)).outcome).toBe('invalid')
})

it('快讯按异动时间倒序保留最多 20 条，交易日与异动时点分别记录，不编造来源', async () => {
  const items = Array.from({ length: 25 }, (_, i) =>
    ({ id: i + 1, anomalyTime: ctime + i * 1000, title: '模拟快讯', brief: '不留摘要', interpret: '不留解读' }))
  const invoke = run([{ tradeDate: '2026-01-09', items }])
  const result = await readEtfirst(['flash-focus'], invoke)
  expect(result.outcome).toBe('ok')
  expect(result.leads).toHaveLength(20)
  expect(result.leads?.[0]).toEqual({ kind: 'flash', id: '25', title: '模拟快讯',
    tradeDate: '2026-01-09', anomalyAt: '2026-01-09T01:30:24.000Z' })
  expect(result.leads?.[19].id).toBe('6')
})

it('冲突的重复快讯和错误日期不参与选取，保留无冲突的其他线索', async () => {
  const invoke = run([{ tradeDate: '2026-02-30', items: [{ id: 9 }] }, { tradeDate: '2026-01-09',
    items: [{ id: 1, title: '一' }, { id: 1, title: '二' }, { id: 1, title: '一' }, { id: 2, title: '三' }] }])
  const result = await readEtfirst(['flash-focus'], invoke)
  expect(result.outcome).toBe('partial')
  expect(result.leads).toEqual([{ kind: 'flash', id: '2', title: '三', tradeDate: '2026-01-09' }])
})

it('剔除敏感、过长与带标记的标题和来源，不使用正文字段替代', async () => {
  for (const unsafe of ['<script>内容</script>', 'https://example.org', 'token=secret', 'api_key: secret',
    '正文'.repeat(80), '行一\n行二', 'user@example.org', 'a'.repeat(60)]) {
    const result = await readEtfirst(['article-detail', '321'], run({ ...article, title: unsafe, origin: unsafe }))
    expect(result.leads).toEqual([{ kind: 'article', id: '321', title: '',
      createdAt: date, modifiedAt: '2026-01-09T01:31:00.000Z' }])
  }
})

it('空响应、错误结构、超时和认证错误分开处理，错误正文不传出，不发起应用层重试', async () => {
  expect((await readEtfirst(['macro-list'], run([]))).outcome).toBe('empty')
  expect((await readEtfirst(['macro-list'], run({ items: [] }))).outcome).toBe('invalid')
  for (const [error, outcome] of [['HTTP 429', 'rate_limited'], ['HTTP 403', 'permission'],
    ['Session 已过期', 'auth'], ['API Key 错误 [C0101]', 'auth'], ['daily_limited', 'daily_limited'],
    ['Cannot reach', 'unavailable'], ['request timed out', 'timeout'], ['unknown', 'failed']]) {
    const invoke = vi.fn(async () => ({ code: 1, stdout: JSON.stringify({ ok: false, error: error + ' 敏感' }) }))
    const result = await readEtfirst(['macro-list'], invoke)
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(result.outcome).toBe(outcome)
    expect(JSON.stringify(result)).not.toContain('敏感')
  }
  const bad = async (code: unknown) => readEtfirst(['macro-list'], async () =>
    ({ code: 0, stdout: JSON.stringify({ code, data: [{ id: 1, name: '不应出现' }] }) }))
  expect((await bad(['00000'])).outcome).toBe('invalid')
  expect((await bad(403)).outcome).toBe('permission')
  expect((await bad('A0302')).outcome).toBe('auth')
  expect((await bad('429')).outcome).toBe('rate_limited')
  const read = (code: number | string) => readEtfirst(['macro-list'], async () => ({ stdout: 'invalid', code }))
  expect(await read('ENOENT')).toMatchObject({ outcome: 'unavailable', calls: 0 })
  expect((await read('ETIMEDOUT')).outcome).toBe('timeout')
  expect((await read(0)).outcome).toBe('invalid')
})
