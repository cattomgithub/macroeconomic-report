import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { prepareReaderPreview } from '../../scripts/phase-6/preview.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { treasurySample } from '../../server/collection/treasury.ts'
import { recordRelease } from '../../server/data/store.ts'
import { dataset, openReader, openWriter, type Dataset } from '../../server/db.ts'
import { listCalendar } from '../../server/monitor/calendar.ts'
import { readerSeries } from '../../server/reader/markets.ts'

function fixture(kind: Dataset) {
  const dir = mkdtempSync(join(tmpdir(), 'reader-preview-'))
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }))
  const source = join(dir, 'source.sqlite')
  const target = join(dir, 'preview.sqlite')
  const db = openWriter(source, kind)
  try {
    initializeCatalog(db)
    for (const entry of treasurySample) recordRelease(db, entry)
  } finally {
    db.close()
  }
  return { dir, source, target }
}

it('保留原库和发布时间，只在只读副本补入已知日程，不创建快讯、报告或后台任务', async () => {
  const { source, target } = fixture('live')
  const now = '2026-12-28T12:00:00.000Z'
  const original = readFileSync(source)
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(now)
  try {
    await prepareReaderPreview(source, target)
  } finally {
    vi.useRealTimers()
  }
  expect(readFileSync(source).equals(original)).toBe(true)
  expect(statSync(target).mode & 0o777).toBe(0o400)
  const db = openReader(target)
  try {
    expect(dataset(db)).toBe('live')
    expect(db.prepare('PRAGMA journal_mode').get()?.journal_mode).toBe('delete')
    expect(readerSeries(db, 'us.ust.10y', '2026-04-30T12:00:00.000Z')?.points).toEqual([])
    expect(readerSeries(db, 'us.ust.10y', now)?.points.at(-1)).toMatchObject({
      period: '2026-04-13',
      value: 4.3,
      knownAt: '2026-12-27T18:30:40.369Z',
    })
    expect(listCalendar(db, now)).toContainEqual(
      expect.objectContaining({ family: 'CN-PMI', period: '2026-12', observedAt: now }),
    )
    for (const table of ['event_flashes', 'reports', 'publications', 'jobs', 'research_calls'])
      expect(db.prepare('SELECT 1 FROM ' + table + ' LIMIT 1').get()).toBeUndefined()
  } finally {
    db.close()
  }
  await expect(prepareReaderPreview(source, target)).rejects.toThrow('Path already exists')
  await expect(prepareReaderPreview(source, source)).rejects.toThrow('Path already exists')
  expect(readFileSync(source).equals(original)).toBe(true)
})

it('拒绝回放库，失败后不发布副本或保留临时文件', async () => {
  const { dir, source, target } = fixture('replay')
  await expect(prepareReaderPreview(source, target)).rejects.toThrow('dataset_mismatch')
  expect(existsSync(target)).toBe(false)
  expect(readdirSync(dir).some((file) => file.startsWith('.reader-'))).toBe(false)
})
