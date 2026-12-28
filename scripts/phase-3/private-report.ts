import { linkSync, lstatSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function privatePath(path: string, dir: boolean) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat && !dir) return false
  if (!stat || stat.uid !== process.getuid?.() || stat.mode & 0o077 ||
      (dir ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1 || stat.size > 262_144)) {
    throw Error('unsafe_audit_path')
  }
  return true
}

// Publish on the same volume and never replace an existing result.
export function publishReport(root: string, report: string, result: object) {
  privatePath(root, true)
  const path = join(root, report)
  const dir = mkdtempSync(join(root, '.report-'))
  try {
    const temp = join(dir, report)
    writeFileSync(temp, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true })
    linkSync(temp, path)
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
