import { spawnSync } from 'node:child_process'
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { auditAgent, retireAuditAgent } from '../../scripts/phase-3/audit-agent.ts'

const label = 'local.macroeconomic-report.audit-20261229'
const scheduledAt = '2026-12-29T09:15:00+08:00'
const due = Date.parse(scheduledAt)

// All operations stay inside a synthetic home. No launchctl or SSH calls.
function fixture() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'macro & 审核-')))
  onTestFinished(() => rmSync(home, { recursive: true, force: true }))
  const script = join(home, 'Library/app <test>/scripts/phase-3/overnight.ts')
  mkdirSync(dirname(script), { recursive: true, mode: 0o700 })
  writeFileSync(script, '')
  const site = { home, uid: statSync(home).uid, node: process.execPath, script, now: due - 60_000 }
  const file = join(home, 'Library/LaunchAgents', label + '.plist')
  const report = join(home, 'Library/Application Support/macroeconomic-report/overnight-20261229-0915.json')
  const domain = 'gui/' + site.uid
  const target = domain + '/' + label
  const state = { loaded: '', pid: process.pid, when: '2026-12-29T09:15', fail: false }
  const changes: string[] = []
  const run = vi.fn((tool: string, args: string[], input?: string) => {
    if (tool === 'date') {
      expect(args).toEqual(['-r', String(due / 1000), '+%Y-%m-%dT%H:%M'])
      return { status: 0, stdout: state.when + '\n' }
    }
    if (tool === 'plutil') {
      expect(args).toEqual(['-lint', '-'])
      expect(input).toContain('<key>StartCalendarInterval</key>')
      return { status: 0, stdout: '' }
    }
    expect(tool).toBe('launchctl')
    if (args[0] === 'print') {
      expect(args[1]).toBe(target)
      return { status: state.loaded ? 0 : 113, stdout: `path = ${state.loaded}\npid = ${state.pid}\nTOKEN = private` }
    }
    changes.push(args[0])
    if (args[0] === 'bootstrap') {
      expect(args).toEqual(['bootstrap', domain, file])
      expect(statSync(file).mode & 0o777).toBe(0o600)
      if (state.fail) return { status: 5, stdout: '' }
      state.loaded = file
    } else {
      expect(args).toEqual(['bootout', target])
      expect(existsSync(file)).toBe(false)
      state.loaded = ''
    }
    return { status: 0, stdout: '' }
  })
  const save = () => {
    mkdirSync(dirname(report), { recursive: true, mode: 0o700 })
    writeFileSync(report, JSON.stringify({ scheduledAt, outcome: 'attention' }), { mode: 0o600 })
  }
  return { site, file, report, save, run, changes, state,
    cli: (...args: string[]) => auditAgent(args, site, run), retire: () => retireAuditAgent(site, run) }
}

it('只生成指定北京时刻与登录触发器，最小化环境，无轮询、保活或采集器依赖', () => {
  const { site, cli, run } = fixture()
  const xml = String(cli('print'))
  expect(xml).not.toMatch(/KeepAlive|StartInterval|resident|NODE_OPTIONS|BLS_ARCHIVE_ACCESS/)
  expect(xml).toContain('app &lt;test&gt;')
  if (process.platform === 'darwin') {
    const p = spawnSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', '-'], { encoding: 'utf8', input: xml })
    expect(p.status).toBe(0)
    expect(JSON.parse(p.stdout)).toEqual({
      Label: label, LimitLoadToSessionType: 'Aqua', Umask: 0o077, RunAtLoad: true,
      ProgramArguments: ['/usr/bin/env', '-i', 'HOME=' + site.home, expect.stringMatching(/^PATH=\//),
        'LANG=en_US.UTF-8', process.execPath, site.script, 'run'],
      StartCalendarInterval: { Month: 12, Day: 29, Hour: 9, Minute: 15 },
    })
  }
  expect(() => cli('retire')).toThrow('invalid_audit_command')
  expect(() => cli('install', 'now')).toThrow('invalid_audit_command')
  expect(run).not.toHaveBeenCalled()
})

it('没有采集服务或数据库也能安装，只在到时且已生成报告后撤回自己的任务', () => {
  const { cli, site, file, report, save, changes, retire } = fixture()
  const active = { label, scheduledAt, installed: true, loaded: true }
  expect(cli('install')).toEqual(active)
  expect(cli('install')).toEqual(active)
  expect(cli('status')).toEqual(active)
  expect(readFileSync(file, 'utf8')).toBe(cli('print'))
  expect(() => retire()).toThrow('audit_report_required')
  site.now = due
  expect(() => retire()).toThrow('audit_report_required')
  save()
  retire()
  retire()
  expect(changes).toEqual(['bootstrap', 'bootout'])
  expect(cli('status')).toEqual({ label, scheduledAt, installed: false, loaded: false })
  expect(existsSync(report)).toBe(true)
  expect(() => cli('install')).toThrow('audit_window_closed')
})

it('系统时区不匹配、已有报告或装载失败时不留下新任务', () => {
  const { cli, file, state, save, changes } = fixture()
  state.when = '2026-12-29T01:15'
  expect(() => cli('install')).toThrow('audit_timezone_mismatch')
  state.when = '2026-12-29T09:15'
  state.fail = true
  expect(() => cli('install')).toThrow('audit_bootstrap_failed')
  save()
  expect(() => cli('install')).toThrow('audit_window_closed')
  expect(existsSync(file)).toBe(false)
  expect(changes).toEqual(['bootstrap'])
})

it('同名任务的路径、配置或文件类型不匹配时不覆盖、不卸载', () => {
  const { cli, file, state, changes, save, site, retire } = fixture()
  state.loaded = file + '.other'
  expect(() => cli('install')).toThrow('audit_path_conflict')
  state.loaded = ''
  cli('install')
  writeFileSync(file, 'other')
  expect(() => cli('install')).toThrow('audit_plist_conflict')
  save()
  site.now = due
  expect(() => retire()).toThrow('audit_plist_conflict')
  expect(readFileSync(file, 'utf8')).toBe('other')
  expect(changes).toEqual(['bootstrap'])
  const second = fixture()
  symlinkSync(second.site.home, dirname(second.file))
  expect(() => second.cli('install')).toThrow('unsafe_audit_directory')
})

it('非当前进程只撤回匹配的 plist，绝不向其他 PID 所在任务发出 bootout', () => {
  const { cli, file, state, site, changes, save, retire } = fixture()
  cli('install')
  state.pid++
  save()
  site.now = due
  retire()
  expect(existsSync(file)).toBe(false)
  expect(changes).toEqual(['bootstrap'])
})
