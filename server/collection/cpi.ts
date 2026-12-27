import { checkPdfText, parseRelease } from '../../scripts/phase-1/bls.mjs'
import type { Release } from '../data/types.ts'
import { blsBody, fetchBlsText } from './bls.ts'
import { blsCalendar, checkEmbargo, zone } from './blsCalendar.ts'

function normalize(date: string, period: string, raw: string, supplied: boolean): Release {
  const releasedAt = checkEmbargo(date, period)
  const text = blsBody(raw).text.replace('Consumers (CPI-U) was unchanged on a seasonally adjusted basis',
    'Consumers (CPI-U) increased 0.0 percent on a seasonally adjusted basis')
  const parsed = parseRelease('US-CPI', date, period, text)
  if (!('seasonalMoM' in parsed) || parsed.unit !== '%') throw new Error('check_manually')
  const { seasonalMoM: monthly, unadjustedYoY: annual } = parsed
  let prior: number | null = null
  let priorCore: number | null = null
  // Table A has no previous annual rates. Accept them only in the previously checked
  // narrative format, with the reporting month and all overlapping figures verified.
  if (/The all items index rose [\d.]+ percent for the 12 months ending \w+, after rising |The all items less food and energy index rose [\d.]+ percent over the year, following a /.test(text)) {
    const prose = checkPdfText('US-CPI', date, period, text).release
    if (!('seasonalMoM' in prose) || prose.seasonalMoM.headline !== monthly.headline ||
      prose.seasonalMoM.core !== monthly.core || prose.seasonalMoM.previousHeadline !== monthly.previousHeadline ||
      prose.unadjustedYoY.headline !== annual.headline || prose.unadjustedYoY.core !== annual.core) {
      throw new Error('check_manually')
    }
    prior = prose.unadjustedYoY.previousHeadline
    priorCore = prose.unadjustedYoY.previousCore
  }
  const seen = new Date().toISOString()
  function row(indicatorId: string, value: number, previous: number | null = null) {
    if (!Number.isFinite(value) || (previous !== null && !Number.isFinite(previous))) throw new Error('check_manually')
    return { indicatorId, period, value, previous, before: null }
  }
  return {
    family: 'US-CPI', period, vintage: 'release', sourceId: 'bls', url: parsed.source,
    locator: parsed.releaseId + (prior !== null ? '，正文同比对照及表 A' : '，首段和表 A') + (supplied ? '（提供的原稿文本）' : ''),
    zone, timeBasis: parsed.timeBasis, releasedAt, firstSeenAt: seen, knownAt: seen,
    plannedAt: blsCalendar.find(plan => plan.family === 'US-CPI' && plan.period === period)?.plannedAt ?? null,
    observations: [
      row('us.cpi.mom', monthly.headline, monthly.previousHeadline),
      row('us.cpi.yoy', annual.headline, prior),
      row('us.core_cpi.mom', monthly.core, monthly.previousCore),
      row('us.core_cpi.yoy', annual.core, priorCore),
    ],
  }
}

export function parseCpi(date: string, period: string, raw: string): Release {
  return normalize(date, period, raw, true)
}

export async function fetchCpi(date: string, period: string, request: typeof fetch = fetch): Promise<Release> {
  return normalize(date, period, await fetchBlsText('US-CPI', date, period, request), false)
}
