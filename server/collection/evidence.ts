import type { DatabaseSync } from 'node:sqlite'
import { checkNotices } from '../../scripts/phase-1/notice.mjs'
import { dataset, transaction } from '../db.ts'
import { instant } from '../data/store.ts'
import type { Release } from '../data/types.ts'
import { blsCalendar } from './blsCalendar.ts'
import { jecDirectory, jecReports } from './blsJec.ts'
import { fetchCpi } from './cpi.ts'
import { fetchNfp } from './bls.ts'

type BlsFeed = 'cpi' | 'nfp'
export const blsFamily = (feed: BlsFeed) => feed === 'cpi' ? 'US-CPI' : 'US-NFP'

export function plannedBls(feed: BlsFeed, period: string) {
  return blsCalendar.find(i => i.family === blsFamily(feed) && i.period === period)
}

export async function original(feed: BlsFeed, period: string, request: typeof fetch = fetch, explicitDate?: string) {
  const plan = plannedBls(feed, period)
  const date = explicitDate ?? plan?.date
  if (!date || (!explicitDate && !plan?.plannedAt)) throw new Error('time_unconfirmed')
  if (process.env.BLS_ARCHIVE_ACCESS !== 'restored') throw new Error('access_pending')
  const read = feed === 'cpi' ? fetchCpi : fetchNfp
  return [await read(date, period, request)]
}

function save(db: DatabaseSync, family: string, period: string, kind: string, source: string, at: string, details: unknown) {
  const content = JSON.stringify(details)
  const latest = db.prepare(`SELECT details FROM release_evidence WHERE family=? AND period=? AND kind=? AND source=?
    ORDER BY observed_at DESC LIMIT 1`).get(family, period, kind, source)
  if (latest?.details === content) return false
  db.prepare('INSERT INTO release_evidence (family,period,kind,source,observed_at,details) VALUES (?,?,?,?,?,?)')
    .run(family, period, kind, source, instant(at), content)
  return true
}

// This function only reads the official public feed. It cannot follow URLs from a post.
export async function syncNotices(db: DatabaseSync, request: typeof fetch = fetch, target: string[] = []) {
  if (dataset(db) !== 'live') throw new Error('live_database_required')
  const response: {
    observedAt?: string, status: number | null, outcome: string,
    notices: Array<{ event: string, period: string, source: string, postedAt: string, indexedAt: string }>
  } = await checkNotices(target, request)
  if (!response.observedAt) throw new Error(response.status ? 'http_' + response.status : 'read_failed')
  if (response.outcome === 'check_manually') throw new Error('check_manually')
  return transaction(db, () => response.notices.map(item => {
    const { event, period, source, ...metadata } = item
    const inserted = save(db, event, period, 'notice', source, response.observedAt!, metadata)
    return { event, period, source, observedAt: response.observedAt, inserted, confirmsRelease: false }
  }))
}

export function saveCrossCheck(db: DatabaseSync, reference: Release) {
  const { family, url } = reference
  const valid = (family === 'US-NFP' && (url === jecReports[family] ||
    url === 'https://www.jec.senate.gov/wp-content/uploads/Monthly-Employment-Update-website.html')) ||
    (family === 'US-CPI' && url === jecReports[family])
  if (reference.sourceId !== 'jec' || reference.vintage !== 'jec' || !valid || !reference.observations.length ||
    (!reference.firstSeenAt && dataset(db) === 'live')) throw new Error('invalid_reference')
  return transaction(db, () => save(db, reference.family, reference.period, 'cross_check', reference.url,
    reference.knownAt, { locator: reference.locator, observations: reference.observations }))
}

export function evidenceAt(db: DatabaseSync, family: string, period: string, asOf: string) {
  const rows = db.prepare(`SELECT source, kind, observed_at AS observedAt, details FROM release_evidence
    WHERE family=? AND period=? AND observed_at <= ? ORDER BY observed_at`).all(family, period, instant(asOf))
  return rows.map(({ details, ...row }) => {
    const metadata = JSON.parse(String(details))
    if (row.kind === 'notice') return { ...row, ...metadata, confirmsRelease: false }
    // Use only this original or a validated supplement to it. A later
    // payroll revision may refer to the same statistical month.
    const edition = family === 'US-CPI' ? 'release' : 'initial'
    const lookup = db.prepare(`SELECT o.value, o.previous, o.before FROM observations o JOIN releases r ON o.release_id=r.id
      WHERE r.family=? AND r.period=? AND r.source_id='bls' AND r.known_at<=? AND o.indicator_id=? AND o.period=?
      AND (r.vintage=? OR r.vintage GLOB ?) ORDER BY r.known_at DESC, r.id DESC LIMIT 1`)
    const checks = (metadata.observations as Release['observations']).map(o => {
      const fact = lookup.get(family, period, asOf, o.indicatorId, o.period, edition, edition + '.add[0-9]*')
      const definition = db.prepare('SELECT unit, basis FROM indicators WHERE id=? AND family=?').get(o.indicatorId, family)
      const missing = (['value', 'previous', 'before'] as const).filter(k => o[k] !== null && fact?.[k] == null)
      const diff = (['value', 'previous', 'before'] as const)
        .filter(k => o[k] !== null && fact?.[k] != null).map(k => Math.abs(o[k]! - Number(fact![k])))
      // JEC prints two decimal places. The nearest tenth can be ambiguous
      // exactly halfway between two BLS readings. Never modify either value.
      const delta = Math.max(0, ...diff)
      const result = !fact ? 'no_original' : delta === 0 ? 'match'
        : family !== 'US-CPI' || delta > 0.050001 ? 'conflict'
        : delta >= 0.049999 ? 'rounding_boundary' : 'rounded_match'
      return { ...o, ...definition, result, missingOriginalFields: missing,
        missingReferenceFields: o.period === period && o.previous === null ? ['previous'] : [] }
    })
    return { ...row, directory: jecDirectory, locator: metadata.locator, checks, confirmsRelease: false }
  })
}
