import type { DatabaseSync } from 'node:sqlite'
import type { Feed } from './feeds.ts'
import { hasSeparatePbcStock } from './pbc.ts'

// Minimum sets actually located in the archives. Never project a release
// schedule or an unavailable intermediate edition onto other periods.
function required(feed: Feed, period: string) {
  if (feed === 'pbc' && hasSeparatePbcStock(period)) {
    return {family:'CN-AFRE', editions:['release','current']}
  }
  if (feed === 'cn-gdp' && /^202[45]-Q[1-4]$/.test(period)) {
    return {family:'CN-GDP', editions:['initial','table.2026-Q3']}
  }
  if (feed === 'us-gdp' && period >= '2024-Q1' && period <= '2026-Q3') {
    return {family:'US-GDP', editions:period==='2025-Q3' ? ['initial','updated'] : ['initial','second','third']}
  }
  if (feed === 'jp-gdp' && period >= '2024-Q1' && period <= '2026-Q3') {
    const editions=['first','second']
    if (period==='2024-Q1') editions.push('second.revised')
    return {family:'JP-GDP', editions}
  }
  if (feed === 'jp-wages' && period >= '2024-01' && period <= '2026-10') {
    return {family:'JP-WAGES', editions:['initial','full']}
  }
  if (feed === 'jp-trade' && period >= '2024-01' && period <= '2026-11') {
    const editions=['initial']
    if (period >= '2024-05') editions.push('second')
    if (!['2024-12','2025-12','2026-11'].includes(period)) editions.push('full')
    if (period < '2026-01') editions.push('fixed')
    return {family:'JP-TRADE', editions}
  }
}

// This also checks jobs completed by older releases of the collector.
// A prior successful snapshot need not include a newly found bulletin.
export function missingEditions(db: DatabaseSync, feed: Feed, period: string, asOf: string) {
  const spec = required(feed,period)
  if (!spec) return []
  const rows = db.prepare('SELECT vintage FROM releases WHERE family=? AND period=? AND known_at<=?')
    .all(spec.family,period,asOf)
  const seen = new Set(rows.map(r=>String(r.vintage).replace(/\.(v|add)\d+$/,'')))
  if (seen.has('historical.2026-Q3') || seen.has('revised.2026-Q3')) seen.add('table.2026-Q3')
  return spec.editions.filter(v=>!seen.has(v))
}
