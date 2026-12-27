import originals from '../../docs/phase-1/releases.json' with { type: 'json' }
import pmi from '../../docs/phase-1/pmi-2026-12-observation.json' with { type: 'json' }
import { pmiForecasts } from './pmi.ts'
import { indicators, sources } from './dictionary.ts'
import type { Forecast, Observation, Release } from './types.ts'

type Original = (typeof originals)[number]

// These dated samples all fall outside clock transitions. Avoid using the host's local zone.
function replayInstant({ date, time, zone }: Original) {
  const local = date + 'T' + time + ':00'
  const formatter = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' })
  const offset = (at: string) => formatter.formatToParts(Date.parse(at))
    .find(part => part.type === 'timeZoneName')!.value.slice(3)
  const instant = new Date(local + offset(local + 'Z')).toISOString()
  if (offset(instant) !== offset(local + 'Z')) throw Error('Ambiguous fixture time')
  return instant
}

function observation(raw: Original, row: Original['observations'][number]): Observation {
  let { basis } = row
  let { period } = raw
  // The quarter's credit flow and March closing balance have different reference periods.
  if (raw.event === 'CN-AFRE' && period === '2026-Q1') {
    if (basis === '1 至 3 月累计') basis = '年初至季末累计'
    if (basis === '3 月末余额') {
      basis = '月末余额'
      period = '2026-03'
    }
  }
  const match = indicators.find(i => i.family === raw.event && i.name === row.measure &&
    i.basis === basis && i.unit === row.unit)
  if (!match) throw Error('Unmapped observation in ' + raw.source)
  return { indicatorId: match.id, period, value: row.value, previous: row.previous, before: null }
}

function replay(raw: Original): Release {
  const source = sources.find(s => s.name === raw.agency)
  if (!source || !['schedule', 'embargo', 'page'].includes(raw.timeBasis)) throw Error('Unknown release metadata')
  const scheduled = raw.timeBasis === 'schedule'
  const knownAt = replayInstant(raw)
  const observations = raw.observations.map(row => observation(raw, row))
  for (const revision of raw.revisions ?? []) {
    const candidates = raw.observations.filter(row => row.unit === revision.unit &&
      (!('basis' in revision) || row.basis === revision.basis))
    if (candidates.length !== 1) throw Error('Ambiguous revision in ' + raw.source)
    const { indicatorId } = observation(raw, candidates[0]!)
    const revised = observations.find(o => o.indicatorId === indicatorId && o.period === revision.period)
    if (revised) {
      if (revised.value !== revision.after) throw Error('Inconsistent revision in ' + raw.source)
      revised.before = revision.before
    } else {
      // The BLS release discloses two prior revisions without the original vintages' timestamps.
      observations.push({ indicatorId, period: revision.period, value: revision.after,
        previous: null, before: revision.before })
    }
  }
  return {
    family: raw.event, period: raw.period, vintage: raw.vintage, sourceId: source.id,
    url: raw.source, locator: raw.locator, zone: raw.zone, timeBasis: raw.timeBasis,
    plannedAt: scheduled ? knownAt : null, releasedAt: scheduled ? null : knownAt,
    firstSeenAt: null, knownAt, observations,
  }
}

export const releases: Release[] = originals.map(replay)
export const forecasts: Forecast[] = pmiForecasts(pmi, Date.parse(pmi.publishAt) - 1)
