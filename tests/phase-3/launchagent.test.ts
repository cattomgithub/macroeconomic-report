import { spawnSync } from 'node:child_process'
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { launchAgent } from '../../scripts/phase-3/launchagent.ts'
import { openWriter, type Dataset } from '../../server/db.ts'

const label = 'local.macroeconomic-report.collector'

// All launchctl calls are simulated. Only plutil sees the rendered XML on macOS.
function fixture(kind?: Dataset) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'P4 试验 & 测试-')))
  onTestFinished(() => rmSync(home, { recursive: true, force: true }))
  const uid = statSync(home).uid
  const domain = 'gui/' + uid
  const app = join(home, 'app <offline>')
  const entry = join(app, 'server/resident.ts')
  mkdirSync(dirname(entry), { recursive: true })
  writeFileSync(entry, '')
  const site = { home, uid, node: process.execPath, app }
  const file = join(home, 'Library/LaunchAgents', label + '.plist')
  const db = join(home, 'Library/Application Support/macroeconomic-report/resident.sqlite')
  if (kind) openWriter(db, kind).close()
  const state = { active: '', bootstrap: 0, bootout: 0, lint: 0, print: 113 }
  const operations: string[] = []
  const run = vi.fn((tool: string, args: string[], input?: string) => {
    if (tool === 'plutil') {
      expect(args).toEqual(['-lint', '-'])
      expect(input).toContain('<plist version="1.0">')
      return { status: state.lint, stdout: '' }
    }
    expect(tool).toBe('launchctl')
    if (args[0] === 'print') {
      expect(args).toEqual(['print', domain + '/' + label])
      return { status: state.active ? 0 : state.print, stdout: '\tpath = ' + state.active + '\n\tTOKEN = sensitive' }
    }
    expect(args.slice(1)).toEqual([domain, file])
    operations.push(args[0])
    expect(statSync(file).mode & 0o777).toBe(0o600)
    if (args[0] === 'bootstrap') {
      if (!state.bootstrap) state.active = file
      return { status: state.bootstrap, stdout: '' }
    }
    expect(args[0]).toBe('bootout')
    if (!state.bootout) state.active = ''
    return { status: state.bootout, stdout: '' }
  })
  return { site, file, db, entry, run, operations, state, cli: (...args: string[]) => launchAgent(args, site, run) }
}

