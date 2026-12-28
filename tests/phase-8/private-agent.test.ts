import { spawnSync } from 'node:child_process'
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { siteAgent } from '../../scripts/phase-8/site.ts'
import { openWriter, type Dataset } from '../../server/db.ts'

const label = 'local.macroeconomic-report.reader'
const serve = ['3310', 'serve', 'home.example.ts.net', 'reader@example.com']
const local = ['3310', 'local']

// An isolated home, no real launchctl calls, no user data, no network.
function fixture(kind: Dataset = 'live') {
  const home = realpathSync(mkdtempSync(join(tmpdir(), '读者 & <私有>-')))
  onTestFinished(() => rmSync(home, { recursive: true, force: true }))
  const app = join(home, 'release/app')
  const site = { home, uid: statSync(home).uid, node: process.execPath, app }
  const domain = 'gui/' + site.uid
  const file = join(home, 'Library/LaunchAgents', label + '.plist')
  const db = join(home, 'Library/Application Support/test & lab/resident.sqlite')
  const assets = join(app, 'dist/assets')
  const entry = join(app, 'server/api.ts')
  openWriter(db, kind).close()
  mkdirSync(dirname(entry), { recursive: true, mode: 0o700 })
  mkdirSync(assets, { recursive: true, mode: 0o700 })
  writeFileSync(entry, '// entry')
  writeFileSync(join(app, 'dist/index.html'), '<script src="/assets/entry.js"></script><link href="/assets/style.css">')
  writeFileSync(join(assets, 'entry.js'), '// JS')
  writeFileSync(join(assets, 'style.css'), 'body{}')
  const state = { active: '', bootstrap: 0, bootout: 0, lint: 0, print: 113 }
  const changes: string[] = []
  const run = vi.fn((tool: string, args: string[], input?: string) => {
    if (tool === 'plutil') {
      expect(input).toContain('<key>ProgramArguments</key>')
      expect(args).toEqual(['-lint', '-'])
      return { status: state.lint, stdout: '' }
    }
    expect(tool).toBe('launchctl')
    if (args[0] === 'print') {
      expect(args).toEqual(['print', domain + '/' + label])
      return { status: state.active ? 0 : state.print, stdout: 'path = ' + state.active + '\nTOKEN = sensitive' }
    }
    expect(args.slice(1)).toEqual([domain, file])
    expect(statSync(file).mode & 0o777).toBe(0o600)
    changes.push(args[0])
    if (args[0] === 'bootstrap') {
      if (!state.bootstrap) state.active = file
      return { status: state.bootstrap, stdout: '' }
    }
    expect(args[0]).toBe('bootout')
    if (!state.bootout) state.active = ''
    return { status: state.bootout, stdout: '' }
  })
  return { site, db, file, entry, assets, state, run, changes, cli: (...args: string[]) => siteAgent(args, site, run) }
}

