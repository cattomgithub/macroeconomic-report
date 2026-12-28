import type { Report, Part } from '../reports.ts'
import type { claimNextResearch } from '../monitor/editions.ts'

export type Assignment = Omit<NonNullable<ReturnType<typeof claimNextResearch>>, 'lease'>
export type RevisionInput = { id: number, replaces: number | null }
export type Revision = {
  mode: 'partial' | 'full'
  baseVersion: number
  baseCutoff: string
  basePublishedAt: string
  title: string
  headings: string[]
  inputs: RevisionInput[]
  replaced: Pick<Evidence['facts'][number], 'id'|'indicator'|'period'|'basis'|'unit'|'value'|'knownAt'|'source'|'url'>[]
  parts: Part[]
}
export type Evidence = {
  task: Assignment
  revision?: Revision
  missing?: { indicator: string, period: string }[]
  facts: {
    id: number, indicator: string, economy: string, dimension: string,
    name: string, basis: string, unit: string, period: string,
    value: number, previous: number | null, before: number | null,
    knownAt: string, releasedAt: string | null, source: string, url: string, locator: string,
    timing?: 'released' | 'background' | 'observed', family?: string, releasePeriod?: string, vintage?: string, scope?: string | null,
    zone?: string, firstSeenAt?: string | null, usage?: string,
    deltaUnit?: string, revision?: number | null, consensusStatus?: string
  }[]
  announcement: {
    title: string, source: string, url: string, impact?: string, releasedAt?: string | null, firstSeenAt?: string | null
  } | null
  history: {
    id: string, version: number, publishedAt: string, summary: string,
    kind?: Report['kind'], period?: string, cutoff?: string, allocations?: string[]
  }[]
  calendar: {
    family: string, period: string, plannedAt: string | null, date?: string | null, zone?: string, source?: string
  }[]
  gaps: string[]
}
export type Manuscript = {
  title: string, changes: string, parts: Part[]
  revision?: { mode: Revision['mode'], changed: boolean }
}
export type Review = { verdict: 'approved' | 'revise' | 'blocked', findings: string }
export type Feedback = { draft: Manuscript | null, findings: string }
export type Model = (role: 'writer' | 'reviewer', prompt: string) => Promise<string>
