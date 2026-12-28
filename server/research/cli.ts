import { spawn } from 'node:child_process'
import { lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { writerSchema, reviewerSchema } from './templates.ts'

type Role = 'writer' | 'reviewer'
const deny = ['read_file', 'write_file', 'read_url', 'execute_url', 'command', 'unsandboxed', 'mcp']
  .map(action => action + '(*)')
const disabled = ['shell_tool', 'unified_exec', 'apps', 'plugins', 'hooks', 'view_image', 'image_generation']
  .flatMap(feature => ['--disable', feature])

// Classify diagnostics locally. Never forward CLI logs, partial output or an OS error to the queue.
class CliError extends Error {}
function failure(text: string) {
  if (/quota|usage limit|rate.limit|credits? exhausted|resource.exhausted|\b429\b|配额|额度/i.test(text)) return 'cli_quota'
  if (/unauth|token expired|invalid.grant|log ?in required|sign in|not logged|\b401\b|认证|登录/i.test(text)) return 'cli_auth'
  if (/time[ _-]?out|timed out|超时/i.test(text)) return 'cli_timeout'
  return 'cli_error'
}

function execute(bin: string, args: string[], cwd: string, input: string) {
  const home = homedir()
  const env = {
    HOME: home, LANG: 'en_US.UTF-8', TMPDIR: cwd,
    PATH: [join(home, '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', dirname(process.execPath),
      '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
  }
  return new Promise<string>((resolve, reject) => {
    const child = spawn(bin, args, { env, cwd, detached: true })
    let output = '', diagnostics = '', bytes = 0, stopped = false
    const abort = (code: string) => {
      if (stopped) return
      stopped = true
      clearTimeout(timeout)
      if (child.pid) {
        try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
      }
      child.stdin.destroy()
      child.stdout.destroy()
      child.stderr.destroy()
      reject(new CliError(code))
    }
    const timeout = setTimeout(() => abort('cli_timeout'), 600_000)
    child.on('error', () => abort('cli_unavailable'))
    child.stdin.on('error', () => { /* The exit code and diagnostics identify an early exit. */ })
    child.stdout.setEncoding('utf8').on('data', (part: string) => {
      bytes += Buffer.byteLength(part)
      if (bytes > 4 * 1024 * 1024) return abort('cli_output_limit')
      output += part
    }).on('error', () => abort('cli_error'))
    child.stderr.setEncoding('utf8').on('data', (part: string) => {
      diagnostics = (diagnostics + part).slice(-8192)
    }).on('error', () => abort('cli_error'))
    child.on('close', code => {
      clearTimeout(timeout)
      if (stopped) return
      if (code !== 0) reject(new CliError(failure(diagnostics + output.slice(-8192))))
      else resolve(output)
    })
    child.stdin.end(input)
  })
}

// As in phase 1, only use AGY's final JSON envelope and Codex's last-message file.
// No log lines or intermediate text are candidates for the reviewer verdict.
function writerReply(output: string): string {
  let result
  try { result = JSON.parse(output) } catch { throw new CliError('cli_format') }
  if (result?.error || result?.is_error || result?.status === 'ERROR') throw new CliError(failure(String(result?.error)))
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new CliError('cli_format')
  if ('status' in result && result.status !== 'SUCCESS') throw new CliError('cli_status')
  // num_turns is session metadata. One fresh process, one input, one
  // final JSON envelope. Internal turns do not represent additional drafts.
  if ('num_turns' in result && (!Number.isSafeInteger(result.num_turns) || result.num_turns < 1))
    throw new CliError('cli_format')
  const value = result.structured_output ?? result.result ?? result.response ?? result
  if (typeof value === 'string' && value.trim()) return value
  if (value && typeof value.title === 'string' && Array.isArray(value.sections)) return JSON.stringify(value)
  throw new CliError('cli_format')
}

function reviewerReply(file: string): string {
  const info = lstatSync(file, { throwIfNoEntry: false })
  if (!info?.isFile() || !info.size) throw new CliError('cli_format')
  if (info.size > 512 * 1024) throw new CliError('cli_output_limit')
  const result = readFileSync(file, 'utf8')
  if (!result.trim()) throw new CliError('cli_format')
  return result
}

export async function runCli(role: Role, prompt: string): Promise<string> {
  if (!['writer', 'reviewer'].includes(role) || !prompt.trim()) throw new CliError('cli_format')
  if (Buffer.byteLength(prompt) > (role === 'writer' ? 192 : 512) * 1024) throw new CliError('cli_input_limit')
  let cwd: string | undefined
  try {
    cwd = mkdtempSync(join(tmpdir(), 'macro-research-'))
    const schema = join(cwd, 'schema.json')
    const writing = role === 'writer'
    writeFileSync(schema, JSON.stringify(writing ? writerSchema : reviewerSchema), { mode: 0o600, flag: 'wx' })
    if (writing) {
      const reply = await execute('agy', [
        '-p', prompt, '--model', 'gemini-4-neon-high', '--effort', 'high', '--disable-slash-commands', '--no-server',
        '--sandbox', '--mode', 'plan', '--settings', JSON.stringify({ permissions: { deny } }),
        '--output-format', 'json', '--json-schema', schema,
      ], cwd, '')
      return writerReply(reply)
    }
    const file = join(cwd, 'reply.json')
    await execute('codex', [
      'exec', '--model', 'gpt-6.3-astra', '--effort', 'high', '--sandbox', 'read-only',
      '--ignore-user-config', '--no-read-memories', '--no-subagents', '--web-search', 'disabled',
      '--ephemeral', '--skip-git-repo-check', ...disabled, '--output-schema', schema, '-o', file, '-',
    ], cwd, prompt)
    return reviewerReply(file)
  } catch (error) {
    if (error instanceof CliError) throw error
    throw new CliError('cli_unavailable')
  } finally {
    if (cwd) {
      try { rmSync(cwd, { recursive: true, force: true }) } catch { throw new CliError('cli_error') }
    }
  }
}
