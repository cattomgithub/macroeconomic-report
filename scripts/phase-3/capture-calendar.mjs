// One explicitly requested Wind query and, if matched, one bounded Futu cross-check.
// No timers, automatic retries, raw account responses or overwriting an earlier receipt.
import { closeSync, openSync, writeFileSync } from 'node:fs'
import { probe } from '../phase-1/calendar.mjs'
import { blsCalendar } from '../../server/collection/blsCalendar.ts'

const codes = { nfp: ['G0000070'], cpi: ['G0000032', 'G0000027', 'G0000034', 'G0000029'] }
const [flag, host, kind, day, file] = process.argv.slice(2)
const plan = blsCalendar.find(p => p.family === (kind === 'nfp' ? 'US-NFP' : 'US-CPI') && p.date === day)
if (process.argv.length !== 7 || flag !== '--mac' || !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(host)
  || !Object.hasOwn(codes, kind) || !/^20\d\d-\d\d-\d\d$/.test(day) || !Number.isFinite(Date.parse(day))
  || !plan?.plannedAt || Date.now() >= Date.parse(plan.plannedAt)) {
  throw new Error('expected_pre_release_calendar: --mac HOST nfp|cpi FUTURE_DATE NEW_FILE')
}
const fd = openSync(file, 'wx', 0o600)
try {
  const response = await probe(['--mac', host, 'indicators', '美国', day], { crossTarget: kind })
  const select = row => codes[kind].includes(row.edbIndexCode)
  const { result, provenance, source, primary, country, date, receivedAt, crossCheck } = response
  const receipt = {
    kind, date, result, provenance, source, primary, country, receivedAt,
    rows: response.rows?.filter(select) ?? [],
    crossCheck: { ...crossCheck, rows: crossCheck?.rows?.filter(select) ?? [] },
  }
  writeFileSync(fd, JSON.stringify(receipt, null, 2) + '\n')
  console.log(JSON.stringify({ kind, result, receivedAt, matches: receipt.rows.length,
    crossCheck: crossCheck?.result, verified: receipt.crossCheck.rows.filter(r => r.gaps?.length === 0).length }))
  if (!receipt.rows.length) process.exitCode = 1
} finally {
  closeSync(fd)
}
