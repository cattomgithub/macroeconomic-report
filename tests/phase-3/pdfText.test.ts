import { afterEach, expect, it, vi } from 'vitest'
import { pdfText } from '../../server/collection/pdfText.ts'

const run = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({ spawnSync: run }))
afterEach(() => { run.mockReset() })

it('PDF 子进程只接收已校验的视图长度，保留页数、隔离、时间和输出上限', () => {
  const packet = Buffer.from('prefix%PDF-12345suffix')
  const input = packet.subarray(6, 16)
  run.mockReturnValueOnce({ status: 0, stdout: 'weekly' })
  expect(pdfText(input, 6)).toBe('weekly')
  expect(run).toHaveBeenCalledOnce()
  const [, args, options] = run.mock.calls[0]
  expect(args).toEqual(['-I', '-B', '-c', expect.any(String), '6', '10'])
  expect(options).toMatchObject({ input, timeout: 15000, killSignal: 'SIGKILL', maxBuffer: 1048576,
    stdio: ['pipe', 'pipe', 'ignore'] })
  expect(() => pdfText(packet)).toThrow('check_manually')
  expect(() => pdfText(input, 9)).toThrow('check_manually')
  expect(run).toHaveBeenCalledOnce()
})

it('子进程发现短读或超时不得使用部分文本，依赖缺失保留原错误码', () => {
  const input = Buffer.from('%PDF-')
  run.mockReturnValueOnce({ status: 43, stdout: 'partial' })
    .mockReturnValueOnce({ status: null, error: { code: 'ETIMEDOUT' }, stdout: 'partial' })
    .mockReturnValueOnce({ status: 42, stdout: '' })
  expect(() => pdfText(input)).toThrow('check_manually')
  expect(() => pdfText(input)).toThrow('check_manually')
  expect(() => pdfText(input)).toThrow('pdf_unavailable')
  expect(run).toHaveBeenCalledTimes(3)
})
