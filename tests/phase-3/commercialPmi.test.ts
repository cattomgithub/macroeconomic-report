import { expect, it } from 'vitest'
import { commercialPmi } from '../../server/collection/commercial/pmi.ts'
import { coverage } from '../../server/collection/coverage.ts'

const checkedAt = '2026-12-28T08:42:38.310Z'
const feb = commercialPmi('2026-02', checkedAt)
const mar = commercialPmi('2026-03', checkedAt)
const get = (result: typeof feb, id: string) => result.rows.find(row => row.id === id)!.releases

it('逐月核对 20 项受限目标，联合发布的原稿按文件计数，多字段和多版本分别保留', () => {
  const targets = coverage.filter(c => [12, 36, 57, 91, 93].includes(c.line ?? 0) && c.id !== 'in.gdp.yoy')
  expect(targets).toHaveLength(20)
  expect(targets.every(c => c.status === '权限受限' && !c.connected)).toBe(true)
  const documents = new Set<string>()
  for (const result of [feb, mar]) {
    expect(result).toMatchObject({ checkedTargets: 20, documents: 18, retention: 'checks_only' })
    expect(result.rows.map(r => r.id)).toEqual(targets.map(c => c.id))
    expect(result.rows.every(r => r.status === 'checked_only')).toBe(true)
    const releases = result.rows.flatMap(r => r.releases)
    expect(releases).toHaveLength(28)
    expect(new Set(releases.map(r => r.documentId)).size).toBe(18)
    for (const evidence of releases) {
      documents.add(evidence.documentId)
      expect(evidence.checkedAt).toBe(checkedAt)
      expect(evidence).not.toHaveProperty('value')
      expect(evidence).not.toHaveProperty('body')
      if (evidence.source === 'S&P Global') {
        expect(evidence.url).toMatch(/^https:\/\/www\.pmi\.spglobal\.com\/Public\/Home\/PressRelease\/[0-9a-f]{32}$/)
        expect(evidence.wireAt).toBeNull()
        expect(evidence.embargoAt?.slice(0,10)).toBe(evidence.releaseDate)
      } else {
        expect(evidence.url).toMatch(/^https:\/\/www\.prnewswire\.com\/news\/institute-for-supply-management\/(\?page=2)?$/)
        expect(evidence.documentId).toMatch(/^\d{9}$/)
        expect(evidence.embargoAt).toBeNull()
        expect(evidence.wireAt?.slice(0,10)).toBe(evidence.releaseDate)
      }
    }
  }
  expect(documents.size).toBe(36)
})

it('原稿解禁、发稿或本次核验前的截点都看不到后来核实的证据，未核月份不沿用旧稿', () => {
  for (const result of [
    commercialPmi('2026-02', '2026-03-06T00:00:00.000Z'),
    commercialPmi('2026-03', '2026-12-28T08:42:38.309Z'),
    commercialPmi('2026-04', checkedAt),
  ]) {
    expect(result).toMatchObject({ checkedTargets: 0, documents: 0 })
    expect(result.rows).toHaveLength(20)
    expect(result.rows.every(r => r.status === 'not_checked' && !r.releases.length)).toBe(true)
    expect(JSON.stringify(result)).not.toContain('documentId')
  }
})

it('ISM 各取同一行业同一份原稿的总指数、新订单、就业和价格，按美东发稿日期区分夏令时', () => {
  for (const [sector, headline] of [['manufacturing', 'Manufacturing PMI'], ['services', 'Services PMI']]) {
    const evidence = mar.rows.filter(r => r.id.startsWith('us.ism.' + sector)).flatMap(r => r.releases)
    expect(evidence.map(e => e.field)).toEqual([headline, 'New Orders', 'Employment', 'Prices'])
    expect(new Set(evidence.map(e => e.documentId)).size).toBe(1)
    expect(evidence.every(e => e.vintage === 'monthly' && e.brand === 'ISM')).toBe(true)
  }
  expect(get(feb, 'us.ism.manufacturing')[0].wireAt).toBe('2026-03-02T15:00:00.000Z')
  expect(get(mar, 'us.ism.manufacturing')[0].wireAt).toBe('2026-04-01T14:00:00.000Z')
  expect(get(mar, 'us.ism.services')[0].wireAt).toBe('2026-04-06T14:00:00.000Z')
})

it('欧洲与印度同一份初稿含两个目标，行业终稿分别核对，欧洲原稿逐期保留署名', () => {
  for (const region of ['ea', 'fr', 'de', 'in']) {
    for (const result of [feb, mar]) {
      const m = get(result, region + '.pmi.manufacturing')
      const s = get(result, region + '.pmi.services')
      expect(m[0].documentId).toBe(s[0].documentId)
      expect(m[1].documentId).not.toBe(s[1].documentId)
      for (const list of [m, s]) {
        expect(list.map(r => r.vintage)).toEqual(['flash', 'final'])
        expect(list[0].releaseDate.slice(0,7)).toBe(result.period)
        expect(list[1].releaseDate > list[0].releaseDate).toBe(true)
        const brand = region === 'in' ? 'HSBC' : result === feb ? 'HCOB' : 'S&P Global'
        expect(list.every(r => r.brand === brand)).toBe(true)
      }
    }
  }
  expect(get(mar, 'ea.pmi.services').map(r => r.embargoAt))
    .toEqual(['2026-03-24T09:00:00.000Z', '2026-04-07T08:00:00.000Z'])
  expect(get(mar, 'in.pmi.manufacturing')[1].releaseDate).toBe('2026-04-02')
})

it('区分服务业商务活动、制造业 PMI、生产与综合指数，排除中国官方系列', () => {
  for (const result of [feb, mar]) {
    expect(result.rows.some(r => r.id.startsWith('cn.pmi.'))).toBe(false)
    for (const row of result.rows.filter(r => !r.id.startsWith('us.'))) {
      const field = row.id.endsWith('services') ? 'Services PMI Business Activity Index' : 'Manufacturing PMI'
      expect(row.releases.every(r => r.field === field)).toBe(true)
    }
  }
  expect(get(feb, 'cn.ratingdog.manufacturing')[0]).toMatchObject({
    brand: 'RatingDog', releaseDate: '2026-03-04', vintage: 'monthly',
  })
  expect(get(feb, 'cn.ratingdog.services')[0].documentId)
    .not.toBe(get(feb, 'cn.ratingdog.manufacturing')[0].documentId)
  expect(get(mar, 'world.pmi.services')[0]).toMatchObject({
    brand: 'J.P.Morgan', documentId: 'f61dc7db28654fc3af4b417848b3a939', vintage: 'monthly',
  })
})

it('拒绝季度、日度、错误统计月与非 UTC 毫秒截点', () => {
  for (const period of ['2026-Q1', '2026-03-01', '2026-3', '2026-00', '2026-13', '2026-01 ']) {
    expect(() => commercialPmi(period, checkedAt)).toThrow('invalid_pmi_month')
  }
  for (const time of ['2026-03-01', '2026-04-31T00:00:00.000Z', '2026-03-01T00:00:00+08:00']) {
    expect(() => commercialPmi('2026-03', time)).toThrow('invalid_utc_instant')
  }
})
