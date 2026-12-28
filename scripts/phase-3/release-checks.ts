import { readFileSync } from 'node:fs'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { openReader, openWriter } from '../../server/db.ts'
import { verifyResidentDatabase } from '../../server/recovery.ts'
import { verifyWindow, windowStatus } from '../../server/collection/releaseWindow.ts'
import { calendarAgent, retireCalendarAgent } from './calendar-agent.ts'
import { privatePath, publishReport } from './private-report.ts'

// Keep the three existing appointments fixed. A change to the underlying
// release calendar must require a review, not silently move a one-time job.
const period = '2026-12'
const appointments = {
  'CN-PMI': '2026-12-31T09:40:00+08:00',
  'US-NFP': '2027-01-08T21:40:00+08:00',
  'US-CPI': '2027-01-13T21:40:00+08:00',
}
const families = Object.keys(appointments)
const minute = 60_000

export function releasePlan(family: string) {
  if (!Object.hasOwn(appointments, family)) throw Error('unknown_release')
  const scheduledAt = appointments[family as keyof typeof appointments]
  const due = Date.parse(scheduledAt)
  const plannedAt = new Date(due - 10 * minute).toISOString()
  const closesAt = scheduledAt.slice(0, 11) + (family === 'CN-PMI' ? '10' : '22') + ':00:00+08:00'
  const name = 'release-' + family.toLowerCase() + '-202612'
  return {
    family, period, plannedAt, scheduledAt, closesAt,
    agent: { label: 'local.macroeconomic-report.' + name, scheduledAt,
      report: name + '.json', script: './release-checks.ts', argument: family },
  }
}

type Plan = ReturnType<typeof releasePlan>
function readSaved(root: string, plan: Plan) {
  privatePath(root, true)
  const path = join(root, plan.agent.report)
  if (!privatePath(path, false)) return
  const saved = JSON.parse(readFileSync(path, 'utf8'))
  if (saved?.family !== plan.family || saved.period !== period || saved.scheduledAt !== plan.scheduledAt ||
      typeof saved.status !== 'string' || !saved.checkedAt) throw Error('invalid_release_report')
  return saved
}

function timing(plan: Plan) {
  const { family, period, plannedAt, scheduledAt, closesAt } = plan
  return { family, period, plannedAt, scheduledAt, closesAt }
}

// The SSH viewer never opens the database or executes the verification.
export function showRelease(root: string, family: string) {
  const plan = releasePlan(family)
  return readSaved(root, plan) ?? { ...timing(plan),
    status: Date.now() < Date.parse(plan.scheduledAt) ? 'not_due' : 'no_report' }
}

function preflight(root: string, plan: Plan) {
  const file = join(root, 'resident.sqlite')
  verifyResidentDatabase(file)
  const reader = openReader(file)
  try {
    const meta = windowStatus(reader, plan.family, period, new Date().toISOString())
    if (meta?.plannedAt !== plan.plannedAt) throw Error('schedule_changed')
  } finally { reader.close() }
  return file
}

async function collect(root: string, plan: Plan, request: typeof fetch) {
  if (Date.now() >= Date.parse(plan.closesAt)) return { status: 'missed_window' }
  try {
    const file = preflight(root, plan)
    const db = openWriter(file)
    try {
      // verifyWindow enforces the release cutoff and a single SQLite claim.
      // No inherited environment setting may re-enable BLS archive polling.
      return await verifyWindow(db, plan.family, period, request, { noticesOnly: true })
    } finally { db.close() }
  } catch (error) {
    return { status: error instanceof Error && error.message === 'schedule_changed'
      ? 'schedule_changed' : 'verification_unavailable' }
  }
}

export async function runRelease(root: string, family: string, request: typeof fetch = fetch) {
  const plan = releasePlan(family)
  if (Date.now() < Date.parse(plan.scheduledAt)) return { ...timing(plan), status: 'not_due' }
  const saved = readSaved(root, plan)
  if (saved) return saved
  const startedAt = new Date().toISOString()
  const result = await collect(root, plan, request)
  const record = { ...timing(plan), startedAt, checkedAt: new Date().toISOString(), ...result }
  // Another caller may already be handling the only authorized attempt.
  // Never let its duplicate preempt the real result.
  if (result.status !== 'already_attempted') publishReport(root, plan.agent.report, record)
  return record
}

async function main() {
  const [action, family, ...extra] = process.argv.slice(2)
  const root = join(userInfo().homedir, 'Library/Application Support/macroeconomic-report')
  if (extra.length) throw Error('invalid_command')
  if (action === 'show') return (family ? [family] : families).map(f => showRelease(root, f))
  if (action === 'status' && !family) return families.map(f => calendarAgent(releasePlan(f).agent, ['status']))
  if (!family) throw Error('invalid_command')
  const plan = releasePlan(family)
  if (action === 'print') return calendarAgent(plan.agent, ['print'])
  if (action === 'install') {
    privatePath(root, true)
    preflight(root, plan)
    return calendarAgent(plan.agent, ['install'])
  }
  if (action !== 'run') throw Error('invalid_command')
  const report = await runRelease(root, family)
  if (report.status !== 'not_due' && report.status !== 'already_attempted') retireCalendarAgent(plan.agent)
  // launchd receives only the status. Private comparisons stay on disk.
  return { family, status: report.status }
}

if (import.meta.main) {
  process.umask(0o077)
  try {
    const result = await main()
    process.stdout.write(typeof result === 'string' ? result : JSON.stringify(result, null, 2) + '\n')
  } catch (error) {
    const code = error instanceof Error ? error.message : ''
    console.error(/^[a-z_]+$/.test(code) ? code : 'release_check_failed')
    process.exitCode = 1
  }
}