it('Aqua 使用清空的环境，只启动独立网站，不传原始登录名或凭据', async () => {
  const { site, db, file, entry, cli, run } = fixture()
  for (const args of [[], ['install'], ['restart', 'local'], ['remove'], ['start', db]]) await expect(cli(...args)).rejects.toThrow('site.ts')
  const xml = String(await cli('print', db, ...serve))
  expect(xml).toContain('&amp; &lt;私有&gt;')
  expect(xml).not.toMatch(/TOKEN|NODE_OPTIONS|@example|research|collector|StandardOutPath|StandardErrorPath/)
  if (process.platform === 'darwin') {
    const result = spawnSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'], { input: xml, encoding: 'utf8' })
    expect(result.status).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual({
      Label: label, WorkingDirectory: site.app, LimitLoadToSessionType: 'Aqua',
      RunAtLoad: true, KeepAlive: true, ThrottleInterval: 60, ExitTimeOut: 20, Umask: 0o077,
      ProgramArguments: ['/usr/bin/env', '-i', 'HOME=' + site.home, expect.stringMatching(/^PATH=\//), 'LANG=en_US.UTF-8',
        site.node, entry, '--private', db, ...serve.slice(0, 3), expect.stringMatching(/^[0-9a-f]{64}$/)],
    })
  }
  expect(run).not.toHaveBeenCalled()
  expect(existsSync(file)).toBe(false)
})

it.each(['serve', 'local'])('%s 安装、启停与重启只操作本网站，重复执行或丢库后卸载也安全', async mode => {
  const { cli, db, file, changes } = fixture()
  const profile = mode === 'serve' ? serve : local
  const other = mode === 'serve' ? local : serve
  const absent = { label, installed: false, loaded: false, mode: null, port: null }
  const active = { label, installed: true, loaded: true, mode, port: 3310 }
  const before = readFileSync(db)
  expect(await cli('status')).toEqual(absent)
  await expect(cli('start')).rejects.toThrow('agent_not_installed')
  expect(await cli('install', db, ...profile)).toEqual(active)
  const research = join(dirname(file), 'local.macroeconomic-report.research.plist')
  writeFileSync(research, 'other')
  expect(readFileSync(file, 'utf8')).toBe(await cli('print', db, ...profile))
  expect(await cli('install', db, ...profile)).toEqual(active)
  await expect(cli('install', db, ...other)).rejects.toThrow('agent_profile_conflict')
  expect(await cli('status')).toEqual(active)
  expect(await cli('restart')).toEqual(active)
  expect(await cli('stop')).toEqual({ ...active, loaded: false })
  await cli('stop')
  expect(await cli('start')).toEqual(active)
  await cli('start')
  expect(readFileSync(db).equals(before)).toBe(true)
  rmSync(db)
  expect(await cli('uninstall')).toEqual(absent)
  expect(await cli('uninstall')).toEqual(absent)
  expect(changes).toEqual(['bootstrap', 'bootout', 'bootstrap', 'bootout', 'bootstrap', 'bootout'])
  expect(readFileSync(research, 'utf8')).toBe('other')
})

it('拒绝回放库、权限不符的目录或文件，预检构建失败保留在运行的服务', async () => {
  const replay = fixture('replay')
  await expect(replay.cli('install', replay.db, ...local)).rejects.toThrow('live_database_required')
  const { db, file, cli, assets, changes } = fixture()
  const install = () => cli('install', db, ...local)
  chmodSync(db, 0o644)
  await expect(install()).rejects.toThrow('unsafe_database')
  chmodSync(db, 0o600)
  chmodSync(dirname(db), 0o755)
  await expect(install()).rejects.toThrow('unsafe_agent_directory')
  chmodSync(dirname(db), 0o700)
  expect(existsSync(file)).toBe(false)
  await install()
  const script = join(assets, 'entry.js')
  rmSync(script)
  await expect(cli('restart')).rejects.toThrow('incomplete_site_bundle')
  symlinkSync(db, script)
  await expect(cli('restart')).rejects.toThrow('invalid_site_bundle')
  expect(changes).toEqual(['bootstrap'])
})

it('同名服务、篡改配置或装载状态不明确时拒绝操作，装载失败仅回滚新配置', async () => {
  const { db, file, state, changes, cli } = fixture()
  const install = () => cli('install', db, ...serve)
  state.print = 1
  await expect(install()).rejects.toThrow('agent_status_unavailable')
  state.print = 113
  state.active = file + '.other'
  await expect(cli('stop')).rejects.toThrow('agent_path_conflict')
  state.active = ''
  state.lint = 1
  await expect(install()).rejects.toThrow('invalid_agent_plist')
  expect(changes).toEqual([])
  state.lint = 0
  state.bootstrap = 5
  await expect(install()).rejects.toThrow('agent_bootstrap_failed')
  expect(existsSync(file)).toBe(false)
  state.bootstrap = 0
  await install()
  state.bootout = 1
  await expect(cli('uninstall')).rejects.toThrow('agent_bootout_failed')
  writeFileSync(file, readFileSync(file, 'utf8').replace('-i', '--other'))
  await expect(cli('uninstall')).rejects.toThrow('agent_plist_conflict')
  expect(changes).toEqual(['bootstrap', 'bootstrap', 'bootout'])
  expect(existsSync(file)).toBe(true)
})