it('离线生成最小环境和独立路径，正确转义空格与 XML 元字符，不读写 LaunchAgent', async () => {
  const { site, file, entry, db, cli, run } = fixture()
  for (const profile of ['offline', 'public', 'core']) {
    const xml = String(await cli('print', profile))
    expect(xml).toContain('app &lt;offline&gt;')
    expect(xml).toContain('试验 &amp; 测试')
    expect(xml).not.toMatch(/BLS_ARCHIVE_ACCESS|NODE_OPTIONS|StandardErrorPath|StandardOutPath/)
    if (process.platform === 'darwin') {
      const result = spawnSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'], { input: xml, encoding: 'utf8' })
      expect(result.status).toBe(0)
      expect(JSON.parse(result.stdout)).toEqual({
        Label: label, LimitLoadToSessionType: 'Aqua', KeepAlive: true, RunAtLoad: true,
        ThrottleInterval: 60, ExitTimeOut: 90, Umask: 0o077,
        ProgramArguments: ['/usr/bin/env', '-i', 'HOME=' + site.home, expect.stringMatching(/^PATH=\//),
          'LANG=en_US.UTF-8', process.execPath, entry, 'run', db, profile],
      })
    }
  }
  expect(run).not.toHaveBeenCalled()
  expect(existsSync(dirname(file))).toBe(false)
  expect(existsSync(dirname(db))).toBe(false)
})

it('拒绝未知命令、未显式选择的来源范围、额外参数和无效路径', async () => {
  const { site, run } = fixture()
  for (const args of [[], ['install'], ['install', 'all'], ['print', 'offline', '--write'], ['restart', 'public'], ['remove']]) {
    await expect(launchAgent(args, site, run)).rejects.toThrow('launchagent.ts')
  }
  for (const app of ['./app', '/tmp/app\nline']) {
    await expect(launchAgent(['print', 'core'], { ...site, app }, run)).rejects.toThrow('invalid_agent_path')
  }
  expect(run).not.toHaveBeenCalled()
})

it('模拟安装和重启，重复执行无副作用，卸载只移除本项目服务文件', async () => {
  const { cli, db, operations, file } = fixture('live')
  const before = readFileSync(db)
  const absent = { label, installed: false, loaded: false, profile: null }
  const active = { label, installed: true, loaded: true, profile: 'core' }
  expect(await cli('status')).toEqual(absent)
  await expect(cli('start')).rejects.toThrow('agent_not_installed')
  expect(await cli('install', 'core')).toEqual(active)
  expect(readFileSync(file, 'utf8')).toBe(await cli('print', 'core'))
  expect(statSync(dirname(db)).mode & 0o777).toBe(0o700)
  expect(await cli('status')).toEqual(active)
  expect(await cli('install', 'core')).toEqual(active)
  await expect(cli('install', 'public')).rejects.toThrow('agent_profile_conflict')
  expect(await cli('start')).toEqual(active)
  expect(await cli('restart')).toEqual(active)
  expect(await cli('stop')).toEqual({ ...active, loaded: false })
  expect(await cli('stop')).toEqual({ ...active, loaded: false })
  expect(await cli('start')).toEqual(active)
  expect(await cli('uninstall')).toEqual(absent)
  expect(await cli('uninstall')).toEqual(absent)
  expect(operations).toEqual(['bootstrap', 'bootout', 'bootstrap', 'bootout', 'bootstrap', 'bootout'])
  expect(existsSync(file)).toBe(false)
  expect(readFileSync(db).equals(before)).toBe(true)
})

it('不覆盖已有文件，不操作其他路径的同名服务，无法判断状态时停止', async () => {
  const { state, file, cli, operations } = fixture()
  state.print = 1
  await expect(cli('install', 'core')).rejects.toThrow('agent_status_unavailable')
  state.active = file + '.other'
  await expect(cli('install', 'core')).rejects.toThrow('agent_path_conflict')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, 'other', { mode: 0o600 })
  for (const args of [['install', 'public'], ['stop'], ['uninstall']]) {
    await expect(cli(...args)).rejects.toThrow('unrecognized_agent_file')
  }
  expect(readFileSync(file, 'utf8')).toBe('other')
  expect(operations).toEqual([])
})

it('配置或装载失败不遗留新服务，停用或重启失败保留原配置', async () => {
  const { cli, file, state, operations } = fixture('live')
  state.lint = 1
  await expect(cli('install', 'core')).rejects.toThrow('invalid_agent_plist')
  expect(operations).toEqual([])
  state.lint = 0
  state.bootstrap = 5
  await expect(cli('install', 'core')).rejects.toThrow('agent_bootstrap_failed')
  expect(existsSync(file)).toBe(false)
  state.bootstrap = 0
  await cli('install', 'offline')
  state.bootout = 1
  await expect(cli('uninstall')).rejects.toThrow('agent_bootout_failed')
  expect(existsSync(file)).toBe(true)
  state.bootout = 0
  state.bootstrap = 1
  await expect(cli('restart')).rejects.toThrow('agent_bootstrap_failed')
  expect(readFileSync(file, 'utf8')).toBe(await cli('print', 'offline'))
})

it('装载超时后重查状态，只在确认未注册时回滚新文件', async () => {
  for (const loaded of [false, true]) {
    const { site, file, run, state } = fixture('live')
    const attempt = launchAgent(['install', 'offline'], site, (tool, args, input) => {
      if (args[0] === 'bootstrap') {
        if (loaded) state.active = file
        throw Error('launchctl_unavailable')
      }
      return run(tool, args, input)
    })
    await expect(attempt).rejects.toThrow('launchctl_unavailable')
    expect(existsSync(file)).toBe(loaded)
  }
})

