import { hicpConflict } from './euroHistory.ts'

type Fact = {
  observation: { indicatorId: string, period: string, value: number, before: number | null }
  release: { sourceId: string, locator: string, knownAt: string, vintage: string }
}

// Only the affected measurement is blocked. An annual stock difference
// does not imply that its year-on-year growth rate was also revised.
export function sourceConflict({observation, release}: Fact, asOf: string) {
  const { indicatorId, period, value, before } = observation
  if (release.sourceId === 'eurostat') {
    return hicpConflict(indicatorId,period,asOf,{value, knownAt:release.knownAt, vintage:release.vintage})
  }
  return release.sourceId === 'pbc' && indicatorId.startsWith('cn.afre.stock') &&
    release.knownAt <= asOf && release.vintage.startsWith('current') &&
    release.locator.includes('年表与原稿差异待核') && before !== null && value !== before
}

// Use the first period actually computed under the new regime. Earlier
// bulletins have not been restated to this basis in the project database.
export const seriesBreaks = new Map([
  ['CN-CPI','2026-01'], ['CN-PPI','2026-01'], ['US-RETAIL','2025-04'],
])
