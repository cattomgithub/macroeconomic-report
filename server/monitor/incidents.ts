import type { DatabaseSync } from 'node:sqlite'
import { clock, heartbeat } from '../collection/residentPlan.ts'
import { blockedProviders, runSlot } from '../collection/schedule.ts'
import { instant, validPeriod } from '../data/store.ts'
import { transaction } from '../db.ts'
import { BulletinError, fetchBulletins, validFedLead, type Bulletin, type BulletinLead } from './bulletins.ts'
import { fetchSanctions, validSanctionsLead } from './sanctions.ts'
import { postFlash } from './flashes.ts'

const hour = 3_600_000
const sources = {
  'fed-bulletins': { interval: hour / 4, name: 'Board of Governors of the Federal Reserve System', valid: validFedLead },
  ofac: { interval: hour / 2, name: 'U.S. Department of the Treasury, OFAC', valid: validSanctionsLead },
}
type Provider = keyof typeof sources
export const subscriptions = Object.keys(sources) as Provider[]
type Result = { verified: Bulletin[], pending: BulletinLead[], error: string | null }
const iso = (t: number) => new Date(t).toISOString()

// Only the two official, source-specific adapters can supply a positive
// result. Feed matches alone become leads. Headlines are not proof.
function saveEvidence(db: DatabaseSync, provider: Provider, item: BulletinLead, kind: 'lead' | 'original', now: string) {
  const family = 'NEWS-' + item.key
  const { period, url } = item
  if (!validPeriod(period) || period.length !== 10 || !sources[provider].valid(item) ||
      instant(item.firstSeenAt) > now) throw Error('invalid_incident')
  db.prepare('INSERT OR IGNORE INTO events VALUES(?,?)').run(family, period)
  return db.prepare(`INSERT INTO incident_evidence(family,period,kind,url,observed_at) VALUES(?,?,?,?,?)
    ON CONFLICT(family,period,kind,url) DO NOTHING RETURNING id`)
    .get(family, period, kind, url, kind === 'original' ? now : item.firstSeenAt)
}

function record(db: DatabaseSync, provider: Provider, result: Result, now: string) {
  for (const candidate of result.pending) saveEvidence(db, provider, candidate, 'lead', now)
  let count = 0
  for (const item of result.verified) {
    const { period, releasedAt, title, impact, url } = item
    const family = 'NEWS-' + item.key
    saveEvidence(db, provider, item, 'lead', now)
    const evidence = saveEvidence(db, provider, item, 'original', now)
    // More coverage of the same action adds sources, never a second story.
    if (!evidence || db.prepare('SELECT 1 FROM event_flashes WHERE family=? AND period=?').get(family, period)) continue
    const firstSeenAt = String(db.prepare(`SELECT min(observed_at) AS seen FROM incident_evidence
      WHERE family=? AND period=? AND kind='lead' AND url=?`).get(family, period, url)!.seen)
    if (releasedAt && instant(releasedAt) > item.firstSeenAt) throw Error('invalid_incident_time')
    postFlash(db, { family, period, level: 'S', verifiedAt: now, firstSeenAt, releasedAt,
      incidentId: Number(evidence.id), content: { type: 'incident', source: sources[provider].name,
        title, impact, url, signal: item.key, precision: releasedAt ? 'exact' : 'date_only' } })
    count++
  }
  return count
}

function lastRun(db: DatabaseSync, provider: Provider) {
  return db.prepare(`SELECT started_at AS startedAt,through_at AS throughAt,checked_at AS checkedAt,
    next_at AS nextAt,error_code AS errorCode,gap_before AS gapBefore,verified,pending
    FROM bulletin_runs WHERE provider=? ORDER BY started_at DESC LIMIT 1`).get(provider) as {
      startedAt: string, throughAt: string, checkedAt: string, nextAt: string,
      errorCode: string | null, gapBefore: string | null, verified: number, pending: number
    } | undefined
}

