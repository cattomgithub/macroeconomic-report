import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dailyLimit, knownState, symbols, validQuery } from '../../../scripts/phase-3/futu.mjs'
import { instant, validPeriod } from '../../data/store.ts'
import { outcomes, type Check, type Receipt, type Outcome } from './types.ts'

const script = fileURLToPath(new URL('../../../scripts/phase-1/mac-session.sh', import.meta.url))
const notes = ['current_day_excluded', 'prior_local_days', 'snapshot_only', 'date_unknown', 'suspended',
  'no_update', 'market_only', 'state_unavailable', 'entitlement_only', 'missing', 'invalid_symbol',
  'unsupported', 'permission_denied']
type Run = (args: string[]) => Promise<string>
const remote: Run = args => new Promise(resolve => {
  const proc = execFile('/bin/sh', [script, ...args], {
    encoding: 'utf8', timeout: 100_000, maxBuffer: 32_768, killSignal: 'SIGKILL',
  }, (error, stdout) => resolve(error ? '' : stdout))
  proc.stdin?.end()
})

export function validFutu([host, kind, ...metrics]: string[]) {
  return host === 'cts4' && validQuery(kind, metrics)
}

// The transport returns a small projection. Refuse extra keys or unconstrained text before recording it.
export function validFutuCheck(c: Check, kind: string, metrics: string[], receivedAt: string) {
  if (Object.keys(c).some(k => !['metric', 'symbol', 'kind', 'count', 'delay', 'first', 'last', 'state', 'note', 'at'].includes(k))
    || c.kind !== kind || !Object.hasOwn(symbols, c.metric) || symbols[c.metric] !== c.symbol
    || (kind === 'permission' ? !c.metric.startsWith('futu.') : !metrics.includes(c.metric))
    || !Number.isInteger(c.count) || c.count < 0 || c.count > (kind === 'daily' ? dailyLimit : 1)
    || !c.note || !notes.includes(c.note) || !c.delay || !['delayed', 'realtime', 'unknown'].includes(c.delay)
    || (c.delay !== 'unknown' && kind !== 'snapshot')
    || (c.state !== undefined && !knownState(kind, c.state))
    || (!!c.state !== (c.count > 0 && ['permission', 'state'].includes(kind)))
    || (c.at !== undefined && instant(c.at) > receivedAt)
    || (!!c.at !== (c.count > 0 && ['permission', 'snapshot'].includes(kind)))) return false
  if (c.first === undefined && c.last === undefined) {
    return !c.count || kind === 'permission' || (kind === 'snapshot' && c.metric === 'fx.usdcnh')
  }
  return c.count > 0 && !!c.first && !!c.last && [c.first, c.last].every(d => d.length === 10 && validPeriod(d)) &&
    (c.count === 1 ? c.first === c.last : c.first < c.last)
}

export async function readFutu(args: string[], run: Run = remote): Promise<Receipt> {
  const valid = validFutu(args), [host, kind, ...metrics] = args
  const action = valid ? (metrics.length === 1 ? kind + ':' + metrics[0] : kind) : 'invalid'
  // A transport timeout may have occurred after the remote call. Reserve one query in that case.
  const fail = (outcome: Outcome, calls = 1): Receipt => ({
    provider: 'futu', action, calls, outcome, receivedAt: new Date().toISOString(),
  })
  if (!valid) return fail('invalid', 0)
  const output = await run([host, 'futunn-p2', kind, ...(metrics.length ? [metrics.join(',')] : [])]).catch(() => '')
  if (!output) return fail('unavailable')
  try {
    const { provider, action: reported, calls, outcome, receivedAt, checks = [] } = JSON.parse(output)
    if (provider !== 'futu' || reported !== action || ![0, 1].includes(calls) || !outcomes.includes(outcome)
      || instant(receivedAt) > new Date().toISOString() || !Array.isArray(checks)
      || new Set(checks.map(c => c.metric)).size !== checks.length
      || (!calls && (!['unavailable', 'auth'].includes(outcome) || checks.length))
      || (['ok', 'partial'].includes(outcome) && (!checks.some(c => c.count) ||
        (kind !== 'permission' && checks.length !== metrics.length)))
      || checks.some(c => !validFutuCheck(c, kind, metrics, receivedAt))) return fail('invalid')
    return { provider, action, calls, outcome, receivedAt, ...(checks.length && { checks }) }
  } catch { return fail('invalid') }
}
