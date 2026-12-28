export const providers = ['wind', 'futu', 'etfirst', 'fuyao'] as const
export type Provider = typeof providers[number]
export const outcomes = ['ok', 'partial', 'empty', 'auth', 'permission', 'rate_limited', 'daily_limited',
  'timeout', 'unavailable', 'invalid', 'failed'] as const
export type Outcome = typeof outcomes[number]

// Only projections of what could be verified. No raw prices, news bodies or result payloads.
export type CheckDay = {
  day: string
  comparison?: 'equal' | 'different' | 'missing_local' | 'missing_vendor'
  referenceId?: number
  sameAtTwoDecimals?: boolean
}
export type Check = {
  metric: string
  symbol: string
  kind: 'daily' | 'snapshot' | 'minute' | 'permission' | 'state' | 'series' | 'settlement'
  count: number
  first?: string
  last?: string
  at?: string
  delay?: 'unknown' | 'delayed' | 'realtime'
  state?: string
  note?: string
  points?: CheckDay[]
}
export type Lead = {
  kind: 'topic' | 'article' | 'flash'
  id: string
  title: string
  origin?: string
  listedAt?: string
  createdAt?: string
  modifiedAt?: string
  anomalyAt?: string
  tradeDate?: string
}
export type Receipt = {
  provider: Provider
  action: string
  receivedAt: string
  outcome: Outcome
  calls: number
  checks?: Check[]
  leads?: Lead[]
}
