import { createHash } from 'node:crypto'
import { BlockList, isIP } from 'node:net'
import { isAbsolute, resolve } from 'node:path'
import type { FastifyRequest } from 'fastify'

export type ReaderAccess =
  | { mode: 'local'; port: number }
  | { mode: 'serve'; port: number; host: string; owner: string }

const tailnet = new BlockList()
tailnet.addSubnet('100.64.0.0', 10)
tailnet.addSubnet('fd7a:115c:a1e0::', 48, 'ipv6')

function digest(login: string) {
  return createHash('sha256').update(login).digest('hex')
}

// Keep account names out of the long-lived service's arguments, status, and plist.
// This comparison is an allowlist. Serve authenticates the incoming user.
export function readerArguments(args: string[], from: 'install' | 'service') {
  const [db, portValue, mode, host, account] = args
  if (!db || !isAbsolute(db) || resolve(db) !== db || /[\x00-\x1f\x7f]/.test(db)) throw Error('invalid_site_database')
  const port = Number(portValue)
  if (!Number.isInteger(port) || String(port) !== portValue || port < 1024 || port > 65535) throw Error('invalid_site_port')
  let access: ReaderAccess
  if (mode === 'local' && args.length === 3) {
    access = { mode, port }
  } else if (mode === 'serve' && args.length === 5) {
    // A single canonical MagicDNS name, optionally with a non-default HTTPS port.
    const label = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
    if (!new RegExp('^' + label + '[.]' + label + '[.]ts[.]net(:[1-9][0-9]{0,4})?$').test(host)
      || URL.parse('https://' + host)?.host !== host) throw Error('invalid_serve_host')
    if (from === 'install' ? !/^[A-Za-z0-9][A-Za-z0-9._+@-]{0,253}$/.test(account)
      : !/^[0-9a-f]{64}$/.test(account)) throw Error('invalid_serve_owner')
    access = { mode, port, host, owner: from === 'install' ? digest(account) : account }
  } else throw Error('invalid_site_mode')
  return { db, access }
}

export function readerAllowed(request: FastifyRequest, access: ReaderAccess): boolean {
  const { raw, headers: h } = request
  if (raw.socket.remoteAddress !== '127.0.0.1' || !['GET', 'HEAD'].includes(request.method)) return false
  // Node can discard a second Host rather than joining the two values.
  if (raw.rawHeaders.filter((s, i) => !(i % 2) && s.toLowerCase() === 'host').length !== 1) return false
  if (h.forwarded !== undefined || h['tailscale-funnel-request'] !== undefined) return false
  const host = access.mode === 'serve' ? access.host : '127.0.0.1:' + access.port
  const origin = (access.mode === 'serve' ? 'https://' : 'http://') + host
  if (h.host !== host || (h.origin !== undefined && h.origin !== origin)) return false
  // Permit ordinary links opened as top-level documents, not cross-site subresources.
  const site = h['sec-fetch-site']
  if (site !== undefined && site !== 'none' && site !== 'same-origin'
    && !(h['sec-fetch-mode'] === 'navigate' && h['sec-fetch-dest'] === 'document')) return false

  if (access.mode === 'local') {
    return !Object.keys(h).some(key => /^(?:tailscale-|x-forwarded-|x-real-ip$)/.test(key))
  }
  // Listen only on loopback. Trust a single local Serve HTTPS proxy, never
  // an unvalidated reverse-proxy chain or the caller's login parameter.
  const login = h['tailscale-user-login']
  const source = h['x-forwarded-for']
  return h['x-forwarded-host'] === host && h['x-forwarded-proto'] === 'https'
    && typeof source === 'string' && isIP(source) !== 0 && !source.includes('%')
    && tailnet.check(source, source.includes(':') ? 'ipv6' : 'ipv4')
    && typeof login === 'string' && digest(login) === access.owner
}
