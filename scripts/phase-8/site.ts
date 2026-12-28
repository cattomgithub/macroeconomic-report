import { spawnSync } from 'node:child_process'
import {
  accessSync, constants, linkSync, lstatSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { userInfo } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { readerArguments } from '../../server/operations/private.ts'
import { verifySiteBundle } from '../../server/reader/site.ts'
import { verifyResidentDatabase } from '../../server/recovery.ts'

const label = 'local.macroeconomic-report.reader'
const usage = 'node scripts/phase-8/site.ts {print|install} DB PORT {local|serve HOST LOGIN} | status | start | restart | stop | uninstall'
const path = '/usr/bin:/bin:/usr/sbin:/sbin'
const grace = 20
const local = () => ({ home: userInfo().homedir, uid: userInfo().uid, app: resolve(import.meta.dirname, '../..'), node: process.execPath })
type Site = ReturnType<typeof local>
type Config = ReturnType<typeof readerArguments>
type Command = (tool: 'launchctl' | 'plutil', args: string[], input?: string) => { status: number | null; stdout: string }

const native: Command = (tool, args, input) => {
  if (process.platform !== 'darwin' || !process.getuid?.()) throw Error('macos_login_user_required')
  const result = spawnSync(tool === 'launchctl' ? '/bin/launchctl' : '/usr/bin/plutil', args, {
    input, timeout: 15_000, encoding: 'utf8', env: { PATH: path, LANG: 'C' },
  })
  if (result.error || result.status === null) throw Error(tool + '_unavailable')
  return result
}

function plist({ home, app, node }: Site, { db, access }: Config) {
  const argv = ['/usr/bin/env', '-i', 'HOME=' + home, 'PATH=' + path, 'LANG=en_US.UTF-8', node,
    join(app, 'server/api.ts'), '--private', db, String(access.port), access.mode]
  if (access.mode === 'serve') argv.push(access.host, access.owner)
  const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  return `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>Label</key><string>${label}</string>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
  <key>WorkingDirectory</key><string>${escape(app)}</string>
  <key>ProgramArguments</key><array>
${argv.map(s => '    <string>' + escape(s) + '</string>').join('\n')}
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>60</integer>
  <key>ExitTimeOut</key><integer>${grace}</integer>
  <key>Umask</key><integer>63</integer>
</dict></plist>
`
}

// Recover options only from byte-for-byte reproductions of this app's own
// configuration. Never hand arbitrary plist arguments to launchctl.
function installed(file: string, site: Site) {
  const info = lstatSync(file, { throwIfNoEntry: false })
  if (!info) return null
  if (info.isFile() && info.nlink === 1 && info.uid === site.uid && !(info.mode & 0o077) && info.size <= 16_384) {
    const xml = readFileSync(file, 'utf8')
    const values = [...xml.matchAll(/<string>([^<]*)<\/string>/g)]
      .map(([, s]) => s.replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&'))
    try {
      const config = readerArguments(values.slice(values.indexOf('--private') + 1), 'service')
      if (xml === plist(site, config)) return { config, xml }
    } catch { /* an unrecognized file is always a conflict */ }
  }
  throw Error('agent_plist_conflict')
}

function directory(folder: string, uid: number, restricted = false) {
  const info = lstatSync(folder, { throwIfNoEntry: false })
  if (info && (!info.isDirectory() || info.uid !== uid || info.mode & (restricted ? 0o077 : 0o022))) {
    throw Error('unsafe_agent_directory')
  }
}

function preflight({ app, home, uid, node }: Site, db: string) {
  for (const folder of [join(app, 'server'), dirname(db)]) {
    if (relative(home, folder).startsWith('..')) throw Error('invalid_agent_path')
    for (let dir = folder; dir !== home; dir = dirname(dir)) directory(dir, uid, dir === dirname(db))
  }
  const entry = lstatSync(join(app, 'server/api.ts'), { throwIfNoEntry: false })
  if (!entry?.isFile() || entry.uid !== uid || entry.mode & 0o022) throw Error('invalid_agent_entrypoint')
  accessSync(node, constants.X_OK)
  verifySiteBundle(app, uid)
  verifyResidentDatabase(db)
}

export async function siteAgent(args: string[], site = local(), run: Command = native) {
  const [action, ...options] = args
  const configure = action === 'install' || action === 'print'
  if (configure ? !options.length : options.length || !['status', 'start', 'restart', 'stop', 'uninstall'].includes(action)) {
    throw Error(usage)
  }
  const { home, uid, app, node } = site
  if ([home, node, app].some(s => !isAbsolute(s) || resolve(s) !== s || /[\x00-\x1f\x7f]/.test(s))) throw Error('invalid_agent_path')
  const config = configure ? readerArguments(options, 'install') : null
  if (action === 'print') return plist(site, config!)

  const library = join(home, 'Library')
  const agents = join(library, 'LaunchAgents')
  const file = join(agents, label + '.plist')
  const domain = 'gui/' + uid
  if (realpathSync(home) !== home) throw Error('unsafe_agent_directory')
  for (const dir of [home, library, agents]) directory(dir, uid)
  const loaded = () => {
    const { status, stdout } = run('launchctl', ['print', domain + '/' + label])
    if (status === 113) return false
    if (status !== 0) throw Error('agent_status_unavailable')
    if (!stdout.split('\n').some(line => line.trim() === 'path = ' + file)) throw Error('agent_path_conflict')
    return true
  }
  const prior = installed(file, site)
  let active = loaded()
  if (active && !prior) throw Error('agent_plist_conflict')
  if (prior && config && prior.xml !== plist(site, config)) throw Error('agent_profile_conflict')
  const start = ['install', 'start', 'restart'].includes(action)
  const profile = config ?? prior?.config
  const xml = profile && plist(site, profile)
  if (start) {
    if (!profile || !xml) throw Error('agent_not_installed')
    preflight(site, profile.db)
    if (run('plutil', ['-lint', '-'], xml).status !== 0) throw Error('invalid_agent_plist')
  }
  if (active && ['stop', 'restart', 'uninstall'].includes(action)) {
    if (run('launchctl', ['bootout', domain, file]).status !== 0) throw Error('agent_bootout_failed')
    const deadline = performance.now() + (grace + 10) * 1000
    while (loaded()) {
      if (performance.now() >= deadline) throw Error('agent_still_loaded')
      await delay(250)
    }
    active = false
  }
  if (action === 'uninstall' && prior) {
    if (installed(file, site)?.xml !== prior.xml) throw Error('agent_changed')
    unlinkSync(file)
  }
  if (start && !active && xml) {
    if (!prior) {
      if (!lstatSync(agents, { throwIfNoEntry: false })) mkdirSync(agents, { mode: 0o700 })
      const temp = join(agents, '.' + label + '.' + process.pid)
      writeFileSync(temp, xml, { flag: 'wx', mode: 0o600, flush: true })
      try { linkSync(temp, file) } finally { unlinkSync(temp) }
    }
    if (installed(file, site)?.xml !== xml) throw Error('agent_changed')
    try {
      if (run('launchctl', ['bootstrap', domain, file]).status !== 0) throw Error('agent_bootstrap_failed')
      active = loaded()
      if (!active) throw Error('agent_not_loaded')
    } catch (error) {
      if (!prior && !loaded() && installed(file, site)?.xml === xml) unlinkSync(file)
      throw error
    }
  }
  const access = installed(file, site)?.config.access
  return { label, installed: !!access, loaded: active, mode: access?.mode ?? null, port: access?.port ?? null }
}

if (import.meta.main) {
  try {
    const result = await siteAgent(process.argv.slice(2))
    process.stdout.write(typeof result === 'string' ? result : JSON.stringify(result) + '\n')
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    console.error(message === usage || /^[a-z_]+$/.test(message) ? message : 'site_operation_failed')
    process.exitCode = 1
  }
}
