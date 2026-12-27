export interface Source {
  id: string
  name: string
  usage: string
}

export interface Indicator {
  id: string
  family: string
  economy: string
  dimension: string
  name: string
  basis: string
  unit: string
  frequency: string
  change: string
  adjustment: string
  annualized: boolean
  validFrom: string | null
  sourceId: string
  level: 'S' | 'A' | 'B'
}

export interface Observation {
  indicatorId: string
  period: string
  /** Explicit city or covered institutions. Omitted for national, single-series releases. */
  scope?: string
  value: number
  previous: number | null
  before: number | null
}

export interface Release {
  family: string
  period: string
  vintage: string
  sourceId: string
  url: string
  locator: string
  zone: string
  plannedAt: string | null
  releasedAt: string | null
  firstSeenAt: string | null
  knownAt: string
  timeBasis: string
  observations: Observation[]
}

export interface Forecast {
  family: string
  period: string
  plannedAt: string
  indicatorId: string
  sourceId: string
  series: string
  kind: 'vendor' | 'survey'
  capturedAt: string
  surveyCutoff: string | null
  value: number
  details: Record<string, unknown>
}
