import { openReader, dataset } from '../../server/db.ts'
import { assertIntegrity } from '../../server/recovery.ts'
import { audit } from '../../server/research/audit.ts'
import { readReport } from '../../server/reports.ts'
import { slots } from '../../server/research/trial.ts'
import { buildApi } from '../../server/api.ts'

// Validate already-published historical samples without spawning either CLI.
// Return no manuscript on a failed gate.
const files = process.argv.slice(2)
if (!files.length) throw Error('expected_trial_file')
const checked = new Set<string>()
const result = []
for (const file of files) {
  const db = openReader(file)
  try {
    if (dataset(db) !== 'replay') throw Error('replay_database_required')
    assertIntegrity(db)
    const {reports} = audit(db, new Date().toISOString())
    if (reports.length !== 5 || new Set(reports.map(r=>r.report.kind)).size !== 5)
      throw Error('expected_five_kinds')
    const app = buildApi(file)
    try {
      for (const t of reports) {
        const { id,kind } = t.report
        const reserved = t.state === 'with_reservations'
        if (t.state !== 'published' && !reserved) continue
        if (checked.has(kind)) throw Error('duplicate_sample_' + kind)
        checked.add(kind)
        const published = readReport(db,id)
        if (reserved && (!published?.reservations?.findings || published.reservations.rounds !== 3 ||
            t.publishedVersion !== null || readReport(db,id,1) !== null)) throw Error('missing_reservations')
        if (!published || (!reserved && t.publishedVersion !== 1) || t.cutoff !== slots[kind] ||
          t.calls.at(-1)?.outcome !== (reserved ? t.verdict : 'approved') || t.calls.at(-1)?.role !== 'reviewer' ||
          !t.calls.some(c => c.role === 'writer' && c.outcome === 'written') ||
          !published.parts.every(p => p.evidence.length && p.evidence.every(e => String(e.knownAt) <= t.cutoff)))
          throw Error('unverified_' + kind)
        if (kind === 'weekly' && !JSON.stringify(published.parts).includes('参照 US-CPI-2026-03 第 1 版'))
          throw Error('missing_event_reference')
        const url = '/api/reports/' + id
        const response = await app.inject(url)
        if (response.statusCode !== 200 || response.headers['cache-control'] !== 'no-store' ||
          (await app.inject(url + '?asOf=' + t.cutoff)).statusCode !== 404) throw Error('invalid_read_' + kind)
        if (kind === 'event') {
          const link = '/api/events/US-CPI/2026-03'
          const before = (await app.inject(link + '?asOf=' + t.cutoff)).json()
          const after = (await app.inject(link)).json()
          if (!before.flash || before.analysis || !after.analysis) throw Error('invalid_flash_transition')
        }
        result.push({state: t.state, source: files.indexOf(file)+1, id, parts: published.parts.length, facts: t.facts, elapsedMs: t.elapsedMs, attempts: t.calls.length})
      }
    } finally { await app.close() }
  } finally { db.close() }
}
const missing = Object.keys(slots).filter(k => !checked.has(k))
console.log(JSON.stringify({ dataset:'replay', checked: result, missing }))
if (missing.length) process.exitCode = 2
