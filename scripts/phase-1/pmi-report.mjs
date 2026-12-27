// Build the factual paragraph from a frozen observation. Never query a forecast on release day.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { pmiExpectation, comparePmi } from './pmi-expectation.mjs'
import { timestamp } from './wind-calendar.mjs'
import { fetchPmiRelease } from './nbs-pmi.mjs'

export async function report(snapshot, { url, request, now = Date.now } = {}) {
  const expectation = pmiExpectation(snapshot, { now: now() })
  if (!expectation) return { result: 'unverified_snapshot' }
  if (now() < timestamp(expectation.publishAt)) return { result: 'pending_release', expectation }
  const official = await fetchPmiRelease(snapshot.period, snapshot.day, { url, request, now })
  if (official.result !== 'verified') return { result: official.result, expectation }

  const published = timestamp(official.publishedAt)
  const observed = timestamp(official.observedAt)
  if (official.day !== snapshot.day || official.period !== snapshot.period ||
      !(published <= observed && observed <= now())) return { result: 'check_manually' }
  // An earlier-than-planned publication shortens the admissible evidence window.
  const frozen = pmiExpectation(snapshot, { now: now(), publishedAt: official.publishedAt })
  if (!frozen) return { result: 'unverified_snapshot', official }
  const comparison = comparePmi(frozen, official.value)
  return { result: 'compared', official, ...comparison,
    text: '引自国家统计局网站 www.stats.gov.cn，' + snapshot.period + ' ' + comparison.text +
      ' 预测数据来源于 Wind Alice 万得金融数据服务及富途牛牛。' }
}

export function scenario(snapshot, value, now = Date.now()) {
  const expectation = pmiExpectation(snapshot, { now })
  if (!expectation) return { result: 'unverified_snapshot' }
  const comparison = comparePmi(expectation, value)
  return { ...comparison, result: 'scenario', text: '【假设情景，非公布数据】' + comparison.text }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, file, arg, ...rest] = process.argv.slice(2)
  const simulate = mode === '--scenario'
  if (!file || rest.length || !(simulate || mode === '--official') ||
      (simulate && (!/^\d{1,3}(?:\.\d{1,6})?$/.test(arg) || Number(arg) > 100))) {
    console.error('Usage: node pmi-report.mjs --official SNAPSHOT [NBS_URL] | --scenario SNAPSHOT VALUE')
    process.exitCode = 2
  } else {
    try {
      const snapshot = JSON.parse(readFileSync(file, 'utf8'))
      const output = simulate ? scenario(snapshot, Number(arg)) : await report(snapshot, { url: arg })
      console.log(JSON.stringify(output))
      if (!['scenario', 'compared', 'pending_release'].includes(output.result)) process.exitCode = 1
    } catch {
      console.error('{"result":"check_manually"}')
      process.exitCode = 1
    }
  }
}
