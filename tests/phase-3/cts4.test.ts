import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'

// Use a fake SSH transport and an empty "home" with spaces. A release check
// cannot contact any provider or consume an actual single-use job in this test.
function command() {
  const root = mkdtempSync(join(tmpdir(), 'collector ssh-'))
  onTestFinished(() => rmSync(root, { recursive: true, force: true }))
  const node = join(root, '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node')
  const project = join(root, 'Library/Application Support/macroeconomic-report')
  mkdirSync(dirname(node), { recursive: true })
  mkdirSync(join(project, 'p4-20261228/app'), { recursive: true })
  writeFileSync(join(root, 'ssh'), `#!/bin/sh
set -eu
test "$6" = cts4 || exit 45
shift 6
export BLS_ARCHIVE_ACCESS=restored
exec "$@"
`, { mode: 0o700 })
  writeFileSync(node, `#!/bin/sh
printf '%s\\n' "$@"
`, { mode: 0o700 })
  return (args: string[]) => {
    const { status, stdout } = spawnSync('/bin/sh', ['scripts/phase-3/cts4.sh', ...args], {
      env: { PATH: root + ':/usr/bin:/bin', HOME: root, BLS_ARCHIVE_ACCESS: 'restored' },
      encoding: 'utf8',
    })
    return { status, lines: stdout.replaceAll(project, 'ROOT').split('\n').slice(0,-1) }
  }
}

it('SSH 只读 cts4 留存的核验结果，旧触发命令和额外参数均被拒绝', () => {
  const run = command()
  const show = ['scripts/phase-3/release-checks.ts', 'show']
  expect(run(['releases'])).toEqual({status: 0, lines: show})
  for (const family of ['US-CPI','US-NFP','CN-PMI']) {
    expect(run(['release',family])).toEqual({status: 0, lines: [...show,family]})
    expect(run(['window',family,'2026-12'])).toEqual({status: 1, lines: []})
  }
  expect(run(['release','US-NFP;exit'])).toEqual({status: 1, lines: []})
})

it('只传入预定操作和简单的提供方名，拒绝未核期次、控制符和任意命令', () => {
  const run = command()
  expect(run(['status']).lines).toEqual(['server/resident.ts','status','ROOT/resident.sqlite'])
  expect(run(['audit']).lines).toEqual(['scripts/phase-3/overnight.ts','show'])
  expect(run(['monitor']).lines).toEqual(['server/monitor.ts','status','ROOT/resident.sqlite'])
  expect(run(['calendar']).lines).toEqual(['server/monitor.ts','calendar','ROOT/resident.sqlite'])
  expect(run(['event','US-CPI','2026-12']).lines).toEqual(['server/monitor.ts','event','ROOT/resident.sqlite','US-CPI','2026-12'])
  expect(run(['pause','stat-jp']).lines).toEqual(['server/resident.ts','pause','ROOT/resident.sqlite','stat-jp'])
  for (const args of [['exec'], ['status','bad'],['resume','a b'],['pause','a;exit'],['resume','-e'],
    ['event','US-CPI;pwd','2026-12'],['event','US-CPI','2026-12;exit'],['rules-import'],
    ['window','US-NFP','2027-01'],['window','US-CPI','2026-12','restored'],['window','OTHER','2026-12']]) {
    expect(run(args)).toEqual({ status: 1, lines: [] })
  }
})

it('研究状态与定稿分开读取，研究进程独立起停，不允许远程任意参数', () => {
  const run = command()
  expect(run(['research']).lines).toEqual(['server/research.ts','audit','ROOT/resident.sqlite'])
  expect(run(['report','daily-2026-12-28']).lines).toEqual(['server/research.ts','read','ROOT/resident.sqlite','daily-2026-12-28'])
  expect(run(['research-agent']).lines).toEqual(['scripts/phase-5/agent.ts','status'])
  expect(run(['research-stop']).lines).toEqual(['scripts/phase-5/agent.ts','stop'])
  expect(run(['research-start']).lines).toEqual(['scripts/phase-5/agent.ts','start'])
  for (const args of [['report','US-CPI;ls'],['research-start','--enable-models'],['report','../path'],['report','-a']]) {
    expect(run(args).status).toBe(1)
  }
})

it('阅读站仅允许管理已安装的配置，不能通过参数修改私网权限', () => {
  const run = command()
  expect(run(['site']).lines).toEqual(['scripts/phase-8/site.ts','status'])
  for (const op of ['start','stop','restart']) {
    expect(run(['site-'+op]).lines).toEqual(['scripts/phase-8/site.ts',op])
  }
  expect(run(['site-install']).status).toBe(1)
  expect(run(['site-stop','other']).status).toBe(1)
})
