import type { ReaderFact } from '../server/reader/reports.ts'

// Compare only paired observations cited in this chapter. Missing or ambiguous
// dates and revisions should go through the regular single-series view.
export function yieldComparison(facts: ReaderFact[]) {
  const series = ['us.ust.2y', 'us.ust.10y', 'us.tips.10y']
    .map((id) => facts.filter((f) => f.indicatorId === id).sort((a, b) => a.period.localeCompare(b.period)))
    .filter((group) => group.length)
  if (series.length < 2 || series.some((group) => group.length !== 2)) return
  const [first, second] = series[0]
  if (first.period === second.period || ![first, second].every((f) => /^\d{4}-\d{2}-\d{2}$/.test(f.period)))
    return
  for (const [a, b] of series) {
    if (
      a.period !== first.period ||
      b.period !== second.period ||
      a.basis !== b.basis ||
      a.scope !== b.scope ||
      [a, b].some((f) => f.unit !== '%' || f.source !== first.source || f.value === null || f.value < 0)
    )
      return
  }
  return {
    dates: [first.period, second.period] as const,
    facts: series.flat(),
    points: series.map(([a, b]) => ({ label: a.name, earlier: a.value, value: b.value })),
  }
}
