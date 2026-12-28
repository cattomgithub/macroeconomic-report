import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { validPeriod } from '../../data/store.ts'
import type { Lead, Outcome, Receipt } from './types.ts'

type Row = Record<string, unknown>
type Run = (args: string[]) => Promise<{ stdout: string, code: number | string, killed?: boolean }>

const object = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value)
const id = (value: unknown): value is string => typeof value === 'string' &&
  /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n

export function validEtfirst(args: string[]) {
  return (args.length === 1 && ['macro-list', 'flash-focus'].includes(args[0])) ||
    (args.length === 2 && ['macro-detail', 'article-detail'].includes(args[0]) && id(args[1]))
}

// The installed CLI alone handles its local account and session. Never forward
// stderr, error payloads, inherited secrets or shell input to another process.
const runCli: Run = args => new Promise(resolve => {
  const child = execFile('etfirst', args, {
    env: { HOME: homedir(), PATH: process.env.PATH, LANG: 'en_US.UTF-8', PYTHONUTF8: '1', ETFAPP_CLI_TIMEOUT: '12' },
    encoding: 'utf8', timeout: 20_000, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024,
  }, (error, stdout) => resolve({ stdout, code: error ? error.code ?? -1 : 0, killed: error?.killed }))
  child.stdin?.end()
})

function failure(response: Row): Outcome {
  const message = [response.code, response.error, response.message, response.msg].filter(s =>
    typeof s === 'string' || typeof s === 'number').join(' ')
  if (/daily[_ ]limited|日限额|每日.*上限/i.test(message)) return 'daily_limited'
  if (/\b429\b|rate[_ ]limit|频繁|限流/i.test(message)) return 'rate_limited'
  if (/\b403\b|forbidden|无权限|权限不足/i.test(message)) return 'permission'
  if (/\b401\b|A030[23]|C010[0124]|API Key 错误|Session 已过期|请.*登录/i.test(message)) return 'auth'
  if (/time(?:d )?out|超时/i.test(message)) return 'timeout'
  if (/cannot reach|连接失败/i.test(message)) return 'unavailable'
  return 'failed'
}

// Keep only short, plain lead labels. A missing or unsafe title cannot be
// replaced with a summary, raw HTML, source URL, interpretation or body.
export function leadLabel(value: unknown, limit: number) {
  if (typeof value !== 'string' || value.length > limit ||
    /[<>{}@\p{Cc}\p{Cf}]|:\/\/|www\.|api[ _-]?key|bearer|password|token|cookie|session|密钥|口令|[a-z0-9_-]{24}/iu.test(value)) return ''
  return value.trim()
}

function leadsFor(action: string, target: string | undefined, data: unknown, now: number): Pick<Receipt, 'leads' | 'outcome'> {
  const leads = new Map<string, Lead>()
  const conflicts = new Set<string>()
  let invalid = false
  const add = (kind: Lead['kind'], row: unknown, tradeDate?: string) => {
    if (!object(row)) { invalid = true; return }
    const key = action === 'macro-detail' ? row.articleId : row.id
    if (!id(key) || (action === 'article-detail' && key !== target)) { invalid = true; return }
    const title = leadLabel(kind === 'topic' ? row.name : row.title, 120)
    const lead: Lead = { kind, id: key, title }
    const origin = leadLabel(row.origin, 64)
    if (origin) lead.origin = origin
    if (tradeDate) lead.tradeDate = tradeDate
    // A topic entry and its linked article have independent ctime fields.
    // Neither proves the original publisher's release time.
    const times = action === 'macro-detail' ? [['listedAt', row.ctime]] as const
      : action === 'article-detail' ? [['createdAt', row.ctime], ['modifiedAt', row.modifiedTime]] as const
      : action === 'flash-focus' ? [['anomalyAt', row.anomalyTime]] as const : []
    for (const [field, value] of times) {
      if (value == null) continue
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1e12 || value > now) {
        invalid = true
        return
      }
      lead[field] = new Date(value).toISOString()
    }
    if (lead.modifiedAt && lead.createdAt && lead.modifiedAt < lead.createdAt) { invalid = true; return }
    if (conflicts.has(key)) return
    const previous = leads.get(key)
    if (previous && JSON.stringify(previous) !== JSON.stringify(lead)) {
      invalid = true
      conflicts.add(key)
      leads.delete(key)
    } else leads.set(key, lead)
  }
  if (data === null) return { outcome: 'empty' }
  if (action === 'article-detail') add('article', data)
  else if (action === 'macro-detail') {
    if (!object(data) || !object(data.info) || data.info.id !== target || !Array.isArray(data.modules)) {
      return { outcome: 'invalid' }
    }
    for (const module of data.modules) {
      if (!object(module)) { invalid = true; continue }
      // The IDs in textItems are not article IDs. Never follow them.
      if (module.articleItems == null) continue
      if (!Array.isArray(module.articleItems)) { invalid = true; continue }
      for (const item of module.articleItems) add('article', item)
    }
  } else if (Array.isArray(data)) {
    for (const group of data) {
      if (action === 'macro-list') add('topic', group)
      else {
        if (!object(group) || typeof group.tradeDate !== 'string' || group.tradeDate.length !== 10 ||
            !validPeriod(group.tradeDate) || !Array.isArray(group.items)) { invalid = true; continue }
        for (const item of group.items) add('flash', item, group.tradeDate)
      }
    }
  } else return { outcome: 'invalid' }
  if (!leads.size) return { outcome: invalid ? 'invalid' : 'empty' }
  const time = (lead: Lead) => lead.anomalyAt ?? lead.listedAt ?? lead.createdAt ?? ''
  const recent = [...leads.values()].sort((a, b) => time(b).localeCompare(time(a))).slice(0, 20)
  return { leads: recent, outcome: invalid ? 'partial' : 'ok' }
}

export async function readEtfirst(args: string[], run: Run = runCli): Promise<Receipt> {
  const valid = validEtfirst(args)
  const receipt = (outcome: Outcome, calls = 1): Receipt => ({ provider: 'etfirst',
    action: valid ? args.join(':') : 'invalid', receivedAt: new Date().toISOString(), outcome, calls })
  if (!valid) return receipt('invalid', 0)
  const [action, target] = args
  const result = await run(['--json', 'info', action, ...(target ? ['--id', target] : [])]).catch(() => null)
  if (!result) return receipt('failed')
  if (result.code === 'ENOENT' || result.code === 'EACCES') return receipt('unavailable', 0)
  if (result.killed || result.code === 'ETIMEDOUT') return receipt('timeout')
  try {
    // Java Long identifiers can exceed JS integer precision. Preserve original
    // decimal lexemes before matching a detail request to its response.
    const response: unknown = JSON.parse(result.stdout, (key, value, context?: { source?: string }) =>
      (key === 'id' || key === 'articleId') && typeof value === 'number' ? context?.source : value)
    if (!object(response)) return receipt('invalid')
    if (result.code !== 0 || response.error || response.ok === false) return receipt(failure(response))
    if (typeof response.code !== 'string' && typeof response.code !== 'number') return receipt('invalid')
    if (!['0000', '200', '0', '000000', '00000'].includes(String(response.code))) return receipt(failure(response))
    const received = receipt('ok')
    return { ...received, ...leadsFor(action, target, response.data, Date.parse(received.receivedAt)) }
  } catch {
    return receipt(result.code === 0 ? 'invalid' : 'failed')
  }
}
