import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const maxBytes = 8 * 1024 * 1024
const bundled = join(homedir(), '.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3')

// Same local parser as the phase 1 release checks. No filenames, URLs or credentials go to Python.
// Drain exactly the validated bytes before importing the PDF library. A
// larger read can wait for pipe EOF even after the full PDF has arrived.
const script = [
  'import io,sys',
  'size=int(sys.argv[2])',
  'if not 5 <= size <= ' + maxBytes + ': sys.exit(43)',
  'data=sys.stdin.buffer.read(size)',
  'if len(data) != size: sys.exit(43)',
  'try: import pdfplumber',
  'except ImportError: sys.exit(42)',
  'with pdfplumber.open(io.BytesIO(data), pages=list(range(1, int(sys.argv[1])+1))) as pdf:',
  ' for p in pdf.pages: print(p.extract_text())',
].join('\n')

export function pdfText(input: Uint8Array, pages = 1): string {
  if (input.byteLength > maxBytes || Buffer.from(input.subarray(0, 5)).toString() !== '%PDF-'
    || !Number.isInteger(pages) || pages < 1 || pages > 8) throw new Error('check_manually')
  const args = ['-I', '-B', '-c', script, String(pages), String(input.byteLength)]
  const child = spawnSync(existsSync(bundled) ? bundled : 'python3', args, {
    input, stdio: ['pipe', 'pipe', 'ignore'], encoding: 'utf8', timeout: 15_000, killSignal: 'SIGKILL',
    maxBuffer: 1_048_576, env: { PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin', LANG: 'en_US.UTF-8' },
  })
  if ((child.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT' || child.status === 42) {
    throw new Error('pdf_unavailable')
  }
  if (child.status !== 0 || child.error || !child.stdout.trim()) throw new Error('check_manually')
  return child.stdout
}

export async function fetchPdfText(url: string, pages = 1, request: typeof fetch = fetch): Promise<string | null> {
  const source = new URL(url)
  if (source.protocol !== 'https:' || source.username || source.password) throw new Error('check_manually')
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(15_000) })
    .catch(() => { throw new Error('read_failed') })
  if (response.status === 404) return null
  if (response.status !== 200) throw new Error('http_' + response.status)
  if (!response.body || !/^application\/pdf\b/i.test(response.headers.get('content-type') ?? '')
    || Number(response.headers.get('content-length')) > maxBytes) throw new Error('check_manually')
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
  return pdfText(Buffer.concat(chunks), pages)
}
