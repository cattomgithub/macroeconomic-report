import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchEurostat } from '../../server/collection/eurostat.ts'
import { shiftedFedMonths } from '../../server/collection/fed.ts'
import { fetchRrp } from '../../server/collection/rrp.ts'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime('2026-12-28T01:00:00.000Z')
})
afterEach(() => { vi.useRealTimers() })

it.each([
  { name: 'Eurostat', read: fetchEurostat, limit: 262_144 },
  { name: 'RRP', read: fetchRrp, limit: 524_288 },
])('$name 响应体中途断开可重试，格式、大小和限流错误保留原分类', async ({ read, limit }) => {
  const headers = { 'content-type': 'application/json' }
  const broken = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new TextEncoder().encode('{"private":')) },
    pull(controller) { controller.error(new Error('private')) },
  })
  await expect(read('2026-04', async () => new Response(broken, { headers })))
    .rejects.toEqual(new Error('read_failed'))
  await expect(read('2026-04', async () => new Response('{"private":', { headers })))
    .rejects.toEqual(new Error('check_manually'))
  const huge = new Response('{}', { headers: { ...headers, 'content-length': String(limit + 1) } })
  await expect(read('2026-04', async () => huge)).rejects.toThrow('check_manually')
  expect(huge.bodyUsed).toBe(false)
  await expect(read('2026-04', async () => new Response('private', { status: 429 })))
    .rejects.toEqual(new Error('http_429'))
})

it('RRP 完整收到操作结果后才记录首次接收及可知时刻', async () => {
  const received = '2026-12-28T01:00:04.000Z'
  const response = Response.json({ repo: { operations: [{
    operationDate: '2026-04-08', settlementDate: '2026-04-08', operationId: 'RP 040826 26',
    auctionStatus: 'Results', operationType: 'Reverse Repo', operationMethod: 'Fixed Rate', term: 'Overnight',
    totalAmtAccepted: 0, details: [{ securityType: 'Treasury', amtAccepted: 0 }], note: '',
  }] } })
  const text = response.text.bind(response)
  vi.spyOn(response, 'text').mockImplementation(async () => {
    const body = await text()
    vi.setSystemTime(received)
    return body
  })
  const rows = await fetchRrp('2026-04', async () => response)
  expect(rows).toMatchObject([{ firstSeenAt: received, knownAt: received, observations: [{ value: 0 }] }])
})

it('H.4.1 仅对已核实的改期安排北京次日检查，跨年仍取周三所属统计月', () => {
  const plan = (day: string) => shiftedFedMonths(new Date(day + 'T05:55:00+08:00'))
  expect(plan('2024-07-06')).toEqual(['2024-07'])
  expect(plan('2025-12-30')).toEqual(['2025-12'])
  expect(plan('2026-01-03')).toEqual(['2025-12'])
  expect(plan('2026-11-28')).toEqual(['2026-11'])
  expect(plan('2026-12-28')).toEqual([])
  expect(plan('2026-12-29')).toEqual(['2026-12'])
  expect(plan('2026-12-30')).toEqual([])
  expect(plan('2027-01-01')).toEqual([])
  expect(plan('2027-01-02')).toEqual([])
})

it('H.4.1 例外不早于已知最早时刻，次日零点退出计划', () => {
  const plan = (utc: string) => shiftedFedMonths(new Date(utc))
  expect(plan('2026-12-28T21:29:59.999Z')).toEqual([])
  expect(plan('2026-12-28T21:30:00.000Z')).toEqual(['2026-12'])
  expect(plan('2026-12-29T15:59:59.999Z')).toEqual(['2026-12'])
  expect(plan('2026-12-29T16:00:00.000Z')).toEqual([])
})