function paused(db: DatabaseSync, provider: Provider) {
  return (provider === 'fed-bulletins' && blockedProviders(db, runSlot(new Date(), 'scheduled')).has('fed')) ||
    !!db.prepare('SELECT 1 FROM resident_pauses WHERE provider=? OR provider=?')
    .get(provider, provider === 'fed-bulletins' ? 'fed' : provider)
}

export function bulletinStatus(db: DatabaseSync) {
  return subscriptions.map(provider => ({
    provider, ...lastRun(db, provider), paused: paused(db, provider),
    intervalMinutes: sources[provider].interval / 60_000,
  }))
}

async function fetchNews(provider: Provider, since: string, request: typeof fetch,
  known: Set<string>, excluded: Set<string>): Promise<Result> {
  try {
    const verified = provider === 'ofac' ? await fetchSanctions(since, request, known, excluded)
      : await fetchBulletins(since, request, known)
    return { verified, pending: [], error: null }
  } catch (e) {
    if (e instanceof BulletinError) {
      const error = /^(http_\d{3}|bulletin_(read_failed|invalid_feed|unverified|overflow))$/.test(e.message)
        ? e.message : 'bulletin_read_failed'
      return { error, verified: e.verified, pending: e.pending }
    }
    return { verified: [], pending: [], error: 'bulletin_read_failed' }
  }
}

// A single resident owner serializes each source. Save the cursor with the
// evidence, independently of the statistical collector. Crash recovery reuses
// the old cursor. A small overlap accommodates late RSS visibility.
export async function pollBulletins(db: DatabaseSync, owner: string, provider: Provider, request: typeof fetch = fetch) {
  heartbeat(db, owner)
  if (clock(db)?.profile !== 'public' || paused(db, provider)) return
  const start = Date.now()
  const prior = lastRun(db, provider)
  if (prior && String(prior.nextAt) > iso(start)) return
  const launched = String(db.prepare('SELECT started_at FROM monitor_state').get()?.started_at ?? iso(start))
  const cursor = String(prior?.throughAt ?? launched)
  const floor = start - 72 * hour
  const since = iso(Math.max(floor, Date.parse(launched), Date.parse(cursor) - hour))
  const known = new Set(db.prepare(`SELECT url FROM incident_evidence WHERE kind='original' AND observed_at>=?
    UNION SELECT url FROM bulletin_exclusions WHERE checked_at>=?`).all(iso(floor - 2 * 24 * hour), iso(floor - 2 * 24 * hour))
    .map(row => String(row.url)))
  const excluded = new Set<string>()
  const result = await fetchNews(provider, since, async (url, init) => {
    heartbeat(db, owner)
    if (paused(db, provider)) throw Error('source_paused')
    return request(url, init)
  }, known, excluded)
  return transaction(db, () => {
    heartbeat(db, owner)
    if (lastRun(db, provider)?.startedAt !== prior?.startedAt) return
    const now = Date.now()
    const { error } = result
    // Baseline a date-only index on activation. Already visible actions
    // cannot be dated to the current minute just because the service started.
    if (provider === 'ofac' && !db.prepare("SELECT 1 FROM bulletin_runs WHERE provider='ofac' AND error_code IS NULL").get()) {
      for (const item of result.verified) excluded.add(item.url)
      result.verified = []
    }
    const posted = record(db, provider, result, iso(now))
    const ignore = db.prepare('INSERT OR IGNORE INTO bulletin_exclusions(url,checked_at) VALUES(?,?)')
    for (const url of excluded) ignore.run(url, iso(now))
    const delay = error === 'http_403' || error === 'http_429' ? 24 * hour : sources[provider].interval
    const gap = Date.parse(cursor) < floor ? iso(floor) : prior?.gapBefore ?? null
    db.prepare(`INSERT INTO bulletin_runs(provider,started_at,checked_at,through_at,next_at,
      error_code,gap_before,verified,pending) VALUES(?,?,?,?,?,?,?,?,?)`).run(provider, iso(start), iso(now),
        error ? cursor : iso(start), iso(now + delay), error, gap, result.verified.length, result.pending.length)
    return { provider, posted, error }
  })
}
