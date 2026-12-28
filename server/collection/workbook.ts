import { unzipSync } from 'fflate'
import { readSheet, type SheetData } from 'read-excel-file/node'

const maxBytes = 8 * 1024 * 1024
const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

// Restrict published XLSX files before handing them to the reader. The filter inspects
// the ZIP directory only. It never extracts a file or writes to disk.
export async function readWorkbookSheet(buffer: Buffer, sheet: string | number): Promise<SheetData> {
  try {
    if (buffer.length > maxBytes || buffer.readUInt32LE(0) !== 0x04034b50) throw Error()
    const names = new Set<string>()
    let expanded = 0
    unzipSync(buffer, { filter: ({ name, originalSize }) => {
      expanded += originalSize
      if (names.size >= 512 || names.has(name) || originalSize > 2 * maxBytes || expanded > 8 * maxBytes
        || name.includes('..') || name.startsWith('/') || name.includes('\\') || /vbaProject\.bin$/i.test(name)) throw Error()
      names.add(name)
      return false
    } })
    if (!names.has('xl/workbook.xml') || !names.has('[Content_Types].xml')) throw Error()
    const rows = await readSheet(buffer, sheet)
    if (!rows.length || rows.length > 20_000 || rows.some(row => row.length > 1024)) throw Error()
    return rows
  } catch {
    throw new Error('check_manually')
  }
}

// Callers construct fixed official URLs after checking the release and reference period.
export async function fetchWorkbook(url: string, request: typeof fetch = fetch): Promise<Buffer | null> {
  const source = new URL(url)
  if (source.protocol !== 'https:' || source.username || source.password) throw new Error('check_manually')
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(25_000) })
    .catch(() => { throw new Error('read_failed') })
  if (response.status === 404) return null
  if (response.status !== 200) throw new Error('http_' + response.status)
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  const archivePage = source.hostname === 'apps.bea.gov' && type === 'text/html'
  if ((!archivePage && type !== mime && type !== 'application/octet-stream')
    || !response.body || Number(response.headers.get('content-length')) > maxBytes) throw new Error('check_manually')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for await (const chunk of response.body) {
      size += chunk.byteLength
      if (size > maxBytes) break
      chunks.push(chunk)
    }
  } catch {
    throw new Error('read_failed')
  }
  if (size > maxBytes) throw new Error('check_manually')
  const data = Buffer.concat(chunks)
  if (archivePage && data.includes('<h1>The Page You Requested Was Not Found</h1>')) return null
  return data
}

export async function fetchSheet(url: string, sheet: string | number, request: typeof fetch = fetch): Promise<SheetData | null> {
  const data = await fetchWorkbook(url, request)
  return data && readWorkbookSheet(data, sheet)
}
