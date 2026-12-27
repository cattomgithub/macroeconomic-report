// Replay explicitly selected fields only. Do not infer that an indexed excerpt
// or a supplier forecast is an original, automatically retrievable release.
import type { Release } from '../data/types.ts'
import { treasurySample } from './treasury.ts'
import { ecbSample } from './ecb.ts'
import { euWageSample } from './euWages.ts'
import { jgbSample } from './jgb.ts'
import { eurostatSample, euroMonthlySample } from './eurostat.ts'
import { chinaSample } from './china.ts'
import { fedSample } from './fed.ts'
import { rrpSample } from './rrp.ts'
import { nbsSample } from './nbs.ts'
import { housingSample } from './housing.ts'
import { policyCnSample } from './policyCn.ts'
import { beaSample } from './bea.ts'
import { tradeSample } from './trade.ts'
import { pbcSample } from './pbc.ts'
import { claimsSample } from './claims.ts'
import { blsSample } from './bls.ts'
import { japanSample } from './japan.ts'
import { gdpNowSample } from './gdpNow.ts'
import { jpHouseholdSample } from './jpHousehold.ts'
import { retailSample } from './retail.ts'
import { feedFamilies, type Feed } from './feeds.ts'

export const onlineSamples = [
  ...treasurySample, ...ecbSample, ...jgbSample, ...eurostatSample, ...euroMonthlySample, ...fedSample, ...rrpSample,
  ...nbsSample, ...pbcSample, ...beaSample, ...tradeSample, ...claimsSample, ...japanSample, ...retailSample,
  ...gdpNowSample, ...jpHouseholdSample,
  ...housingSample, ...policyCnSample, ...euWageSample,
]
export const replayOnly = [...chinaSample, ...blsSample]

export function sampleBatches() {
  const batches = new Map<string, { feed: Feed, period: string, rows: Release[] }>()
  for (const row of [...replayOnly, ...onlineSamples]) {
    const feed = chinaSample.includes(row) ? 'china' : (Object.keys(feedFamilies) as Feed[])
      .find(key => key !== 'china' && feedFamilies[key].includes(row.family))
    if (!feed) throw new Error('missing_sample_feed')
    const period = row.period.slice(0, 7)
    const key = feed + ':' + period
    const batch = batches.get(key) ?? { feed, period, rows: [] as Release[] }
    batch.rows.push(row)
    batches.set(key, batch)
  }
  return [...batches.values()]
}
