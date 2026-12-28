import { spawnSync } from 'node:child_process'
import {
  accessSync, constants, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  realpathSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { verifyResidentDatabase } from '../../server/recovery.ts'

const label = 'local.macroeconomic-report.collector'
const profiles = ['core', 'public', 'offline']
const usage = 'node scripts/phase-3/launchagent.ts {print|install} {core|public|offline} | status | start | stop | restart | uninstall'
const path = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
const graceSeconds = 90

type Installation = { home: string, uid: number, app: string, node: string }
type Command = (tool: 'launchctl' | 'plutil', args: string[], input?: string) => { status: number | null, stdout: string }

function localInstallation(): Installation {
  const { homedir: home, uid } = userInfo()
  return { home, uid, app: fileURLToPath(new URL('../../', import.meta.url)), node: process.execPath }
}

const native: Command = (tool, args, input) => {
  if (process.platform !== 'darwin' || !process.getuid?.()) throw Error('macos_login_user_required')
  const result = spawnSync(tool === 'launchctl' ? '/bin/launchctl' : '/usr/bin/plutil', args, {
    input, timeout: 15_000, encoding: 'utf8', env: { PATH: path, LANG: 'C' },
  })
  if (result.error || result.status === null) throw Error(tool + '_unavailable')
  return result
}

function plist({ home, node, app }: Installation, db: string, profile: string) {
  // The GUI session may already contain tokens, NODE_OPTIONS or access overrides.
  // Clear its environment and pass paths as single arguments, without a shell.
  const args = ['/usr/bin/env', '-i', 'HOME=' + home, 'PATH=' + path, 'LANG=en_US.UTF-8',
    node, join(app, 'server/resident.ts'), 'run', db, profile]
  const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
  <key>ProgramArguments</key>
  <array>
${args.map(arg => '    <string>' + escape(arg) + '</string>').join('\n')}
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>ExitTimeOut</key><integer>${graceSeconds}</integer>
  <key>Umask</key><integer>63</integer>
</dict>
</plist>
`
}

function directory(dir: string, uid: number, create: boolean, privateDir = false) {
  if (create && !lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir, { mode: 0o700 })
  const info = lstatSync(dir, { throwIfNoEntry: false })
  if (info && (!info.isDirectory() || info.uid !== uid || info.mode & (privateDir ? 0o077 : 0o022))) {
    throw Error('unsafe_agent_directory')
  }
}

function privateFile(file: string, uid: number) {
  const info = lstatSync(file, { throwIfNoEntry: false })
  if (info && (!info.isFile() || info.uid !== uid || info.nlink !== 1 || info.mode & 0o077)) {
    throw Error('unsafe_agent_file')
  }
  return info
}

// Publish the complete file only if the destination is still unused.
function publish(dir: string, file: string, xml: string) {
  const temp = mkdtempSync(join(dir, '.collector-'))
  const staged = join(temp, 'agent')
  try {
    writeFileSync(staged, xml, { flag: 'wx', mode: 0o600, flush: true })
    linkSync(staged, file)
  } finally {
    if (lstatSync(staged, { throwIfNoEntry: false })) unlinkSync(staged)
    rmdirSync(temp)
  }
}

export async function launchAgent(args: string[], site = localInstallation(), run: Command = native) {
  const [action, profile] = args
  if (action === 'print' || action === 'install') {
    if (args.length !== 2 || !profiles.includes(profile)) throw Error(usage)
  } else if (args.length !== 1 || !['status', 'start', 'stop', 'restart', 'uninstall'].includes(action)) {
    throw Error(usage)
  }
  const { home, uid, app, node } = site
  if ([home, node, app].some(s => !s.startsWith('/') || /[\x00-\x1f\x7f]/.test(s))) throw Error('invalid_agent_path')
  const library = join(home, 'Library')
  const agents = join(library, 'LaunchAgents')
  const file = join(agents, label + '.plist')
  const support = join(library, 'Application Support')
  const data = join(support, 'macroeconomic-report')
  const db = join(data, 'resident.sqlite')
  if (action === 'print') return plist(site, db, profile)

  if (realpathSync(home) !== resolve(home)) throw Error('unsafe_agent_directory')
  for (const dir of [home, library, agents]) directory(dir, uid, false)
  const installedProfile = () => {
    const info = privateFile(file, uid)
    if (!info) return null
    if (info.size < 16_384) {
      const xml = readFileSync(file, 'utf8')
      const match = profiles.find(item => plist(site, db, item) === xml)
      if (match) return match
    }
    throw Error('unrecognized_agent_file')
  }
  const domain = 'gui/' + uid
  const target = domain + '/' + label
  const loaded = () => {
    const { status, stdout } = run('launchctl', ['print', target])
    if (status === 113) return false
    if (status !== 0) throw Error('agent_status_unavailable')
    // An identical label can be loaded from a different plist. Fail closed if
    // launchctl cannot confirm the path. Never emit the GUI environment.
    if (!stdout.split('\n').some(line => line.trim() === 'path = ' + file)) throw Error('agent_path_conflict')
    return true
  }
  let installed = installedProfile()
  let active = loaded()
  if (active && !installed) throw Error('unrecognized_agent_file')
  if (action === 'install' && installed && installed !== profile) throw Error('agent_profile_conflict')
  const verifyDatabase = () => {
    directory(support, uid, false)
    directory(data, uid, false, true)
    try { verifyResidentDatabase(db) }
    catch (error) {
      if (error instanceof Error && /^[a-z_]+$/.test(error.message)) throw error
      throw Error('invalid_agent_database')
    }
  }
  const start = ['start', 'restart', 'install'].includes(action)
  if (start) {
    if (!installed && action !== 'install') throw Error('agent_not_installed')
    if (run('plutil', ['-lint', '-'], plist(site, db, installed ?? profile)).status !== 0) throw Error('invalid_agent_plist')
    accessSync(node, constants.X_OK)
    if (!lstatSync(join(app, 'server/resident.ts')).isFile()) throw Error('invalid_agent_entrypoint')
    // Never interrupt a working collector or install a restart loop for a
    // missing, outdated or unusable database. Initialization is explicit.
    verifyDatabase()
    directory(agents, uid, true)
  }
  if (active && ['stop', 'restart', 'uninstall'].includes(action)) {
    if (run('launchctl', ['bootout', domain, file]).status !== 0) throw Error('agent_bootout_failed')
    // Older macOS releases lack bootout --wait. Let SIGTERM drain pending work.
    const deadline = performance.now() + (graceSeconds + 10) * 1000
    while (loaded()) {
      if (performance.now() >= deadline) throw Error('agent_still_loaded')
      await delay(500)
    }
    active = false
    if (action === 'restart') verifyDatabase()
  }
  if (action === 'uninstall' && installed) {
    if (installedProfile() !== installed) throw Error('agent_changed')
    unlinkSync(file)
    installed = null
  }
  if (start && !active) {
    if (!installed) publish(agents, file, plist(site, db, profile))
    if (installedProfile() !== (installed ?? profile)) throw Error('agent_changed')
    try {
      if (run('launchctl', ['bootstrap', domain, file]).status !== 0) throw Error('agent_bootstrap_failed')
    } catch (error) {
      // Roll back only a newly created file and only on confirmed absence.
      if (!installed && !loaded() && installedProfile() === profile) unlinkSync(file)
      throw error
    }
    installed ??= profile
    active = loaded()
    if (!active) throw Error('agent_not_loaded')
  }
  return { label, installed: !!installed, loaded: active, profile: installed }
}

if (import.meta.main) {
  try {
    const result = await launchAgent(process.argv.slice(2))
    process.stdout.write(typeof result === 'string' ? result : JSON.stringify(result) + '\n')
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    console.error(message === usage || /^[a-z_]+$/.test(message) ? message : 'agent_operation_failed')
    process.exitCode = 1
  }
}
