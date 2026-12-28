import { spawnSync } from 'node:child_process'
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { researchAgent } from '../../scripts/phase-5/agent.ts'
import { openWriter, type Dataset } from '../../server/db.ts'

const label = 'local.macroeconomic-report.research'
const install = ['install', '--enable-models']

// Never call launchctl. Only plutil parses a test plist from stdin on macOS.
function fixture(dataset?: Dataset) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), '研究目录 & <临时>-')))
  onTestFinished(() => rmSync(home, { recursive: true, force: true }))
  const site = { home, uid: statSync(home).uid, node: process.execPath }
  const domain = 'gui/' + site.uid
  const root = join(home, 'Library/Application Support/macroeconomic-report')
  const db = join(root, 'resident.sqlite')
  const app = join(root, 'p4-20261228/app')
  const entry = join(app, 'server/research.ts')
  const file = join(home, 'Library/LaunchAgents', label + '.plist')
  if (dataset) {
    openWriter(db, dataset).close()
    mkdirSync(dirname(entry), { recursive: true, mode: 0o700 })
    writeFileSync(entry, '', { mode: 0o600 })
  }
  const state = { active: '', status: 113, bootstrap: 0, bootout: 0, lint: 0 }
  const operations: string[] = []
  const run = vi.fn((tool: string, args: string[], input?: string) => {
    if (tool === 'plutil') {
      expect(input).toContain('<key>WorkingDirectory</key>')
      expect(args).toEqual(['-lint', '-'])
      return { status: state.lint, stdout: '' }
    }
    expect(tool).toBe('launchctl')
    if (args[0] === 'print') {
      expect(args[1]).toBe(domain + '/' + label)
      return { status: state.active ? 0 : state.status, stdout: ' TOKEN = private\n path = ' + state.active }
    }
    expect(args.slice(1)).toEqual([domain, file])
    expect(statSync(file).mode & 0o777).toBe(0o600)
    operations.push(args[0])
    if (args[0] === 'bootstrap') {
      if (!state.bootstrap) state.active = file
      return { status: state.bootstrap, stdout: '' }
    }
    expect(args[0]).toBe('bootout')
    if (!state.bootout) state.active = ''
    return { status: state.bootout, stdout: '' }
  })
  return { site, file, db, app, entry, state, run, operations, cli: (...args: string[]) => researchAgent(args, site, run) }
}

it('prints an isolated Aqua research job and requires explicit opt-in before installing', async () => {
  const { site, cli, run, file, db, entry, app } = fixture()
  for (const args of [[], ['install'], ['install', 'public'], ['install', '--enable-models', 'extra'],
    ['start', '--enable-models'], ['restart'], ['uninstall', 'collector']]) {
    await expect(cli(...args)).rejects.toThrow('agent.ts')
  }
  const xml = String(await cli('print'))
  expect(xml).toContain('&amp; &lt;临时&gt;')
  expect(xml).not.toMatch(/collector|NODE_OPTIONS|TOKEN|StandardOutPath|StandardErrorPath/)
  if (process.platform === 'darwin') {
    const result = spawnSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'], { input: xml, encoding: 'utf8' })
    expect(result.status).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual({
      Label: label, LimitLoadToSessionType: 'Aqua', WorkingDirectory: app, RunAtLoad: true,
      KeepAlive: true, Umask: 0o077, ThrottleInterval: 60, ExitTimeOut: 630,
      ProgramArguments: ['/usr/bin/env', '-i', 'HOME=' + site.home, expect.stringMatching(/^PATH=\//),
        'LANG=en_US.UTF-8', site.node, entry, 'run', db, '--enable-models'],
    })
  }
  expect(run).not.toHaveBeenCalled()
  expect(existsSync(file)).toBe(false)
  expect(existsSync(db)).toBe(false)
})

it('manages only the research job, including after database loss', async () => {
  const { cli, db, file, operations } = fixture('live')
  const absent = { label, installed: false, loaded: false }
  const active = { label, installed: true, loaded: true }
  const collector = join(dirname(file), 'local.macroeconomic-report.collector.plist')
  const before = readFileSync(db)
  expect(await cli('status')).toEqual(absent)
  await expect(cli('start')).rejects.toThrow('agent_not_installed')
  expect(await cli(...install)).toEqual(active)
  writeFileSync(collector, 'collector')
  expect(await cli(...install)).toEqual(active)
  expect(await cli('status')).toEqual(active)
  expect(await cli('stop')).toEqual({ ...active, loaded: false })
  await cli('stop')
  expect(await cli('start')).toEqual(active)
  expect(await cli('start')).toEqual(active)
  expect(readFileSync(db).equals(before)).toBe(true)
  rmSync(db)
  expect(await cli('uninstall')).toEqual(absent)
  expect(await cli('uninstall')).toEqual(absent)
  expect(operations).toEqual(['bootstrap', 'bootout', 'bootstrap', 'bootout'])
  expect(existsSync(file)).toBe(false)
  expect(readFileSync(collector, 'utf8')).toBe('collector')
})

it('rejects missing, replay and unsafe databases or a replaced entrypoint', async () => {
  const none = fixture()
  await expect(none.cli(...install)).rejects.toThrow('database_required')
  expect(existsSync(none.db)).toBe(false)
  const replay = fixture('replay')
  await expect(replay.cli(...install)).rejects.toThrow('live_database_required')
  const { cli, file, db, entry, operations } = fixture('live')
  chmodSync(db, 0o644)
  await expect(cli(...install)).rejects.toThrow('unsafe_database')
  chmodSync(db, 0o600)
  rmSync(entry)
  symlinkSync(db, entry)
  await expect(cli(...install)).rejects.toThrow('invalid_agent_entrypoint')
  expect(operations).toEqual([])
  expect(existsSync(file)).toBe(false)
})

it('refuses foreign files, conflicting paths and uncertain launchctl status', async () => {
  const { cli, state, file, operations } = fixture('live')
  state.status = 1
  await expect(cli(...install)).rejects.toThrow('agent_status_unavailable')
  state.active = file + '.other'
  await expect(cli('stop')).rejects.toThrow('agent_path_conflict')
  mkdirSync(dirname(file))
  writeFileSync(file, 'foreign', { mode: 0o600 })
  await expect(cli('uninstall')).rejects.toThrow('agent_plist_conflict')
  expect(readFileSync(file, 'utf8')).toBe('foreign')
  expect(operations).toEqual([])
})

it('rolls back only newly created plists and keeps the configuration on a failed stop', async () => {
  const { cli, state, file } = fixture('live')
  state.lint = 1
  await expect(cli(...install)).rejects.toThrow('invalid_agent_plist')
  state.lint = 0
  state.bootstrap = 5
  await expect(cli(...install)).rejects.toThrow('agent_bootstrap_failed')
  expect(existsSync(file)).toBe(false)
  state.bootstrap = 0
  await cli(...install)
  state.bootout = 1
  await expect(cli('uninstall')).rejects.toThrow('agent_bootout_failed')
  expect(readFileSync(file, 'utf8')).toBe(await cli('print'))
})
