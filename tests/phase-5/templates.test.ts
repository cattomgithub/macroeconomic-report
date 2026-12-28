import { describe, expect, it } from 'vitest'
import type { Report } from '../../server/reports.ts'
import { parseDraft, parseReview, reviewerPrompt, writerPrompt } from '../../server/research/templates.ts'
import type { Evidence } from '../../server/research/types.ts'
import { sampleDraft, sampleReview } from './sample.ts'

const cutoff = '2026-04-10T12:30:47.000Z'
const later = '2026-04-10T12:30:47.001Z'
function evidence(kind: Report['kind'] = 'event'): Evidence {
  return {
    task: {
      report: { id: kind, kind, period: '2026-03', eventFamily: kind === 'event' ? 'US-CPI' : null },
      jobKey: 'sample', level: kind === 'event' ? 'S' : null, version: 1, startsAt: null, cutoff, targetAt: later,
    },
    facts: [{
      id: 19, indicator: 'us.cpi.mom', economy: '美国', dimension: '通胀', name: 'CPI-U', basis: '季调环比',
      unit: '%', period: '2026-03', value: 0.9, previous: 0, before: null, knownAt: cutoff, releasedAt: null,
      source: 'BLS', locator: '表 A', url: 'https://example.org/data',
    }],
    history: [], announcement: null, calendar: [], gaps: ['无事前调查'],
  }
}

describe('research templates', () => {
  it.each(['daily', 'weekly', 'monthly', 'quarterly', 'event'] as const)('binds %s to the original data', kind => {
    const e = evidence(kind)
    const draft = parseDraft(sampleDraft(e), e)
    expect(parseDraft(sampleDraft(e).replace('回放样稿', '上一季度至下一季度'), e).title).toBe('上一季度至下一季度')
    expect(draft.parts[0].kind).toBe('summary')
    expect(draft.parts.every(p => p.observations.join() === '19')).toBe(true)
    expect(draft.parts.some(p => p.kind === 'body')).toBe(true)
    expect(draft.parts.find(p => p.kind === 'chart')?.content).toContain('季调环比 · 0.9% · 前值 0%')
    expect(draft.parts.at(-1)?.content).toContain('无事前调查')
    expect(draft.parts.filter(p => p.kind === 'allocation')).toHaveLength(['monthly', 'quarterly'].includes(kind) ? 5 : 0)
    const feedback = { draft, findings: '请检查修订口径' }
    for (const prompt of [writerPrompt(e, feedback), reviewerPrompt(e, draft, feedback)]) {
      expect(prompt).toContain('请检查修订口径')
      expect(prompt).toContain('https://example.org/data')
      expect(prompt).toContain('季调环比 · 0.9%')
    }
  })

  it('keeps the reviewed weekly history version, distinguishes future plans from released facts', () => {
    const e = evidence('weekly')
    e.calendar.push({ family: 'US-CPI', period: '2026-04', plannedAt: later })
    e.history.push({ id: 'US-CPI-2026-03', version: 2, publishedAt: cutoff, summary: '观点' })
    const raw = sampleDraft(e)
    const content = parseDraft(raw, e).parts.at(-1)?.content
    expect(content).toContain('US-CPI-2026-03 第 2 版')
    expect(content).toContain(later)
    e.history[0].publishedAt = later
    expect(() => parseDraft(raw, e)).toThrow('future_evidence')
    e.history = []
    e.facts[0].knownAt = later
    expect(() => writerPrompt(e)).toThrow('future_evidence')
    expect(() => parseDraft(raw, e)).toThrow('future_evidence')
  })

  it('allows verified announcement-only events, but no invented observation', () => {
    const e = evidence()
    e.facts = []
    const raw = sampleDraft(e)
    expect(() => parseDraft(raw, e)).toThrow('invalid_citation')
    e.announcement = { title: '授信公告', url: 'https://example.org/news', source: '机构' }
    const parts = parseDraft(raw, e).parts
    expect(parts.every(p => !p.observations.length)).toBe(true)
    expect(parts.at(-1)?.content).toContain(e.announcement.url)
    e.announcement.firstSeenAt = later
    expect(() => parseDraft(raw, e)).toThrow('future_evidence')
  })

  it.each([
    ['通胀上升了 0.9 万人', 'unsupported_unit'],
    ['通胀上升了九个基点', 'unsupported_unit'],
    ['通胀涨幅达０．９', 'unsupported_number'],
    ['就业人数翻了三倍', 'unsupported_number'],
    ['发言人称“需求强劲”', 'unsupported_quote'],
    ['就业市场将必然加速', 'overconfident'],
    ['需求一定会回暖', 'overconfident'],
    ['需求高于市场预期', 'unsupported_surprise'],
  ])('rejects %s in analysis and metadata', (text, code) => {
    const e = evidence()
    const draft = JSON.parse(sampleDraft(e))
    for (const item of [{ ...draft, title: text }, { ...draft, changes: text }]) {
      expect(() => parseDraft(JSON.stringify(item), e)).toThrow(code)
    }
    draft.sections[1].text = text
    expect(() => parseDraft(JSON.stringify(draft), e)).toThrow(code)
  })

  it('rejects absent, duplicate, invented or coerced observations and unexpected fields', () => {
    const e = evidence()
    const draft = JSON.parse(sampleDraft(e))
    for (const ids of [[], [19, 19], [999], ['19'], null]) {
      draft.sections[0].observations = ids
      expect(() => parseDraft(JSON.stringify(draft), e)).toThrow('invalid_citation')
    }
    draft.sections[0].observations = [19]
    draft.sections[0].unit = '人'
    expect(() => parseDraft(JSON.stringify(draft), e)).toThrow('draft_format')
  })

  it('requires all dimensions and allocation conditions', () => {
    const e = evidence('monthly')
    const raw = sampleDraft(e)
    expect(() => parseDraft(raw.replace('财政信用', ''), e)).toThrow('missing_dimension')
    expect(() => parseDraft(raw.replace('失效条件', ''), e)).toThrow('incomplete_allocation')
    expect(() => parseDraft(raw.replace('核心速览', '冒名'), e)).toThrow('draft_format')
    expect(() => parseDraft('{', e)).toThrow('draft_format')
  })

  it('requires consistent review checks and preserves actionable findings', () => {
    for (const verdict of ['approved', 'revise', 'blocked'] as const) {
      const raw = sampleReview(verdict)
      const review = parseReview(raw)
      expect(review.verdict).toBe(verdict)
      expect(JSON.parse(review.findings).checks.numbers).toBe(verdict === 'approved')
    }
    const ok = sampleReview('approved')
    for (const raw of ['{}', 'null', 'yes', ok.replace('true', 'false'), ok.replace('true', '1'),
      ok.replace('units', 'unknown'), ok.replace('approved', 'blocked'), ok.replace('模拟审阅通过。', ' ')]) {
      expect(() => parseReview(raw)).toThrow('review_format')
    }
  })
})

it('renders only cited, immutable values in the summary and lets the reviewer see them', () => {
  const e = evidence('daily')
  const draft = parseDraft(sampleDraft(e),e)
  expect(draft.parts[0].content).toContain('2026-03 CPI-U 季调环比为 0.9%')
  expect(draft.parts[1].content).toContain('发布时刻未核实')
  expect(reviewerPrompt(e,draft)).toContain('季调环比为 0.9%')
  expect(() => parseDraft(sampleDraft(e).replace('核心速览仍','核心速览0.1%仍'),e)).toThrow('unsupported_unit')
})
