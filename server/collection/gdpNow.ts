import { htmlDocument } from './documents.ts'
import type { Indicator, Release, Source } from '../data/types.ts'
import { localDate } from './csv.ts'

const url = 'https://www.atlantafed.org/en/research-and-data/data/gdpnow/current-and-past-gdpnow-commentaries'
const zone = 'America/New_York'
const family = 'US-GDPNOW', indicatorId = 'us.gdpnow', sourceId = 'atlanta-fed'
const ordinals = ['first', 'second', 'third', 'fourth']
const months = 'January February March April May June July August September October November December'.split(' ')

export const gdpNowSources: Source[] = [{
  id: sourceId, name: 'Federal Reserve Bank of Atlanta',
  usage: 'GDPNow 模型估计，仅供本人非商业学习，保留亚特兰大联储署名。与 BEA 公布值及具名调查分开。',
}]
export const gdpNowIndicators: Indicator[] = [{
  id: indicatorId, sourceId, family, name: 'GDPNow', economy: '美国', dimension: '增长景气',
  unit: '%', level: 'A', frequency: '随更新', annualized: true, adjustment: '季调', change: '环比折年率', validFrom: null,
  basis: '实际 GDP 季调环比折年模型估计，按目标季度与模型更新日留版',
}]

function release(period: string, date: string, value: number, seen: string): Release {
  return {
    family, sourceId, period, url, zone, vintage: 'model.' + date, timeBasis: 'retrieval',
    locator: 'Federal Reserve Bank of Atlanta，GDPNow，' + date + ' 更新，目标季度 ' + period + '，模型估计',
    firstSeenAt: seen, knownAt: seen, releasedAt: null, plannedAt: null,
    observations: [{ indicatorId, period, value, previous: null, before: null }],
  }
}

function checkPeriod(period: string) {
  if (!/^20\d\d-Q[1-4]$/.test(period)) throw new Error('check_manually')
}

export function parseGdpNow(period: string, html: string, seen: string): Release[] {
  checkPeriod(period)
  const today = localDate(zone, seen)
  const doc = htmlDocument(html)
  const target = ordinals[+period[6] - 1] + ' quarter of ' + period.slice(0, 4)
  if (!doc.title.includes('Current and Past GDPNow Commentaries')) throw new Error('check_manually')
  const result = new Map<string, Release>()
  for (const heading of doc.querySelectorAll('h2')) {
    const parts = []
    for (let el = heading.nextElementSibling; el && el.localName !== 'h2'; el = el.nextElementSibling) {
      parts.push(el.textContent)
    }
    const body = parts.join(' ').replace(/\s+/g, ' ').trim()
    if (!body.includes(target)) continue
    if (/\b(?:withdrawn|withdrawal|retracted|rescinded|erratum|correction|corrected|superseded|suspended)\b/i.test(body)) {
      throw new Error('check_manually')
    }
    const dateLabel = /^(\w+) (\d{1,2}), (20\d\d)$/.exec(heading.textContent.trim())
    const match = /^The (?:initial )?GDPNow model estimate for real GDP growth \(seasonally adjusted annual rate\) in the ((?:first|second|third|fourth) quarter of 20\d\d) is (-?\d{1,2}\.\d) percent on (\w+) (\d{1,2})\b/.exec(body)
    if (!match || !dateLabel) throw new Error('check_manually')
    // A commentary can compare the previous quarter. Only the lead estimate defines the target.
    if (match[1] !== target) continue
    const [, month, day, year] = dateLabel
    const date = year + '-' + String(months.indexOf(month) + 1).padStart(2, '0') + '-' + day.padStart(2, '0')
    if (month !== match[3] || +day !== +match[4] || !Number.isFinite(Date.parse(date))
      || Number(year) < +period.slice(0, 4) || Number(year) > +period.slice(0, 4) + 1
      || new Date(date).toISOString().slice(0, 10) !== date || date > today || result.has(date)) {
      throw new Error('check_manually')
    }
    result.set(date, release(period, date, +match[2], seen))
  }
  return [...result.values()].sort((a, b) => a.vintage.localeCompare(b.vintage))
}

export async function fetchGdpNow(period: string, request: typeof fetch = fetch): Promise<Release[]> {
  checkPeriod(period)
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) })
    .catch(() => { throw new Error('read_failed') })
  if (response.status === 404) return []
  if (response.status !== 200) throw new Error('http_' + response.status)
  if (!/^text\/html\b/i.test(response.headers.get('content-type') ?? '')
    || Number(response.headers.get('content-length')) > 524_288) throw new Error('check_manually')
  const html = await response.text().catch(() => { throw new Error('read_failed') })
  if (Buffer.byteLength(html) > 524_288) throw new Error('check_manually')
  return parseGdpNow(period, html, new Date().toISOString())
}

// Federal Reserve Bank of Atlanta. Two consecutive model releases, for personal study.
export const gdpNowSample = [
  release('2026-Q4', '2026-12-17', 1.5, '2026-12-27T19:20:51.304Z'),
  release('2026-Q4', '2026-12-23', 0.8, '2026-12-27T19:20:51.304Z'),
]
