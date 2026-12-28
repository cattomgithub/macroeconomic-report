import { calendarAgent, retireCalendarAgent } from './calendar-agent.ts'

const overnight = {
  label: 'local.macroeconomic-report.audit-20261229', scheduledAt: '2026-12-29T09:15:00+08:00',
  report: 'overnight-20261229-0915.json', script: './overnight.ts',
}

export const auditAgent = calendarAgent.bind(null, overnight)
export const retireAuditAgent = retireCalendarAgent.bind(null, overnight)

if (import.meta.main) {
  try {
    const result = auditAgent(process.argv.slice(2))
    process.stdout.write(typeof result === 'string' ? result : JSON.stringify(result) + '\n')
  } catch (error) {
    const text = error instanceof Error ? error.message : ''
    console.error(/^[a-z_]+$/.test(text) ? text : 'audit_agent_failed')
    process.exitCode = 1
  }
}
