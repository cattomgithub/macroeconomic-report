import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { buildApi } from '../../server/api.ts'
import { demo } from '../../server/collect.ts'
import { observationAt } from '../../server/data/store.ts'
import { openWriter } from '../../server/db.ts'
import { collectBatch } from '../../server/collection/pipeline.ts'
import { housingSample } from '../../server/collection/housing.ts'
import { policyCnSample } from '../../server/collection/policyCn.ts'
import { gdpNowSample } from '../../server/collection/gdpNow.ts'

async function scenario() {
  const dir = mkdtempSync(join(tmpdir(), 'macro-scope-'))
  const file = join(dir, 'data.sqlite')
  const db = openWriter(file, 'replay')
  await demo(db)
  const api = buildApi(file)
  onTestFinished(async () => {
    await api.close()
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const get = (key: string, scope?: string) => api.inject({
    url: '/api/observations/' + key + '&asOf=2026-12-31T00:00:00Z' +
      (scope === undefined ? '' : '&scope=' + encodeURIComponent(scope)),
  })
  return { db, get }
}

it('住宅单城查询与全表一致，空范围或不存在的城市不能默认为全国平均', async () => {
  const { get, db } = await scenario()
  for (const kind of ['new', 'used']) {
    const id = 'cn.housing.' + kind
    const path = id + '?period=2026-11'
    const table = (await get(path)).json()
    expect(table.observations).toHaveLength(70)
    expect(new Set(table.observations.map((o: { scope: string }) => o.scope)).size).toBe(70)
    const beijing = (await get(path, '北京')).json()
    expect(beijing.observation.scope).toBe('北京')
    expect(beijing.observation.value).toBe(kind === 'new' ? 99.8 : 99.6)
    expect(table.observations).toContainEqual(expect.objectContaining({ id: beijing.observation.id, scope: '北京' }))
    expect((await get(path, '全国')).statusCode).toBe(404)
    expect((await get(path, '')).statusCode).toBe(400)
    expect(observationAt(db, id, '2026-11', '2026-12-31T00:00:00.000Z')).toBeUndefined()
  }
  const repeat = structuredClone(housingSample)
  repeat[0].observations.reverse()
  expect(await collectBatch(db,'cn-housing','2026-11','again',async () => repeat))
    .toMatchObject({ status: 'ok', inserted: 0, unchanged: 1 })
})

it('同一调整公告按适用机构返回，协商工资按一次性支付口径返回', async () => {
  const { get } = await scenario()
  const path = 'cn.rrr?period=2025-05-15'
  const record = (await get(path)).json()
  expect(record.observations).toHaveLength(2)
  for (const part of policyCnSample.at(-1)!.observations) {
    expect((await get(path, part.scope)).json().observation.value).toBe(part.value)
  }
  const wages = 'ea.wages?period=2026-Q3'
  expect((await get(wages,'含一次性支付')).json().observation.value).toBe(2.57)
  expect((await get(wages,'不含一次性支付')).json().observation.value).toBe(2.51)
  expect((await get('cn.investment.infrastructure?period=2026-11')).statusCode).toBe(404)
  expect((await get('cn.investment.infrastructure_broad?period=2026-11')).json().observation.value).toBe(-6)
  expect((await get('cn.loans.rmb?period=2026-11')).statusCode).toBe(404)
  expect((await get('cn.loans.rmb.stock?period=2026-11')).json().observation.value).toBe(2835502.27)
})

it('GDPNow 估计按模型更新日排序，较早一期迟到不能覆盖最新模型，更不能覆盖官方 GDP', async () => {
  const { db } = await scenario()
  const earlier = structuredClone(gdpNowSample[0])
  earlier.vintage = 'model.2026-12-01'
  earlier.knownAt = '2026-12-29T00:00:00.000Z'
  earlier.firstSeenAt = earlier.knownAt
  earlier.observations[0].value = 99
  expect(await collectBatch(db, 'gdpnow', earlier.period, 'earlier', async () => [earlier]))
    .toMatchObject({ status: 'ok', inserted: 1 })
  expect(observationAt(db, 'us.gdpnow', earlier.period, earlier.knownAt)?.observation.value).toBe(0.8)
  expect(observationAt(db, 'us.gdp.annualized', earlier.period, earlier.knownAt)).toBeUndefined()
})
