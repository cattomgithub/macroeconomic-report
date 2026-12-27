import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { fetchHousing, housingIndicators, housingSample, parseHousing } from '../../server/collection/housing.ts'
import { sources } from '../../server/data/dictionary.ts'
import { observationAt, observationsByScope, recordRelease, registerDictionary } from '../../server/data/store.ts'
import { openWriter } from '../../server/db.ts'

const [sample] = housingSample
const title = '2026年11月份70个大中城市商品住宅销售价格变动情况'
const meta = '<title>' + title + ' - 国家统计局</title><meta name="ArticleTitle" content="' + title + '">' +
  '<meta name="PubDate" content="2026/12/15 09:30"><p>2026/12/15 09:30</p>'
const tr = (cells: string[]) => '<tr><td>' + cells.join('</td><td>') + '</td></tr>'
function table(i: number, name: string) {
  const head = ['城市', '环比', '同比', '1-11月平均']
  const base = ['上月=100', '上年同月=100', '上年同期=100']
  const values = sample.observations.slice(i * 70, (i + 1) * 70)
  const pair = (j: number) => [values[j].scope!, values[j].value.toFixed(1), '12.3', '45.6']
  return '<p>表' + (i + 1) + '：2026年11月70个大中城市' + name + '销售价格指数</p><div class="ue_table"><table>' +
    tr([...head, ...head]) + tr([...base, ...base]) +
    Array.from({ length: 35 }, (_, k) => tr([...pair(2 * k), ...pair(2 * k + 1)])).join('') + '</table></div>'
}
const first = table(0, '新建商品住宅'), second = table(1, '二手住宅')
const section = '<section class="trs_editor_view">' + first + second +
  '<p>表3：2026年11月70个大中城市新建商品住宅销售价格分类指数（一）</p><table>' +
  tr(['北京', '90㎡及以下', '123.4']) + '</table></section>'
const parse = (page: string) => parseHousing(sample.period, sample.url, meta + page, sample.knownAt)

it('双栏 70 城按名称配对，双份页面不重复入库，忽略面积分类、同比和累计列', () => {
  const row = parse(section + section.replace('北京', '北　京市'))
  expect(row).toEqual(sample)
  expect(row.observations).toHaveLength(140)
  expect(new Set(row.observations.map(o => o.scope)).size).toBe(70)
  expect(row.observations.filter(o => o.scope === '北京').map(o => o.value)).toEqual([99.8, 99.6])
  expect(row.observations.filter(o => o.scope === '大理').map(o => o.value)).toEqual([99.6, 99.7])
})

it('城市缺漏或重复、两端冲突、错误分组和错误基准均拦截', () => {
  for (const bad of [section.replace('北京', '上海'), section.replace('北京', '其他'), section.replace('环比', '同比'),
    section.replace('上月=100', '上年同月=100'), section.replace('99.8', ''), section.replace(first, ''),
    section.replace('二手住宅销售价格指数', '二手住宅销售价格分类指数'), section + section.replace('99.8', '99.9')]) {
    expect(() => parse(bad)).toThrow('check_manually')
  }
})

it('目录重复链接合并，拒绝其他域名、错月和未核实的原稿', async () => {
  const response = (s: string) => new Response(s, { headers: { 'content-type': 'text/html' } })
  const link = '<a href="./202612/t20261215_1966077.html">' + title + '</a>'
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(response(link + link)).mockResolvedValueOnce(response(meta + section))
  expect((await fetchHousing(sample.period, request))[0].observations).toEqual(sample.observations)
  expect(request).toHaveBeenNthCalledWith(2, sample.url, expect.objectContaining({ redirect: 'error' }))
  for (const path of ['https://example.invalid/item', './202611/t20261115_1966077.html']) {
    await expect(fetchHousing(sample.period, async () => response(link.replace('./202612/t20261215_1966077.html', path))))
      .rejects.toThrow('check_manually')
  }
  await expect(fetchHousing(sample.period, async () => new Response('', { status: 403 }))).rejects.toThrow('http_403')
})

it('按城市查询和跨城市列表各自精确，未指定地区不返回任意一座城市或虚构均值', () => {
  const dir = mkdtempSync(join(tmpdir(), 'macro-housing-'))
  const db = openWriter(join(dir, 'test.sqlite'), 'replay')
  try {
    registerDictionary(db, sources, housingIndicators)
    expect(recordRelease(db, sample)).toBe(recordRelease(db, sample))
    const id = 'cn.housing.new'
    expect(observationAt(db, id, sample.period, sample.knownAt)).toBeUndefined()
    expect(observationAt(db, id, sample.period, sample.knownAt, '上海')?.observation.value).toBe(100.4)
    expect(observationsByScope(db, id, sample.period, sample.knownAt)?.observations).toHaveLength(70)
    expect(observationsByScope(db, id, sample.period, sample.releasedAt!)).toBeUndefined()
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
