import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { openWriter, transaction } from '../server/db.ts'
import { claim, complete, enqueue, fail, getJob, recoverExpired } from '../server/jobs.ts'
import { backupDatabase, restoreDatabase } from '../server/recovery.ts'

const key = 'review:US-CPI:2026-03:1'
const request = { key, kind: 'review', now: 10 }
const options = { worker: 'worker-a', now: 20, leaseMs: 10 }
let directory: string
let db: DatabaseSync

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'macro-jobs-'))
  db = openWriter(join(directory, 'test.sqlite'))
})

afterEach(() => {
  db.close()
  rmSync(directory, { recursive: true, force: true })
})

it('事件重放不覆盖任务，冲突键和外部事务回滚不会留下新任务', () => {
  expect(() => transaction(db, () => {
    enqueue(db, request)
    enqueue(db, { ...request, kind: 'draft' })
  })).toThrow('job_key_conflict')
  expect(getJob(db, key)).toBeUndefined()

  const job = enqueue(db, request)
  expect(job).toMatchObject({ state: 'queued', attempts: 0, createdAt: 10 })
  expect(enqueue(db, { ...request, now: 40 })).toEqual(job)
  expect(() => enqueue(db, { ...request, maxAttempts: 9 })).toThrow('job_key_conflict')
})

it('不同连接竞争同一任务，运行期间不持有写锁，到期重领后旧进程不能提交输出', () => {
  enqueue(db, request)
  const first = claim(db, key, options)!
  const second = openWriter(join(directory, 'test.sqlite'))
  try {
    expect(claim(second, key, { ...options, worker: 'worker-b', now: 29 })).toBeNull()
    expect(getJob(second, key)).toMatchObject({ state: 'running', leaseUntil: 30 })
    expect(getJob(second, key)).not.toHaveProperty('token')
    expect(() => complete(db, first, 30)).toThrow('lease_lost')
    const next = claim(second, key, { ...options, worker: 'worker-b', now: 30 })!
    expect(next.attempt).toBe(2)
    expect(() => transaction(db, () => {
      enqueue(db, { key: 'publish', kind: 'publish', now: 31 })
      complete(db, first, 31)
    })).toThrow('lease_lost')
    expect(getJob(db, 'publish')).toBeUndefined()
    expect(() => fail(db, first, { code: 'timeout', retryable: false, now: 31 })).toThrow('lease_lost')
    expect(() => complete(db, { ...next, token: first.token }, 31)).toThrow('lease_lost')
    complete(second, next, 32)
  } finally {
    second.close()
  }
  expect(enqueue(db, request)).toMatchObject({ state: 'succeeded', attempts: 2, updatedAt: 32 })
  expect(claim(db, key, { ...options, now: 50 })).toBeNull()
  expect(db.prepare('SELECT worker, finished_at, error_code FROM job_attempts ORDER BY attempt').all())
    .toEqual([
      { worker: 'worker-a', finished_at: 30, error_code: 'lease_expired' },
      { worker: 'worker-b', finished_at: 32, error_code: null },
    ])
})

it('隔离还原保留排队和运行记录，租约到期后按原重试上限恢复', async () => {
  enqueue(db, { ...request, key: 'pending' })
  enqueue(db, { ...request, maxAttempts: 2 })
  const lease = claim(db, key, options)!
  fail(db, lease, { code: 'timeout', retryable: true, now: 23 })
  expect(getJob(db, key)).toMatchObject({ state: 'retryable', errorCode: 'timeout' })
  expect(claim(db, key, { ...options, now: 24 })?.attempt).toBe(2)
  const backup = join(directory, 'backup.sqlite')
  const target = join(directory, 'recovered.sqlite')
  await backupDatabase(join(directory, 'test.sqlite'), backup)
  await restoreDatabase(backup, target)
  const restored = openWriter(target)
  try {
    expect(getJob(restored, 'pending')?.state).toBe('queued')
    expect(getJob(restored, key)?.state).toBe('running')
    expect(recoverExpired(restored, 33)).toBe(0)
    expect(recoverExpired(restored, 34)).toBe(1)
    expect(recoverExpired(restored, 35)).toBe(0)
    expect(enqueue(restored, { ...request, maxAttempts: 2 })).toMatchObject({
      state: 'failed', attempts: 2, errorCode: 'lease_expired',
    })
    expect(claim(restored, key, { ...options, now: 36 })).toBeNull()
    expect(getJob(db, key)?.state).toBe('running')
  } finally {
    restored.close()
  }
})

it('拒绝异常时钟和自由文本错误，不可重试的失败直接终止', () => {
  enqueue(db, request)
  expect(() => claim(db, key, { ...options, leaseMs: -1 })).toThrow('invalid_lease')
  expect(claim(db, key, { ...options, now: 9 })).toBeNull()
  const lease = claim(db, key, options)!
  expect(() => complete(db, lease, 19)).toThrow('lease_lost')
  expect(() => fail(db, lease, { code: 'error details', retryable: true, now: 21 }))
    .toThrow('invalid_job_error_code')
  fail(db, lease, { code: 'auth', retryable: false, now: 21 })
  expect(getJob(db, key)).toMatchObject({ state: 'failed', errorCode: 'auth', attempts: 1 })
  expect(claim(db, key, { ...options, now: 22 })).toBeNull()
})
