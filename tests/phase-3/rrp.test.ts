import { expect, it, vi, afterEach } from 'vitest'
import { fetchRrp, rrpSample } from '../../server/collection/rrp.ts'

const day = '2026-04-08'
const row = {
  operationDate: day, settlementDate: day, operationId: 'RP 040826 26',
  auctionStatus: 'Results', operationType: 'Reverse Repo', operationMethod: 'Fixed Rate', term: 'Overnight',
  totalAmtAccepted: 177000000, details: [{ securityType: 'Treasury', amtAccepted: 177000000 }], note: '',
}
const read = (operations: unknown[]) => fetchRrp('2026-04', async () => Response.json({ repo: { operations } }))
afterEach(() => vi.useRealTimers())

it('按期限、方向和操作性质筛选，换算美元，保留实际采集时间', async () => {
  vi.useFakeTimers().setSystemTime(rrpSample[0].knownAt)
  const result = await read([row, { ...row, operationType: 'Repo' }, { ...row, term: 'Term' },
    { ...row, note: 'Small Value Exercise' }])
  expect(result).toEqual(rrpSample)
  expect(result[0].observations[0].value).toBe(1.77)
  const zero = { ...row, totalAmtAccepted: 0, details: [{ securityType: 'Treasury', amtAccepted: 0 }] }
  expect((await read([zero]))[0].observations[0].value).toBe(0)
})

it('拒绝非结果记录、错期、重复日、金额冲突、负数和异常返回', async () => {
  for (const patch of [{ auctionStatus: 'Announcement' }, { operationDate: '2026-03-31' },
    { settlementDate: '2026-04-09' }, { operationId: '' }, { totalAmtAccepted: 10 },
    { totalAmtAccepted: -10 }, { totalAmtAccepted: null }, { details: [] }, { note: 'unrecognized' }]) {
    await expect(read([{ ...row, ...patch }])).rejects.toThrow('check_manually')
  }
  await expect(read([row, row])).rejects.toThrow('check_manually')
  await expect(fetchRrp('2026-04', async () => new Response('private', { status: 403 }))).rejects.toThrow('http_403')
  await expect(fetchRrp('2026-04', async () => Response.json({}))).rejects.toThrow('check_manually')
})
