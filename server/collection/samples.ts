// Replay explicitly selected fields only. Do not infer that an indexed excerpt
// or a supplier forecast is an original, automatically retrievable release.
import { releases } from '../data/fixtures.ts'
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
import { policyRateSample } from './policyRates.ts'
import { usBudgetSample } from './usBudget.ts'
import { italyBondsSample } from './euBondsItaly.ts'
import { euBondsSample } from './euBonds.ts'
import { jpGdpSample } from './jpGdp.ts'
import { afreYtdSample } from './afreYtd.ts'
import { feedFamilies, quarterly, type Feed } from './feeds.ts'

export const onlineSamples = [
  ...usBudgetSample, ...policyRateSample, ...euBondsSample, ...italyBondsSample, ...afreYtdSample, ...jpGdpSample,
  ...treasurySample, ...ecbSample, ...jgbSample, ...eurostatSample, ...euroMonthlySample, ...fedSample, ...rrpSample,
  ...nbsSample, ...pbcSample, ...beaSample, ...tradeSample, ...claimsSample, ...japanSample, ...retailSample,
  ...gdpNowSample, ...jpHouseholdSample,
  ...housingSample, ...policyCnSample, ...euWageSample,
]
// Same March release as in phase 2. Add only the verified cells from
// the operator's copy, at the actual time of verification, in replay only.
const march = releases.find(r => r.family === 'US-NFP' && r.period === '2026-03')!
const supplement: Release = {
  ...march, knownAt: '2026-12-28T06:13:15.000Z',
  locator: 'USDL-26-0580，另核 BLS 原版 PDF 摘要表 A、B（FRASER 721619 个人副本）',
  observations: [...march.observations,
    { indicatorId: 'us.unemployment', period: march.period, value: 4.3, previous: 4.4, before: null },
    { indicatorId: 'us.participation', period: march.period, value: 61.9, previous: 62, before: null },
    { indicatorId: 'us.payrolls.private', period: march.period, value: 186000, previous: -129000, before: null },
    { indicatorId: 'us.hourly_earnings', period: march.period, value: 37.38, previous: 37.29, before: null },
  ],
}
export const replayOnly = [...chinaSample, ...blsSample, supplement]

export function sampleBatches() {
  const batches = new Map<string, { feed: Feed, period: string, rows: Release[] }>()
  for (const row of [...replayOnly, ...onlineSamples]) {
    const feed = chinaSample.includes(row) ? 'china' : (Object.keys(feedFamilies) as Feed[])
      .find(key => key !== 'china' && quarterly(key) === row.period.includes('Q') && feedFamilies[key].includes(row.family))
    if (!feed) throw new Error('missing_sample_feed')
    const period = row.period.slice(0, 7)
    const key = feed + ':' + period
    const batch = batches.get(key) ?? { feed, period, rows: [] as Release[] }
    batch.rows.push(row)
    batches.set(key, batch)
  }
  return [...batches.values()]
}
