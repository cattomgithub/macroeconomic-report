import { spawnSync } from 'node:child_process'
import {
  accessSync, constants, linkSync, lstatSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { verifyResidentDatabase } from '../../server/recovery.ts'

const label = 'local.macroeconomic-report.research'
const usage = 'node scripts/phase-5/agent.ts print | install --enable-models | status | start | stop | uninstall'
const path = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
const graceSeconds = 630 // One in-flight CLI call may take up to ten minutes.
const local = () => ({ home: userInfo().homedir, uid: userInfo().uid, node: process.execPath })
type Command = (tool: 'launchctl' | 'plutil', args: string[], input?: string) => { status: number | null, stdout: string }

const native: Command = (tool, args, input) => {
  if (process.platform !== 'darwin' || !process.getuid?.()) throw Error('macos_login_user_required')
  const result = spawnSync(tool === 'launchctl' ? '/bin/launchctl' : '/usr/bin/plutil', args, {
    input, timeout: 15_000, encoding: 'utf8', env: { PATH: path, LANG: 'C' },
  })
  if (result.error || result.status === null) throw Error(tool + '_unavailable')
  return result
}

function escape(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

export async function researchAgent(args: string[], site = local(), run: Command = native) {
  const [action, flag] = args
  if (action === 'install' ? args.length !== 2 || flag !== '--enable-models'
    : args.length !== 1 || !['print', 'status', 'start', 'stop', 'uninstall'].includes(action)) throw Error(usage)

  const { home, uid, node } = site
  if ([home, node].some(s => !s.startsWith('/') || /[\x00-\x1f\x7f]/.test(s))) throw Error('invalid_agent_path')
  const library = join(home, 'Library')
  const dir = join(library, 'LaunchAgents')
  const file = join(dir, label + '.plist')
  const support = join(library, 'Application Support')
  const root = join(support, 'macroeconomic-report')
  const release = join(root, 'p4-20261228')
  const app = join(release, 'app')
  const entry = join(app, 'server/research.ts')
  const db = join(root, 'resident.sqlite')
  const argv = ['/usr/bin/env', '-i', 'HOME=' + home, 'PATH=' + path, 'LANG=en_US.UTF-8',
    node, entry, 'run', db, '--enable-models']
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>Label</key><string>${label}</string>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
  <key>WorkingDirectory</key><string>${escape(app)}</string>
  <key>ProgramArguments</key><array>
${argv.map(arg => '    <string>' + escape(arg) + '</string>').join('\n')}
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>ExitTimeOut</key><integer>${graceSeconds}</integer>
  <key>Umask</key><integer>63</integer>
</dict></plist>
`
  if (action === 'print') return xml

  // As with the collector, never take ownership of a different plist or job.
  const directory = (folder: string) => {
    const info = lstatSync(folder, { throwIfNoEntry: false })
    if (info && (!info.isDirectory() || info.uid !== uid || info.mode & (folder === root ? 0o077 : 0o022))) {
      throw Error('unsafe_agent_directory')
    }
  }
  if (realpathSync(home) !== home) throw Error('unsafe_agent_directory')
  for (const folder of [home, library, dir]) directory(folder)
  const installed = () => {
    const info = lstatSync(file, { throwIfNoEntry: false })
    if (!info) return false
    if (!info.isFile() || info.uid !== uid || info.nlink !== 1 || info.mode & 0o077
      || info.size !== Buffer.byteLength(xml) || readFileSync(file, 'utf8') !== xml) throw Error('agent_plist_conflict')
    return true
  }
  const domain = 'gui/' + uid
  const loaded = () => {
    const { status, stdout } = run('launchctl', ['print', domain + '/' + label])
    if (status === 113) return false
    if (status !== 0) throw Error('agent_status_unavailable')
    if (!stdout.split('\n').some(line => line.trim() === 'path = ' + file)) throw Error('agent_path_conflict')
    return true
  }
  const prior = installed()
  let active = loaded()
  if (active && !prior) throw Error('agent_plist_conflict')
  if (action === 'install' || action === 'start') {
    if (!prior && action !== 'install') throw Error('agent_not_installed')
    for (const folder of [support, root, release, app, join(app, 'server')]) directory(folder)
    verifyResidentDatabase(db)
    accessSync(node, constants.X_OK)
    const script = lstatSync(entry, { throwIfNoEntry: false })
    if (!script?.isFile() || script.uid !== uid || script.mode & 0o022) throw Error('invalid_agent_entrypoint')
    if (run('plutil', ['-lint', '-'], xml).status !== 0) throw Error('invalid_agent_plist')
    if (!prior) {
      if (!lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir, { mode: 0o700 })
      const temp = join(dir, '.' + label + '.' + process.pid)
      writeFileSync(temp, xml, { flag: 'wx', mode: 0o600, flush: true })
      try { linkSync(temp, file) } finally { unlinkSync(temp) }
    }
    if (!installed()) throw Error('agent_changed')
    if (!active) {
      try {
        if (run('launchctl', ['bootstrap', domain, file]).status !== 0) throw Error('agent_bootstrap_failed')
        active = loaded()
        if (!active) throw Error('agent_not_loaded')
      } catch (error) {
        if (!prior && !loaded() && installed()) unlinkSync(file)
        throw error
      }
    }
  }
  if (active && (action === 'stop' || action === 'uninstall')) {
    if (run('launchctl', ['bootout', domain, file]).status !== 0) throw Error('agent_bootout_failed')
    const deadline = performance.now() + (graceSeconds + 10) * 1000
    while (loaded()) {
      if (performance.now() >= deadline) throw Error('agent_still_loaded')
      await delay(500)
    }
    active = false
  }
  if (action === 'uninstall' && prior && installed()) unlinkSync(file)
  return { label, installed: installed(), loaded: active }
}

if (import.meta.main) {
  try {
    const result = await researchAgent(process.argv.slice(2))
    process.stdout.write(typeof result === 'string' ? result : JSON.stringify(result) + '\n')
  } catch (error) {
    const text = error instanceof Error ? error.message : ''
    console.error(text === usage || /^[a-z_]+$/.test(text) ? text : 'agent_operation_failed')
    process.exitCode = 1
  }
}
