import { parse } from 'csv-parse/sync'

// The longer history endpoints opt into a larger, still bounded response.
const limit = 65_536

export async function downloadCsv(url: string, request: typeof fetch, maxBytes = limit): Promise<string> {
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(maxBytes > limit ? 40_000 : 15_000) })
    .catch(() => { throw new Error('read_failed') })
  if (!response.ok) throw new Error('http_' + response.status)
  if (response.status !== 200 || !/^(text|application)\/csv(;|$)/i.test(response.headers.get('content-type') ?? '')
    || Number(response.headers.get('content-length')) > maxBytes) throw new Error('check_manually')
  const csv = await response.text().catch(() => { throw new Error('read_failed') })
  if (Buffer.byteLength(csv) > maxBytes) throw new Error('check_manually')
  return csv
}

export function csvRows(csv: string, maxChars = limit): string[][] {
  if (typeof csv !== 'string' || csv.length > maxChars) throw new Error('check_manually')
  try {
    return parse(csv, { bom: true, trim: true, max_record_size: 4096, skip_empty_lines: true })
  } catch {
    throw new Error('check_manually')
  }
}

export function localDate(zone: string, capturedAt: string): string {
  const captured = new Date(capturedAt)
  if (!Number.isFinite(+captured) || captured.toISOString() !== capturedAt) throw new Error('check_manually')
  return new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(captured)
}

export function validateMonth(month: string) {
  if (typeof month !== 'string' || !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('check_manually')
}

export function monthRange(from: string, to: string) {
  validateMonth(from)
  validateMonth(to)
  if (from > to || from.slice(0,4) !== to.slice(0,4)) throw new Error('invalid_range')
  return { start: from + '-01', end: new Date(Date.UTC(+to.slice(0,4), +to.slice(5), 0)).toISOString().slice(0,10) }
}

export function checkTradingDate(period: string, month: string, today: string) {
  const day = new Date(period + 'T00:00:00Z')
  if (period.slice(0, 7) !== month || !Number.isFinite(+day) || day.toISOString().slice(0, 10) !== period
    || [0, 6].includes(day.getUTCDay()) || period > today) throw new Error('check_manually')
}
