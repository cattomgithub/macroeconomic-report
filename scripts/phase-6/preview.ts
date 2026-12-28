// Prepare a standalone, read-only copy. Never run the collector, the monitor
// or a research worker to populate the reader, even on the temporary copy.
import { chmodSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { openWriter } from '../../server/db.ts'
import { syncCalendar } from '../../server/monitor/calendar.ts'
import { backupDatabase } from '../../server/recovery.ts'

export async function prepareReaderPreview(source: string, target: string) {
  const parent = dirname(resolve(target))
  mkdirSync(parent, { recursive: true, mode: 0o700 })
  const directory = mkdtempSync(join(parent, '.reader-'))
  try {
    const copy = join(directory, 'working.sqlite')
    await backupDatabase(source, copy)
    // openWriter checks the live dataset identity before upgrading this copy.
    const db = openWriter(copy, 'live')
    try {
      // Only the project's existing dated plans, discovery windows and saved
      // calendar receipts. An old observation must not trigger a new flash.
      syncCalendar(db, new Date().toISOString())
    } finally {
      db.close()
    }
    // Reuse integrity checks, journal removal and no-clobber publication.
    await backupDatabase(copy, target)
    chmodSync(target, 0o400)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  process.umask(0o077)
  const [source, target, ...extra] = process.argv.slice(2)
  if (!source || !target || extra.length)
    throw Error('node scripts/phase-6/preview.ts LIVE_DB NEW_PREVIEW_DB')
  await prepareReaderPreview(source, target)
}
