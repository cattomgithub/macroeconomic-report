// One manual probe per capability. The key is read from stdin, never a command-line argument.
import { readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const checks = [
  ['index', '/api/a-share-index/prices/snapshot?thscodes=000001.SH'],
  // 2026-12-21 through 2026-12-25, Asia/Shanghai.
  ['futures', '/api/futures/prices/daily?thscode=850002.TI&start=1797782400000&end=1798214399000'],
  ['flash', '/api/news/flash/list?tag_id=21103&seq=0'],
]

export function summarize(name, status, response) {
  const code = Number.isInteger(response?.code) ? response.code : null
  if (status === 429 || code === 4001) {
    const reason = String(response?.message)
    return { code, result: reason.includes('daily_limited') ? 'daily_limited' : 'rate_limited' }
  }
  if (status === 401 || code === 2001) return { code, result: 'auth' }
  if (status === 403 || code === 2003) return { code, result: 'permission' }
  if (status !== 200 || code !== 0) return { code, result: 'check_manually' }
  const data = response.data
  const items = name === 'flash' ? data?.items : data?.item
  if (!Array.isArray(items)) return { code, result: 'unexpected_format' }
  if (!items.length) return { code, result: 'empty' }
  const valid = name === 'index'
    ? items.length === 1 && items[0].thscode === '000001.SH' && Number.isFinite(items[0].last_price)
    : name === 'futures'
      ? data.thscode === '850002.TI' && items.every(x => Number.isFinite(x.close_price))
      : items.every(x => typeof x.title === 'string' && typeof x.seq === 'string')
  const times = name === 'index' ? [data.timestamp] :
    items.map(x => name === 'flash' ? x.create_time_ms : x.timestamp)
  if (!valid || !times.every(t => Number.isSafeInteger(t) && t >= 1e12 && t < 1e13)) {
    return { code, result: 'check_manually', count: items.length }
  }
  return { code, result: 'matched', count: items.length, latestUTC: new Date(Math.max(...times)).toISOString() }
}

export async function probe(key, request = fetch, pause = wait) {
  if (!/^[a-zA-Z0-9_+./=~-]{16,512}$/.test(key)) return [{ result: 'invalid_input' }]
  const records = []
  for (const [name, path] of checks) {
    if (records.length) await pause(2100)
    const started = performance.now()
    try {
      const res = await request('https://fuyao.aicubes.cn' + path, {
        headers: { 'X-api-key': key, Accept: 'application/json' },
        redirect: 'error', signal: AbortSignal.timeout(15000),
      })
      const sample = summarize(name, res.status, await res.json().catch(() => null))
      records.push({ name, status: res.status, ...sample, ms: Math.round(performance.now() - started) })
      if (!['matched', 'empty', 'permission'].includes(sample.result)) break
    } catch (error) {
      records.push({ name, result: error.name === 'TimeoutError' ? 'timeout' : 'request_failed' })
      break
    }
  }
  return records
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.stdin.isTTY) {
    console.error('Supply a key via a secure input pipe. Interactive echo is disabled by refusing TTY input.')
    process.exitCode = 2
  } else {
    const results = await probe(readFileSync(0, 'utf8').trim())
    console.log(JSON.stringify(results))
    if (results.some(item => item.result !== 'matched')) process.exitCode = 1
  }
}
