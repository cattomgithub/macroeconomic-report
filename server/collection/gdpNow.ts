import { unzipSync, zipSync } from 'fflate'
import { htmlDocument, xmlDocument } from './documents.ts'
import { readWorkbookSheet } from './workbook.ts'
import type { SheetData } from 'read-excel-file/node'
import type { Indicator, Release, Source } from '../data/types.ts'
import { localDate } from './csv.ts'

const url = 'https://www.atlantafed.org/en/research-and-data/data/gdpnow/current-and-past-gdpnow-commentaries'
export const gdpNowCommentaryUrl = url
export const gdpNowArchiveUrl = 'https://www.atlantafed.org/-/media/Project/Atlanta/FRBA/Documents/research-and-data/data/gdpnow/GDPTrackingModelDataAndForecasts.xlsx'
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

// Accept the official post-launch TrackingArchives sheet or its projection
// onto the three named columns. Excel dates here are labels at UTC midnight.
export function parseGdpNowArchive(sheetName: string, rows: SheetData, seen: string): Release[] {
  const today = localDate(zone,seen)
  if (sheetName !== 'TrackingArchives' || !rows.length || rows.length > 20_000) throw Error('check_manually')
  const [header, ...data] = rows
  const [dateColumn, targetColumn, modelColumn] = ['Forecast Date','Quarter being forecasted','GDP Nowcast'].map(name => {
    const i = header.indexOf(name)
    if (i < 0 || header.lastIndexOf(name) !== i) throw Error('check_manually')
    return i
  })
  const dateLabel = (cell: unknown) => {
    if (!(cell instanceof Date) || !Number.isFinite(+cell) || +cell % 86400000) throw Error('check_manually')
    return cell.toISOString().slice(0,10)
  }
  const result: Release[] = []
  let previous = ''
  for (const row of data) {
    const target = dateLabel(row[targetColumn])
    if (target < '2024-01-01' || target > '2026-09-30') continue
    const end = ['03-31','06-30','09-30','12-31'].indexOf(target.slice(5))
    const date = dateLabel(row[dateColumn])
    const value = row[modelColumn]
    const start = new Date(Date.UTC(+target.slice(0,4),3*end,1)).toISOString().slice(0,10)
    if (end < 0 || date < start || date <= previous || date > today ||
        Date.parse(date) - Date.parse(target) > 92*86400000 || [0,6].includes(new Date(date).getUTCDay()) ||
        typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) >= 100) throw Error('check_manually')
    previous = date
    const period = target.slice(0,4) + '-Q' + (end+1)
    const item = release(period,date,value,seen)
    result.push({...item, url:gdpNowArchiveUrl, locator:item.locator + '，TrackingArchives，GDP Nowcast'})
  }
  return result
}

const maxArchiveBytes = 16 * 1024 * 1024
const archiveSheet = 'TrackingArchives'

// The official file exceeds the ordinary 8 MiB workbook limit. Keep the
// generic reader's limits intact and pass it only this sheet plus metadata.
async function archiveRows(bytes: Buffer): Promise<SheetData> {
  const needed = new Set(['[Content_Types].xml','_rels/.rels','xl/workbook.xml',
    'xl/_rels/workbook.xml.rels','xl/styles.xml','xl/sharedStrings.xml'])
  const names = new Set<string>()
  let total = 0
  const parts = unzipSync(bytes,{filter({name,originalSize}) {
    total += originalSize
    if (names.size >= 512 || names.has(name) || name.includes('..') || name.startsWith('/') || name.includes('\\') ||
      /vbaProject\.bin$/i.test(name) || originalSize > 2 * maxArchiveBytes || total > 8 * maxArchiveBytes) {
      throw Error('check_manually')
    }
    names.add(name)
    return needed.has(name)
  }})
  const xml = (name: string) => xmlDocument(new TextDecoder('utf-8',{fatal:true}).decode(parts[name]))
  const sheet = Array.from(xml('xl/workbook.xml').getElementsByTagNameNS('*','sheet'))
    .filter(s=>s.getAttribute('name')===archiveSheet)
  const id = sheet[0]?.getAttribute('r:id')
  if (!id || sheet.length!==1) throw Error('check_manually')
  const links = Array.from(xml('xl/_rels/workbook.xml.rels').getElementsByTagNameNS('*','Relationship'))
    .filter(r=>r.getAttribute('Id')===id)
  if (links.length!==1 || links[0].hasAttribute('TargetMode') ||
    !links[0].getAttribute('Type')?.endsWith('/worksheet')) throw Error('check_manually')
  const target = links[0].getAttribute('Target') ?? ''
  if (!/^(?:\/xl\/)?worksheets\/sheet\d+\.xml$/.test(target)) throw Error('check_manually')
  const path = target.startsWith('/') ? target.slice(1) : 'xl/'+target
  if (!names.has(path)) throw Error('check_manually')
  const data = unzipSync(bytes,{filter:r=>r.name===path && r.originalSize<=maxArchiveBytes})
  if (!data[path]) throw Error('check_manually')
  const subset = zipSync({...parts,...data},{level:1})
  return readWorkbookSheet(Buffer.from(subset),archiveSheet)
}

export async function fetchGdpNowHistory(from: string, to: string, request: typeof fetch = fetch): Promise<Release[]> {
  checkPeriod(from)
  checkPeriod(to)
  if (from<'2024-Q1' || to>'2026-Q3' || from>to) throw Error('invalid_range')
  const response = await request(gdpNowArchiveUrl,{redirect:'error',signal:AbortSignal.timeout(45_000)})
    .catch(()=>{throw Error('read_failed')})
  if (response.status!==200) throw Error('http_'+response.status)
  const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (!response.body || Number(response.headers.get('content-length'))>maxArchiveBytes ||
    (mime!=='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' &&
      mime!=='application/octet-stream')) throw Error('check_manually')
  const chunks: Uint8Array[] = []
  let size=0
  try {
    for await (const chunk of response.body) {
      size+=chunk.byteLength
      if (size>maxArchiveBytes) break
      chunks.push(chunk)
    }
  } catch { throw Error('read_failed') }
  if (size>maxArchiveBytes) throw Error('check_manually')
  const seen=new Date().toISOString()
  try {
    const rows=await archiveRows(Buffer.concat(chunks))
    return parseGdpNowArchive(archiveSheet,rows,seen).filter(r=>r.period>=from && r.period<=to)
  } catch { throw Error('check_manually') }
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