it('没有正式库时拒绝创建数据库或注册配置，已有 WAL 文件原样保留', async () => {
  const { cli, db, file, operations } = fixture()
  await expect(cli('install', 'offline')).rejects.toThrow('database_required')
  expect(existsSync(dirname(db))).toBe(false)
  mkdirSync(dirname(db), { recursive: true, mode: 0o700 })
  writeFileSync(db + '-wal', 'pending', { mode: 0o600 })
  await expect(cli('install', 'offline')).rejects.toThrow('database_required')
  expect(operations).toEqual([])
  expect(existsSync(file)).toBe(false)
  expect(existsSync(db)).toBe(false)
  expect(readFileSync(db + '-wal', 'utf8')).toBe('pending')
})

it('拒绝回放、旧版、非 WAL、外键失配及损坏的数据库，保留原始文件', async () => {
  const replay = fixture('replay')
  await expect(replay.cli('install', 'public')).rejects.toThrow('live_database_required')
  expect(replay.operations).toEqual([])
  for (const [sql, reason] of [
    ['DELETE FROM schema_migrations WHERE name = (SELECT max(name) FROM schema_migrations)', 'migration_required'],
    ['PRAGMA journal_mode = DELETE', 'wal_required'],
    ['PRAGMA foreign_keys = OFF; CREATE TABLE broken(id INTEGER REFERENCES project(id)); INSERT INTO broken VALUES (99)',
      'invalid_agent_database'],
    ['', 'invalid_agent_database'],
  ]) {
    const { cli, db, operations, file } = fixture('live')
    if (sql) {
      const writer = openWriter(db)
      try { writer.exec(sql) } finally { writer.close() }
    } else writeFileSync(db, 'corrupt')
    const before = readFileSync(db)
    await expect(cli('install', 'public')).rejects.toThrow(reason)
    expect(operations).toEqual([])
    expect(existsSync(file)).toBe(false)
    expect(readFileSync(db).equals(before)).toBe(true)
  }
})

it('重启前先查正式库，权限不符时不卸载现有服务，库丢失时仍可停用和卸载', async () => {
  const { cli, db, file, operations } = fixture('live')
  await cli('install', 'public')
  for (const mode of [0o400, 0o644]) {
    chmodSync(db, mode)
    await expect(cli('restart')).rejects.toThrow('unsafe_database')
    await expect(cli('install', 'public')).rejects.toThrow('unsafe_database')
  }
  expect(operations).toEqual(['bootstrap'])
  rmSync(db)
  await expect(cli('restart')).rejects.toThrow('database_required')
  expect(operations).toEqual(['bootstrap'])
  expect(await cli('stop')).toMatchObject({ loaded: false })
  await expect(cli('start')).rejects.toThrow('database_required')
  expect(operations).toEqual(['bootstrap', 'bootout'])
  await cli('uninstall')
  expect(existsSync(file)).toBe(false)
  expect(existsSync(db)).toBe(false)
})

it('重启等待旧进程结束期间若丢失主库，保留启动配置但不再装载', async () => {
  const { site, run, cli, db, file, operations } = fixture('live')
  await cli('install', 'offline')
  const restart = launchAgent(['restart'], site, (tool, args, input) => {
    const result = run(tool, args, input)
    if (args[0] === 'bootout') rmSync(db)
    return result
  })
  await expect(restart).rejects.toThrow('database_required')
  expect(operations).toEqual(['bootstrap', 'bootout'])
  expect(existsSync(file)).toBe(true)
  expect(existsSync(db)).toBe(false)
})

it('拒绝穿过符号链接创建配置或打开数据库，以及非私有的数据目录', async () => {
  const { site, cli, operations } = fixture()
  symlinkSync(site.app, join(site.home, 'Library'))
  await expect(cli('install', 'offline')).rejects.toThrow('unsafe_agent_directory')
  expect(operations).toEqual([])
  const second = fixture('live')
  chmodSync(dirname(second.db), 0o755)
  await expect(second.cli('install', 'offline')).rejects.toThrow('unsafe_agent_directory')
  chmodSync(dirname(second.db), 0o700)
  symlinkSync(second.entry, second.db + '-wal')
  await expect(second.cli('install', 'offline')).rejects.toThrow('unsafe_database')
  expect(second.operations).toEqual([])
})
