// One-shot connectivity and identity checks. No scheduler, writes, retries or third-party credentials.
import { readFileSync } from 'node:fs'
import { setTimeout as pause } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { archive, matchesSample, parseRelease } from './bls.mjs'
import { study, studyCase } from './study.mjs'

function requestOptions() {
  return {
    headers: { 'user-agent': 'macroeconomic-report/0.1 (personal research; manual verification)' },
    signal: AbortSignal.timeout(20000), redirect: 'error',
  }
}

// The optional personal study path never treats a series as an official publication.
export async function checkDated(event, period, date, request = fetch) {
  const sample = studyCase(event, period, date)
  const source = archive(event, date)
  const at = new Date().toISOString()
  let response
  try {
    response = await request(source, requestOptions())
  } catch { /* A network failure permits a separately labelled personal comparison. */ }
  const status = response?.status ?? null
  if (response?.ok) {
    try {
      const release = parseRelease(event, date, period, await response.text())
      return { at, status, outcome: 'release_parsed', release }
    } catch {
      // Unexpected text can indicate wrong timing, units or a changed release. Do not hide it.
      return { at, status, source, outcome: 'check_manually' }
    }
  }
  const result = { at, event, period, date, source, status, outcome: 'pending_sync' }
  await study(request, line => { result.personalStudy = JSON.parse(line) }, pause, [sample])
  return result
}

async function check(id, url, verify) {
  const at = new Date().toISOString()
  const start = performance.now()
  let status = null, result
  try {
    const response = await fetch(url, requestOptions())
    status = response.status
    result = !response.ok ? 'http_error' : verify(await response.text()) ? 'matched' : 'check_manually'
  } catch (error) {
    result = error.name === 'TimeoutError' ? 'timeout' : status === 200 ? 'check_manually' : 'network_error'
  }
  console.log(JSON.stringify({ id, at, status, result, elapsedMs: Math.round(performance.now() - start) }))
  if (result !== 'matched') process.exitCode = 1
  return status
}

async function checkSamples() {
  const releases = JSON.parse(readFileSync(new URL('../../docs/phase-1/releases.json', import.meta.url)))
  for (const id of ['US-CPI', 'US-NFP']) {
    const release = releases.find(r => r.event === id)
    const status = await check(id, release.source, html => {
      return matchesSample(parseRelease(id, release.date, release.period, html), release)
    })
    if (status === 403 || status === 429) break
    await pause(1500)
  }

  const hicp = releases.find(r => r.event === 'EA-HICP' && r.vintage === 'full')
  const filters = { time: hicp.period, geo: 'EA21', unit: 'RCH_A', coicop18: 'TOTAL' }
  const url = new URL('https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/prc_hicp_minr')
  url.search = new URLSearchParams({ lang: 'en', ...filters })
  await check('EA-HICP', url, text => {
    const data = JSON.parse(text)
    return data.size.every(n => n === 1) &&
      Object.entries(filters).every(([key, code]) => data.dimension[key].category.index[code] === 0) &&
      data.value[0] === hicp.observations[0].value
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, ...args] = process.argv.slice(2)
  if (mode === undefined) await checkSamples()
  else {
    try {
      if (mode !== '--personal-study' || args.length !== 3) throw new Error()
      const result = await checkDated(...args)
      console.log(JSON.stringify(result))
      if (result.outcome !== 'release_parsed') process.exitCode = 1
    } catch {
      console.error('Usage: node sources.mjs [--personal-study US-CPI|US-NFP YYYY-MM YYYY-MM-DD]')
      process.exitCode = 2
    }
  }
}
