import type { DatabaseSync } from 'node:sqlite'
import { initializeCatalog } from './collection/catalog.ts'
import { dataset, needsMigration, openReader, openWriter } from './db.ts'
import { assertIntegrity, backupDatabase, restoreDatabase } from './recovery.ts'
import { listReports } from './reports.ts'

export function inspect(db: DatabaseSync) {
  assertIntegrity(db)
  const tables = ['schema_migrations', 'sources', 'indicators', 'events', 'releases', 'observations',
    'forecasts', 'reports', 'drafts', 'parts', 'citations', 'reviews', 'publications', 'jobs', 'job_attempts',
    'collection_runs', 'quality_issues', 'derived_values', 'forecast_receipts', 'release_evidence',
    'commercial_receipts', 'commercial_checks', 'commercial_check_days', 'commercial_leads', 'index_sessions',
    'resident_state', 'resident_tasks', 'resident_pauses', 'research_queue', 'calendar_versions',
    'monitor_inputs', 'monitor_state', 'monitor_rules', 'calendar_checks', 'monitor_decisions',
    'incident_evidence', 'event_flashes', 'bulletin_runs', 'bulletin_exclusions',
    'research_packets', 'research_calls', 'research_results', 'replay_prior_reviews',
    'report_revisions', 'revision_decisions', 'allocation_checks']
  return {
    dataset: dataset(db),
    journal: db.prepare('PRAGMA journal_mode').get()?.journal_mode,
    counts: Object.fromEntries(tables.map(table =>
      [table, db.prepare('SELECT count(*) AS n FROM ' + table).get()?.n])),
    current: listReports(db).map(r => ({ id: r.id, version: r.version })),
    tasks: db.prepare('SELECT state, count(*) AS n FROM job_status GROUP BY state ORDER BY state').all(),
  }
}

async function main() {
  const [action, file, arg, ...extra] = process.argv.slice(2)
  const usage = 'npm run db -- migrate FILE [live|replay] | check FILE | backup SOURCE TARGET | restore SOURCE TARGET'
  if (!file || extra.length) throw new Error(usage)
  if (action === 'migrate' && (arg === undefined || arg === 'live' || arg === 'replay')) {
    const db = openWriter(file, arg)
    try {
      initializeCatalog(db)
    } finally {
      db.close()
    }
  } else if (action === 'backup' && arg) {
    await backupDatabase(file, arg)
  } else if (action === 'restore' && arg) {
    await restoreDatabase(file, arg)
  } else if (action !== 'check' || arg !== undefined) {
    throw new Error(usage)
  }
  const reader = openReader(action === 'backup' || action === 'restore' ? arg! : file, 'snapshot')
  try {
    if (needsMigration(reader)) {
      assertIntegrity(reader)
      console.log(JSON.stringify({ dataset: dataset(reader), migrationRequired: true }))
      return
    }
    console.log(JSON.stringify(inspect(reader), null, 2))
  } finally {
    reader.close()
  }
}

if (import.meta.main) await main()
