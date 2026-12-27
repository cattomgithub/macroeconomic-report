import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, copyFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('启动器等待期间文件尾部变动不重解释，保持 SSH 成功和失败退出码', () => {
  const dir = mkdtempSync(join(tmpdir(), 'macro-launch-'))
  try {
    const script = join(dir, 'mac-session.sh')
    for (const file of ['official.mjs', 'benchmark.mjs', 'futunn.mjs']) {
      writeFileSync(join(dir, file), '// offline stub\n')
    }
    for (const [mode, status] of [['nfp-march', 0], ['hicp-march', 0], ['afre-q1', 17], ['futunn-auth', 23]]) {
      copyFileSync(new URL('./mac-session.sh', import.meta.url), script)
      // Replace ssh with a stub that extends the test copy after the shell has started waiting.
      writeFileSync(join(dir, 'ssh'), '#!/bin/sh\ncat >/dev/null\nprintf "\\nexit 127\\n" >> "$TEST_FILE"\nexit ' +
        status + '\n', { mode: 0o700 })
      const args = mode === 'futunn-auth' ? [] : ['--quota-confirmed', '--show-reviewed']
      const run = spawnSync('/bin/sh', [script, 'offline', mode, ...args],
        { env: { PATH: dir + ':/usr/bin:/bin', TEST_FILE: script } })
      assert.equal(run.status, status)
      assert.match(readFileSync(script, 'utf8'), /exit 127\n$/)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('一次性核验命令不接受其他日期、额外参数或 SSH 选项', () => {
  const file = new URL('./mac-windows.sh', import.meta.url).pathname
  for (const args of [['test', 'schedule-20261229'], ['test', 'status', 'x'], ['-v', 'selftest'], ['test', 'run']]) {
    assert.equal(spawnSync('/bin/sh', [file, ...args], { env: { PATH: '/nonexistent' } }).status, 2)
  }
})

test('富途交叉核对只接受固定主题和日期格式，不能触发模型路径或追加命令', () => {
  const file = new URL('./mac-session.sh', import.meta.url).pathname
  for (const args of [['fomc'], ['run', '2026-12-31'], ['nfp', '--quota-confirmed'], ['pmi', '2026-12-31; echo x']]) {
    assert.equal(spawnSync('/bin/sh', [file, 'test', 'futunn-cross', ...args],
      { env: { PATH: '/nonexistent' } }).status, 2)
  }
})
