import { spawn, spawnSync } from 'node:child_process'
import {
  accessSync, constants, linkSync, lstatSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export type CalendarPlan = {
  label: string, scheduledAt: string, report: string, script: string, argument?: string
}
const path = '/usr/bin:/bin:/usr/sbin:/sbin'
const local = (plan: CalendarPlan) => ({
  home: userInfo().homedir, uid: userInfo().uid, node: process.execPath,
  script: fileURLToPath(new URL(plan.script, import.meta.url)), now: Date.now(),
})
type Site = ReturnType<typeof local>
type Command = (tool: 'launchctl' | 'plutil' | 'date', args: string[], input?: string) => { status: number | null, stdout: string }

const native: Command = (tool, args, input) => {
  if (process.platform !== 'darwin' || !process.getuid?.()) throw Error('macos_login_user_required')
  const env = { PATH: path, LANG: 'C' }
  const binary = tool === 'plutil' ? '/usr/bin/plutil' : '/bin/' + tool
  if (tool === 'launchctl' && args[0] === 'bootout') {
    // Never wait for our own exit. The report is complete and the plist has been removed.
    spawn(binary, args, { env, stdio: 'ignore', detached: true }).on('error', () => {}).unref()
    return { status: null, stdout: '' }
  }
  const result = spawnSync(binary, args, { input, env, encoding: 'utf8', timeout: 10_000 })
  if (result.error || result.status === null) throw Error('audit_tool_failed')
  return result
}

function plist({ label, scheduledAt, argument }: CalendarPlan, { home, node, script }: Site) {
  if (!/^local\.macroeconomic-report\.[a-z0-9-]+$/.test(label) ||
      !/^20\d\d-\d\d-\d\dT\d\d:\d\d:00\+08:00$/.test(scheduledAt) ||
      !Number.isFinite(Date.parse(scheduledAt))) throw Error('invalid_calendar_plan')
  const [month, day, hour, minute] = scheduledAt.slice(5,16).split(/[-T:]/).map(Number)
  if ([home, node, script].some(p => !p.startsWith('/') || /[\x00-\x1f\x7f]/.test(p))) throw Error('invalid_audit_path')
  const args = ['/usr/bin/env', '-i', 'HOME=' + home, 'PATH=' + path, 'LANG=en_US.UTF-8', node, script, 'run', ...(argument ? [argument] : [])]
  const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>Label</key><string>${label}</string>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
  <key>ProgramArguments</key><array>
${args.map(s => '    <string>' + escape(s) + '</string>').join('\n')}
  </array>
  <key>Umask</key><integer>63</integer>
  <key>RunAtLoad</key><true/>
  <key>StartCalendarInterval</key><dict>
    <key>Month</key><integer>${month}</integer>
    <key>Day</key><integer>${day}</integer>
    <key>Hour</key><integer>${hour}</integer>
    <key>Minute</key><integer>${minute}</integer>
  </dict>
</dict></plist>
`
}

function audit(plan: CalendarPlan, site: Site, run: Command) {
  const { label } = plan
  const xml = plist(plan, site)
  const { home, uid } = site
  const dir = join(home, 'Library/LaunchAgents')
  const file = join(dir, label + '.plist')
  const report = join(home, 'Library/Application Support/macroeconomic-report', plan.report)
  const domain = 'gui/' + uid
  const target = domain + '/' + label
  if (realpathSync(home) !== home) throw Error('unsafe_audit_directory')
  for (const folder of [home, join(home, 'Library'), dir]) {
    const stat = lstatSync(folder, { throwIfNoEntry: false })
    if (stat && (!stat.isDirectory() || stat.uid !== uid || stat.mode & 0o022)) throw Error('unsafe_audit_directory')
  }
  const installed = () => {
    const stat = lstatSync(file, { throwIfNoEntry: false })
    if (!stat) return false
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== uid || stat.mode & 0o077 ||
      stat.size !== Buffer.byteLength(xml) || readFileSync(file, 'utf8') !== xml) throw Error('audit_plist_conflict')
    return true
  }
  const service = () => {
    const { status, stdout } = run('launchctl', ['print', target])
    if (status === 113) return null
    if (status !== 0) throw Error('audit_status_unavailable')
    const lines = stdout.split('\n').map(line => line.trim())
    if (!lines.includes('path = ' + file)) throw Error('audit_path_conflict')
    return { self: lines.includes('pid = ' + process.pid) }
  }
  return { xml, dir, file, report, domain, target, installed, service }
}

export function calendarAgent(plan: CalendarPlan, args: string[], site = local(plan), run: Command = native) {
  const { label, scheduledAt } = plan
  const due = Date.parse(scheduledAt)
  const [action] = args
  if (args.length !== 1 || !['print', 'status', 'install'].includes(action)) throw Error('invalid_audit_command')
  if (action === 'print') return plist(plan, site)
  const { xml, dir, file, report, domain, installed, service } = audit(plan, site, run)
  const prior = installed()
  const active = !!service()
  if (action === 'status') return { label, scheduledAt, installed: prior, loaded: active }
  if (site.now >= due || lstatSync(report, { throwIfNoEntry: false })) throw Error('audit_window_closed')
  if (active && !prior) throw Error('audit_plist_conflict')
  // launchd schedules in the system zone. /bin/date runs without the SSH shell's TZ.
  const time = run('date', ['-r', String(due / 1000), '+%Y-%m-%dT%H:%M'])
  if (time.status !== 0 || time.stdout.trim() !== scheduledAt.slice(0, 16)) throw Error('audit_timezone_mismatch')
  if (run('plutil', ['-lint', '-'], xml).status !== 0) throw Error('invalid_audit_plist')
  accessSync(site.node, constants.X_OK)
  if (!lstatSync(site.script).isFile()) throw Error('invalid_audit_script')
  if (!prior) {
    if (!lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir, { mode: 0o700 })
    const temp = join(dir, '.' + label + '.' + process.pid)
    writeFileSync(temp, xml, { flag: 'wx', mode: 0o600, flush: true })
    try { linkSync(temp, file) } finally { unlinkSync(temp) }
  }
  if (!installed()) throw Error('audit_plist_conflict')
  if (!active) {
    try {
      if (run('launchctl', ['bootstrap', domain, file]).status !== 0) throw Error('audit_bootstrap_failed')
      if (!service()) throw Error('audit_not_loaded')
    } catch (error) {
      if (!prior && !service() && installed()) unlinkSync(file)
      throw error
    }
  }
  return { label, scheduledAt, installed: true, loaded: true }
}

// Only retire a matching job after publication of its private, one-time report.
export function retireCalendarAgent(plan: CalendarPlan, site = local(plan), run: Command = native) {
  const due = Date.parse(plan.scheduledAt)
  const { file, report, target, installed, service } = audit(plan, site, run)
  if (!installed()) return
  const stat = lstatSync(report, { throwIfNoEntry: false })
  if (site.now < due || !stat?.isFile() || stat.nlink !== 1 || stat.uid !== site.uid || stat.mode & 0o077 || !stat.size) {
    throw Error('audit_report_required')
  }
  const self = service()?.self
  if (!installed()) return
  unlinkSync(file)
  if (self) run('launchctl', ['bootout', target])
}
