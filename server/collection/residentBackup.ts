import { createHash } from 'node:crypto'
import {
  constants, createReadStream, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync,
  readFileSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { validPeriod } from '../data/store.ts'
import { dataset, openReader } from '../db.ts'
import { assertIntegrity, backupDatabase } from '../recovery.ts'

const localDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' })
const snapshot = 'snapshot.sqlite'
const receipt = 'resident-v1.json'
const keep = 7

function privateEntry(path: string, directory: boolean) {
  const stat = lstatSync(path)
  if ((directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1)
    || (stat.mode & 0o077) || (process.getuid && stat.uid !== process.getuid())) {
    throw new Error('unsafe_backup_entry')
  }
  return stat
}

function backupDays(root: string) {
  privateEntry(root, true)
  return readdirSync(root).filter(d => d.length === 10 && validPeriod(d)).sort()
}

// A date or filename alone never authorizes deleting an existing file.
async function manifest(file: string, day: string, path: string) {
  const hash = createHash('sha256')
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  for await (const chunk of createReadStream(path, { fd })) hash.update(chunk)
  return JSON.stringify({ source: basename(file), day, sha256: hash.digest('hex') }) + '\n'
}

async function verify(file: string, root: string, day: string) {
  const dir = join(root, day)
  const path = join(dir, snapshot)
  const marker = join(dir, receipt)
  // The asynchronous checksum yields to other workers. Recheck directory and
  // file identities before opening SQLite and again immediately before pruning.
  const identity = () => {
    privateEntry(root, true)
    const folder = privateEntry(dir, true)
    const data = privateEntry(path, false)
    const meta = privateEntry(marker, false)
    if (meta.size > 4096 || readdirSync(dir).length !== 2) throw new Error('invalid_backup')
    return [folder, data, meta].map(s => [s.dev, s.ino, s.ctimeMs, s.size].join(':')).join('/')
  }
  const id = identity()
  const check = () => {
    if (identity() !== id) throw new Error('backup_changed')
  }
  if (readFileSync(marker, 'utf8') !== await manifest(file, day, path)) throw new Error('invalid_backup')
  check()
  const db = openReader(path, 'snapshot')
  try {
    if (dataset(db) !== 'live' || db.prepare('PRAGMA journal_mode').get()?.journal_mode !== 'delete') {
      throw new Error('invalid_backup')
    }
    assertIntegrity(db)
  } finally { db.close() }
  return check
}

// Use the same checks as rotation, without publishing or pruning any files.
export async function verifyDailyBackup(file: string, day: string) {
  if (day.length !== 10 || !validPeriod(day)) throw Error('invalid_backup_day')
  const source = resolve(file)
  const unchanged = await verify(source, source + '.backups', day)
  unchanged()
}

async function publish(file: string, root: string, day: string) {
  const target = join(root, day)
  if (lstatSync(target, { throwIfNoEntry: false })) return false
  const staging = mkdtempSync(join(root, '.staging-'))
  try {
    const path = join(staging, snapshot)
    await backupDatabase(file, path)
    writeFileSync(join(staging, receipt), await manifest(file, day, path), { mode: 0o600, flag: 'wx', flush: true })
    // Publish the complete pair together. A concurrent winner is verified below.
    if (lstatSync(target, { throwIfNoEntry: false })) return false
    try { renameSync(staging, target) } catch (error) {
      if (!lstatSync(target, { throwIfNoEntry: false })) throw error
      return false
    }
    return true
  } finally { rmSync(staging, { recursive: true, force: true }) }
}

export async function dailyBackup(file: string, now: Date) {
  const day = localDay.format(now)
  const source = resolve(file)
  if (!validPeriod(day) || day.length !== 10) throw new Error('invalid_backup_day')
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const entry = lstatSync(source + suffix, { throwIfNoEntry: false })
    if (entry ? !entry.isFile() || entry.nlink !== 1 : !suffix) throw new Error('invalid_backup_source')
  }
  const db = openReader(source)
  try {
    if (dataset(db) !== 'live') throw new Error('live_database_required')
  } finally { db.close() }

  const root = source + '.backups'
  mkdirSync(root, { recursive: true, mode: 0o700 })
  if (backupDays(root).some(d => d > day)) throw new Error('unexpected_backup_day')
  const created = await publish(source, root, day)
  const days = backupDays(root)
  if (days.at(-1) !== day) throw new Error('unexpected_backup_day')
  // A damaged older copy must not prevent a fresh snapshot, but blocks pruning.
  const verified = []
  for (const date of days) verified.push(await verify(source, root, date))
  for (const check of verified) check()
  for (const date of days.slice(0, -keep)) {
    // Interrupted cleanup must not leave a broken backup in the date index.
    const retired = mkdtempSync(join(root, '.retired-'))
    const dir = join(retired, date)
    renameSync(join(root, date), dir)
    unlinkSync(join(dir, snapshot))
    unlinkSync(join(dir, receipt))
    rmdirSync(dir)
    rmdirSync(retired)
  }
  return { day, created, retained: Math.min(days.length, keep) }
}
