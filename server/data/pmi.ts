import type example from '../../docs/phase-1/pmi-2026-12-observation.json' with { type: 'json' }
import { pmiExpectation } from '../../scripts/phase-1/pmi-expectation.mjs'
import type { Forecast } from './types.ts'

export function pmiForecasts(pmi: typeof example, now: number): Forecast[] {
  const snapshot = pmiExpectation(pmi, { now })
  if (!snapshot) throw Error('Unverified PMI snapshot')
  const common = {
    family: 'CN-PMI', period: pmi.period, plannedAt: new Date(pmi.publishAt).toISOString(),
    indicatorId: 'cn.pmi.manufacturing', surveyCutoff: null, kind: 'vendor',
  } as const
  const { primary, crossChecks } = snapshot
  const result: Forecast[] = [{
    ...common, sourceId: 'wind', series: primary.code,
    capturedAt: new Date(Math.max(Date.parse(pmi.wind.receivedAt), Date.parse(primary.receivedAt))).toISOString(),
    value: primary.value,
    details: { label: primary.source, institutions: primary.institutions, min: primary.min, max: primary.max,
      calendarSeries: pmi.calendarPredictionKey, calendarCapturedAt: pmi.wind.receivedAt },
  }]
  type CrossCheck = { indicatorId: number, receivedAt: string | null, value: number | null, source: string }
  for (const row of Object.values<CrossCheck>(crossChecks)) {
    if (row.value === null || row.receivedAt === null) continue
    result.push({ ...common, sourceId: 'futunn', series: String(row.indicatorId), capturedAt: row.receivedAt,
      value: row.value, details: { label: row.source } })
  }
  return result
}
