import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import pmi from '../../docs/phase-1/pmi-2026-12-observation.json' with { type: 'json' }
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { importPreview, previewAt } from '../../server/collection/previews.ts'
import { forecastsAt, recordRelease } from '../../server/data/store.ts'
import { openWriter } from '../../server/db.ts'

const family = 'US-NFP', period = '2026-12', date = '2027-01-08'
const at = (time: string) => date + 'T' + time + ':00.000Z'
const planned = at('13:30')
const now = at('14:00')
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'macro-preview-'))
  const db = openWriter(join(dir, 'test.sqlite'), 'replay')
  onTestFinished(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  initializeCatalog(db)
  return {
    db,
    read: (time = now) => forecastsAt(db, family, period, time),
    early: () => recordRelease(db, {
      family, period, sourceId: 'bls', vintage: 'initial', url: 'https://example.invalid/', locator: '合成提前发布',
      releasedAt: at('12:00'), plannedAt: planned, firstSeenAt: at('12:08'), knownAt: at('12:10'),
      timeBasis: 'embargo', zone: 'America/New_York',
      observations: [{ indicatorId: 'us.payrolls.change', period, value: 125000, previous: 120000, before: null }],
    }),
  }
}

// Synthetic Wind and Futu observations. Wind uses thousands and Futu uses ten thousands.
function calendar() {
  const common = { edbIndexCode: 'G0000070', publishDateTime: planned, dataDate: period }
  return {
    kind: 'nfp', primary: 'wind', provenance: 'wind_mcp_via_ssh', country: '美国', date,
    result: 'matched', receivedAt: at('11:59'),
    rows: [{ ...common, country: '美国', publishDate: date, source: '美国劳工部', frequency: '月', unit: '千人',
      previous: 120, forecast: 100, present: null }],
    crossCheck: { source: 'futunn', result: 'compared', rows: [{
      ...common, result: 'compared', gaps: [], beforeEvent: { wind: true, futunn: true },
      fields: { present: { wind: null, futunn: null }, previous: { wind: 120, futunn: 12 },
        forecast: { wind: 100, futunn: 10.5 as number | null } },
      futunn: { eventAt: planned, dataDate: period, unit: '万人', receivedAt: at('12:05'),
        evidence: { indicatorId: 75, periodSource: 'search', unitSource: 'search', raw: { dataDate: period, unit: '万人' } } },
    }] },
  }
}

it('已知提前发布后才导入，卡在实际公布时刻的副源标为未核实，主源仍可用', () => {
  const { db, early, read } = fixture()
  early()
  const packet = calendar()
  packet.crossCheck.rows[0].futunn.receivedAt = at('12:00')
  const receipts = importPreview(db, packet, now)
  expect(receipts).toMatchObject([{ sourceId: 'wind', status: 'observed' }, { sourceId: 'futunn', status: 'unverified' }])
  expect(importPreview(db, packet, now)).toEqual(receipts)
  expect(read()).toMatchObject([{ sourceId: 'wind', value: 100000 }])
  expect(previewAt(db, family, period, now).comparisons).toMatchObject([{ sourceId: 'wind', delta: 25000, unit: '人' }])
})

it('先入快照后获悉提前发布，旧截点保留双源，重放不覆盖原始凭据', () => {
  const { db, early, read } = fixture()
  const packet = calendar()
  const original = importPreview(db, packet, at('12:06'))
  early()
  expect(read(at('12:09')).map(f => f.value)).toEqual([100000, 105000])
  expect(read(at('12:10')).map(f => f.value)).toEqual([100000])
  expect(importPreview(db, packet, now)).toEqual(original)
  expect(previewAt(db, family, period, now).receipts).toHaveLength(2)
})

it.each(['conflict', 'empty'] as const)('后续供应商 %s 使同来源旧值失效，早先截点不变', status => {
  const { db, read } = fixture()
  const packet = calendar()
  importPreview(db, packet, now)
  const peer = packet.crossCheck.rows[0]
  peer.futunn.receivedAt = at('12:12')
  if (status === 'conflict') Object.assign(peer.futunn.evidence, { forecastConflict: true })
  else peer.fields.forecast.futunn = null
  expect(importPreview(db, packet, now).at(-1)).toMatchObject({ sourceId: 'futunn', status })
  expect(read(at('12:11')).map(f => f.value)).toEqual([100000, 105000])
  expect(read(at('12:12')).map(f => f.value)).toEqual([100000])
  expect(previewAt(db, family, period, now).receipts).toHaveLength(3)
})

it('副源缺时钟、错口径、缺证据或单位无法还原整数人数，均不影响主源', () => {
  for (const problem of ['time', 'unit', 'history', 'missing', 'precision', 'late']) {
    const { db, read } = fixture()
    const packet = calendar()
    const peer = packet.crossCheck.rows[0]
    if (problem === 'time') Reflect.deleteProperty(peer.futunn, 'receivedAt')
    if (problem === 'unit') peer.futunn.evidence.raw.unit = '千人'
    if (problem === 'history') Object.assign(peer.futunn.evidence, {
      periodSource: 'futunn_macro_history', history: { dataDate: period, indicatorId: 1, unitType: 'VALUE' },
    })
    if (problem === 'missing') Reflect.deleteProperty(peer, 'fields')
    if (problem === 'precision') peer.fields.forecast.futunn = 1.00001
    if (problem === 'late') peer.futunn.receivedAt = planned
    importPreview(db, packet, now)
    expect(read(), problem).toMatchObject([{ sourceId: 'wind', value: 100000 }])
  }
})

it('富途历史补证须有同指标与采集时刻，可用时间取补齐证据时刻', () => {
  const { db, read } = fixture()
  const packet = calendar()
  Object.assign(packet.crossCheck.rows[0].futunn.evidence, {
    periodSource: 'futunn_macro_history',
    history: { dataDate: period, indicatorId: 1003000006, unitType: 'VALUE', observedAt: at('12:12') },
  })
  importPreview(db, packet, now)
  expect(read(at('12:11'))).toHaveLength(1)
  expect(read(at('12:12')).at(-1)).toMatchObject({ sourceId: 'futunn', capturedAt: at('12:12') })
})

it('PMI 日历和调查面板必须都已收到，倒序到达也按较晚时刻核验', () => {
  const first = pmi.wind.receivedAt, last = pmi.wind.panel.receivedAt
  for (const reverse of [false, true]) {
    const { db } = fixture()
    const packet = structuredClone(pmi)
    if (reverse) {
      packet.wind.receivedAt = last
      packet.wind.panel.receivedAt = first
    }
    expect(() => importPreview(db, packet, first)).toThrow()
    importPreview(db, packet, last)
    const wind = (time: string) => forecastsAt(db, 'CN-PMI', period, time).filter(f => f.sourceId === 'wind')
    expect(wind(first)).toEqual([])
    expect(wind(last)).toMatchObject([{ kind: 'vendor', capturedAt: last, surveyCutoff: null }])
  }
})
