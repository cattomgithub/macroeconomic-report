import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { renderCoverage } from '../../scripts/phase-3/coverage.ts'
import { catalog } from '../../server/collection/catalog.ts'
import { coverage, dimensions, economies, matrix, summarize } from '../../server/collection/coverage.ts'
import { onlineSamples as online, replayOnly } from '../../server/collection/samples.ts'
import { definitions } from '../../server/collection/derived.ts'
import { equitySymbols } from '../../server/collection/commercial/indices.ts'
import daily from '../../docs/phase-3/fuyao-receipt.json' with { type: 'json' }
import { releases } from '../../server/data/fixtures.ts'
import type { Release } from '../../server/data/types.ts'

const ids = (samples: Release[]) => new Set(samples.flatMap(r => r.observations.map(o => o.indicatorId)))
const originals = [...releases, ...replayOnly.filter(r => r.vintage !== 'indexed'), ...online]

it('指标 ID 唯一，每个运行时口径都有同频率、同单位的覆盖条目', () => {
  const index = new Map(coverage.map(row => [row.id, row]))
  expect(index.size).toBe(coverage.length)
  for (const row of coverage) {
    expect(row.id).toMatch(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/)
    expect([row.name, row.economy, row.dimension, row.frequency, row.unit, row.basis, row.source, row.note]
      .every(s => s.trim().length > 0)).toBe(true)
    expect(['S', 'A', 'B']).toContain(row.level)
  }
  for (const { id, frequency, unit, level } of catalog) {
    expect(index.get(id), id).toMatchObject({ frequency, unit, level, kind: 'direct' })
  }
})

it('四大经济体的六个维度均有原始目标，每格状态互斥且与清单总数相符', () => {
  expect(matrix).toHaveLength(24)
  for (const economy of economies) {
    for (const dimension of dimensions) {
      const rows = coverage.filter(row => row.economy === economy && row.dimension === dimension)
      const cell = matrix.find(row => row.economy === economy && row.dimension === dimension)!
      expect(cell.direct).toBeGreaterThan(0)
      expect(cell.total).toBe(rows.length)
      expect(cell.total).toBe(cell.verified + cell.pending + cell.missing + cell.restricted)
      expect(cell.connected).toBe(rows.filter(r => r.connected).length)
    }
  }
  const s = summarize(coverage)
  expect(s.total).toBe(s.verified + s.pending + s.missing + s.restricted)
  expect(s.direct).toBe(coverage.length - coverage.filter(row => row.kind === 'derived').length)
})

it('只统计已实测的原始直连，历史原稿和派生公式不增加直连率', () => {
  // Licensed closes stay in the private live DB. Only the receipt belongs in git.
  expect(daily).toMatchObject({ provider: 'fuyao', outcome: 'ok', calls: 2 })
  const commercial = daily.checks.map(c => {
    expect(c).toEqual({ metric: equitySymbols[c.symbol as keyof typeof equitySymbols], symbol: c.symbol,
      kind: 'daily', first: '2026-12-21', last: '2026-12-25', count: 5, note: 'calendar_matched' })
    return c.metric
  })
  expect(new Set(commercial)).toEqual(new Set(Object.values(equitySymbols)))
  const verified = coverage.filter(row => row.status === '已验证' && row.kind === 'direct')
  expect(new Set(verified.map(row => row.id))).toEqual(new Set([...ids(originals), ...commercial]))
  expect(new Set(coverage.filter(r => r.connected).map(row => row.id))).toEqual(new Set([...ids(online), ...commercial]))
  for (const row of coverage.filter(r => r.connected)) expect(row).toMatchObject({ kind: 'direct', status: '已验证' })
})

it('已验证派生项必须有同一报告期的实测输入，缺失输入的公式仍待同步', () => {
  const observations = originals.flatMap(r => r.observations)
  for (const [id, { inputs, formula, unit }] of Object.entries(definitions)) {
    const complete = observations.some(o => o.indicatorId === inputs[0] && inputs.every(input =>
      observations.some(other => other.indicatorId === input && other.period === o.period)))
    expect(coverage.find(r => r.id === id), id).toMatchObject({
      kind: 'derived', connected: false, basis: formula, unit, status: complete ? '已验证' : '待同步',
    })
  }
})

it('原稿逐行可追溯，复合分项、跨资产、补充国家和外贸均可单独定位', () => {
  const original = readFileSync(new URL('../../Idea.md', import.meta.url), 'utf8').split('\n')
  const rows = original.flatMap((text, i) => {
    if (!text.startsWith('|') || text.startsWith('| ---') || text.includes('| 核心指标 |')) return []
    const cells = text.split('|').slice(1, -1).map(s => s.trim())
    expect(cells).toHaveLength(4)
    expect(cells.every(Boolean)).toBe(true)
    return [i + 1]
  })
  expect(new Set(coverage.map(r => r.line).filter(line => line !== null))).toEqual(new Set(rows))
  const idsFor = (label: string) => coverage.filter(r => r.line && original[r.line - 1].includes(label)).map(r => r.id)
  expect(idsFor('ISM 制造业')).toHaveLength(8)
  expect(idsFor('基建')).toEqual(expect.arrayContaining(['cn.investment.infrastructure', 'cn.investment.infrastructure_broad']))
  expect(idsFor('人民币贷款总额')).toEqual(expect.arrayContaining([
    'cn.loans.rmb', 'cn.loans.rmb.stock', 'cn.loans.households', 'cn.loans.households.stock',
    'cn.loans.enterprise', 'cn.loans.enterprise.stock',
  ]))
  expect(idsFor('英国')).toEqual(expect.arrayContaining(['gb.bank_rate', 'gb.cpi.services', 'gb.wages']))
  expect(idsFor('瑞士')).toContain('ch.policy_rate')
  expect(idsFor('全球制造业与服务业 PMI')).toEqual(['world.pmi.manufacturing', 'world.pmi.services'])
  expect(idsFor('经济预测')).toEqual(expect.arrayContaining([
    'us.sep.gdp', 'us.sep.inflation', 'ea.projection.gdp', 'jp.projection.gdp',
  ]))
  expect(idsFor('财政赤字')).toEqual(expect.arrayContaining([
    'us.budget.deficit', 'cn.budget.deficit', 'ea.budget.deficit', 'de.budget.deficit', 'fr.budget.deficit', 'jp.budget.deficit',
  ]))
  expect(idsFor('韩国')).toEqual(expect.arrayContaining(['kr.exports.10d', 'kr.exports.20d', 'kr.exports.chips']))
  expect(idsFor('台湾')).toContain('tw.export_orders')
  expect(idsFor('印度')).toContain('in.gdp.yoy')
  expect(idsFor('航运')).toEqual(expect.arrayContaining(['shipping.bdi', 'shipping.scfi', 'shipping.wci']))
  expect(idsFor('关税')).toContain('policy.tariffs')
  expect(idsFor('TIPS')).toEqual(expect.arrayContaining(['us.ust.2y', 'us.ust.10y_2y', 'us.tips.10y']))
  expect(idsFor('HY OAS')).toContain('us.hy.oas')
  expect(idsFor('VIX')).toEqual(expect.arrayContaining(['vol.vix', 'vol.move']))
  expect(idsFor('DXY')).toEqual(expect.arrayContaining(['fx.dxy', 'fx.usdcnh', 'fx.usdjpy', 'fx.eurusd']))
  expect(idsFor('原油')).toEqual(expect.arrayContaining(['oil.brent', 'oil.wti', 'gas.ttf']))
  expect(idsFor('工业金属')).toEqual(expect.arrayContaining(['metals.copper', 'metals.comex_copper']))
  expect(idsFor('黄金')).toContain('metals.gold')
  expect(coverage.some(row => row.dimension === '权益')).toBe(true)
  for (const id of ['us.trade.exports', 'ea.trade.exports']) expect(coverage.find(r => r.id === id)?.line).toBeNull()
})

it('逐项表、证据口径和统计与提交的 Markdown 完全同步', () => {
  const saved = readFileSync(new URL('../../docs/phase-3/coverage.md', import.meta.url), 'utf8')
  expect(saved).toBe(renderCoverage())
  for (const { id } of coverage) expect(saved.split('`' + id + '`')).toHaveLength(2)
})
