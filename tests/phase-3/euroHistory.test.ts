import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { hicpConflict, hicpEvidence, reviewedHicp } from '../../server/collection/euroHistory.ts'
import { eurostatBreak, fetchEurostat, fetchEurostatRange } from '../../server/collection/eurostat.ts'

const seen = '2026-12-28T09:30:00.000Z'
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }).setSystemTime(seen) })
afterEach(() => { vi.useRealTimers() })

const dimension = (codes: string[]) => ({ category: { index: Object.fromEntries(codes.map((c,i) => [c,i])) } })
const periods = ['2026-Q2','2026-Q1','2026-Q3']
const gdp = {
  version: '2.0', class: 'dataset', source: 'ESTAT', updated: '2026-12-23T11:00:00+0100',
  extension: { agencyId: 'ESTAT', id: 'NAMQ_10_GDP' },
  id: ['freq','time','unit','geo','s_adj','na_item'], size: [1,3,1,3,1,1],
  dimension: { freq: dimension(['Q']), unit: dimension(['CLV_PCH_PRE']), geo: dimension(['DE','FR','EA21']),
    s_adj: dimension(['SCA']), na_item: dimension(['B1GQ']), time: dimension(periods) },
  value: [0.7, 0, 0.6, 0.4, -0.2, 0, 0.9, 1.2, 1.0],
  status: { 0: 'bp', 1: 'e', 5: 'p', 8: 'd' },
}
const read = (patch = {}) => fetchEurostatRange('gdp','2026-Q1','2026-Q4',async () => Response.json({ ...gdp,...patch }))

it('一次请求多个季度，按响应维度顺序和索引映射地区及期次，保留零值、独立标志及取数截点', async () => {
  const request = vi.fn<typeof fetch>(async () => Response.json(gdp))
  const rows = await fetchEurostatRange('gdp','2026-Q1','2026-Q4',request)
  expect(request).toHaveBeenCalledOnce()
  expect(rows.map(r => r.period)).toEqual(['2026-Q1','2026-Q2','2026-Q3'])
  expect(rows.map(r => r.observations.map(c => c.value))).toEqual([[0,0.4,-0.2],[0.6,0.7,0],[1,0.9,1.2]])
  expect(rows[0].locator).toContain('EA21=p、DE、FR')
  expect(rows[1].locator).toContain('EA21、DE=bp、FR=e')
  for (const r of rows) {
    expect(r).toMatchObject({vintage:'current', knownAt:seen, firstSeenAt:seen,
      releasedAt:null, plannedAt:null, timeBasis:'retrieval', url:request.mock.calls[0][0]})
    expect(r.url).toContain('sinceTimePeriod=2026-Q1&untilTimePeriod=2026-Q4')
    expect(r.observations.every(c => c.period === r.period)).toBe(true)
  }
  expect(eurostatBreak('de.gdp.qoq',rows[1].locator)).toBe('break')
  expect(eurostatBreak('fr.gdp.qoq',rows[1].locator)).toBeNull()
  expect(eurostatBreak('ea.gdp.qoq',rows[2].locator)).toBe('definition')
  expect(eurostatBreak('us.gdp.annualized',rows[2].locator)).toBeNull()
  expect(eurostatBreak('ea.unemployment',rows[2].locator)).toBeNull()
})

it('时间维置末也能解码两位数偏移，空轴标签不造观测，缺月不以邻近值替代', async () => {
  const months = Array.from({length:12},(_,i) => '2026-' + String(i+1).padStart(2,'0'))
  const cube = {
    ...gdp, extension: { agencyId: 'ESTAT', id: 'PRC_HICP_MINR' },
    id: ['freq','unit','coicop18','geo','time'], size: [1,1,3,1,12],
    dimension: {freq:dimension(['M']), unit:dimension(['RCH_A']), geo:dimension(['EA21']),
      coicop18:dimension(['NRG','SERV','TOT_X_NRG_FOOD']), time:dimension(months)},
    value: { 0:0, 10:1, 12:2, 22:3, 24:4, 34:5, 35:null }, status:{ 10:'e', 34:'ep', 35:'m' },
  }
  const result = await fetchEurostatRange('eu-prices','2026-01','2026-12',async () => Response.json(cube))
  expect(result.map(r => r.period)).toEqual(['2026-01','2026-11'])
  expect(result.map(r => r.observations.map(c => c.value))).toEqual([[4,0,2],[5,1,3]])
  expect(result[1].locator).toContain('TOT_X_NRG_FOOD=ep、NRG=e、SERV')
})

it('相同单期请求保持既有 URL 和可知时点，范围缺列时保留部分可用项', async () => {
  const cube = { ...gdp, dimension: { ...gdp.dimension,time:dimension(['2026-Q1']) },
    size:[1,1,1,3,1,1], value:{2:0.7},status:'p' }
  const request = async () => Response.json(cube)
  expect(await fetchEurostatRange('gdp','2026-Q1','2026-Q1',request)).toEqual(await fetchEurostat('2026-Q1', request))
  const [row] = await read(cube)
  expect(row.observations).toMatchObject([{indicatorId:'ea.gdp.qoq', period:'2026-Q1', value:0.7}])
  expect(row.locator).toContain('EA21=p')
  expect(await read({value:{}})).toEqual([])
})

it('不能将预测、保密值、越界索引、频率混合、历史口径或未来更新时间作为实绩',async () => {
  for (const codes of [['2025-Q4','2026-Q1','2026-Q2'], ['2026-Q1','2026-09','2026-Q3'],
    ['2026-Q1','2026-Q2','2027-Q1']]) {
    await expect(read({dimension:{...gdp.dimension,time:dimension(codes)}})).rejects.toThrow('check_manually')
  }
  for (const patch of [
    {status:'f'}, {status:{0:'C'}}, {status:{0:'m'}}, {status:{9:'p'}}, {value:{9:1}}, {value:{'01':1}},
    {updated:'2026-12-29T11:00:00+0100'}, {size:[1,2,1,3,1,1]},
    {dimension:{...gdp.dimension,geo:dimension(['DE','FR','EA20'])}},
    {dimension:{...gdp.dimension,time:{category:{index:{'2026-Q1':0,'2026-Q2':0,'2026-Q3':2}}}}},
  ]) await expect(read(patch)).rejects.toThrow('check_manually')
})

it('季度与月度范围不得错频、倒序、超出 12 期或跨过既有起点，限流后无隐式补读',async () => {
  const request = vi.fn<typeof fetch>(async () => new Response('private',{status:429}))
  for (const [from,to] of [['2026-Q1','2026-12'],['2026-01','2026-Q1'],['2026-Q2','2026-Q1'],
    ['2025-Q4','2026-Q1'],['2026-Q1','2029-Q1']]) {
    await expect(fetchEurostatRange('gdp',from,to,request)).rejects.toThrow('check_manually')
  }
  await expect(fetchEurostatRange('hicp','2026-01','2027-01',request)).rejects.toThrow('check_manually')
  await expect(fetchEurostatRange('gdp','2026-Q2','2027-Q1',request)).rejects.toThrow('not_due')
  expect(request).not.toHaveBeenCalled()
  await expect(fetchEurostatRange('hicp','2026-01','2026-12',request)).rejects.toEqual(new Error('http_429'))
  expect(request).toHaveBeenCalledOnce()
})

it('逐月校验出口、进口与差额，即使只有末月不符也拒绝错位矩阵',async () => {
  const cube = {
    ...gdp, extension: { agencyId:'ESTAT',id:'EI_ETEA_M' }, id:['freq','stk_flow','partner','indic','unit','geo','time'],
    size:[1,3,1,1,1,1,2], dimension:{freq:dimension(['M']),stk_flow:dimension(['BAL_RT','IMP','EXP']),
      partner:dimension(['EXT_EA21']),indic:dimension(['ET-T']),unit:dimension(['MIO-EUR-SA']),
      geo:dimension(['EA21']),time:dimension(['2026-01','2026-02'])},status:{},
  }
  const fetchTrade = (balance: number) => fetchEurostatRange('eu-trade','2026-01','2026-02',
    async () => Response.json({...cube,value:[-10,balance,120,100,110,115]}))
  expect((await fetchTrade(15)).map(r => r.observations.map(o=>o.value))).toEqual([[110,120,-10],[115,100,15]])
  await expect(fetchTrade(-15)).rejects.toThrow('check_manually')
})

const reviewedAt = '2026-12-28T09:24:03.000Z'
const early = '2026-12-28T09:24:02.999Z'

it('定日快报及首次正式稿按 22 份原稿分别保留，不能用发布时间替代项目核验时间',()=>{
  const urls=new Set<string>()
  let observations=0
  for (let i=1;i<=11;i++){
    const period='2026-'+String(i).padStart(2,'0')
    for (const feed of ['hicp','eu-prices'] as const){
      expect(reviewedHicp(feed,period,early)).toEqual([])
      const rows=reviewedHicp(feed,period,reviewedAt)
      expect(rows.map(r=>r.vintage)).toEqual(['flash','final'])
      for (const row of rows) {
        expect(row).toMatchObject({period,timeBasis:'retrieval',firstSeenAt:reviewedAt,knownAt:reviewedAt,
          releasedAt:null,plannedAt:null,sourceId:'eurostat'})
        expect(row.url).toMatch(/^https:\/\/ec\.europa\.eu\/eurostat\/en\/web\/products-euro-indicators\/w\/2-\d{8}-ap$/)
        expect(row.observations.every(o=>o.period===period && Number.isFinite(o.value))).toBe(true)
        expect(row.observations).toHaveLength(feed==='hicp'?1:3)
        urls.add(row.url)
        observations+=row.observations.length
      }
    }
  }
  expect(urls.size).toBe(22)
  expect(observations).toBe(88)
  expect(reviewedHicp('hicp','2026-03',seen).map(r=>r.observations[0].value)).toEqual([2.5,2.6])
  expect(reviewedHicp('hicp','2026-04',seen).map(r=>r.observations[0].value)).toEqual([3,3])
  for (const p of ['2025-12','2026-12']) expect(hicpEvidence(p,seen)).toBeNull()
  expect(()=>hicpEvidence('2026-Q1',seen)).toThrow('invalid_month')
  expect(()=>hicpEvidence('2026-01','2026-12-28')).toThrow('invalid_utc_instant')
})

it('首次公布专表的差异只作旁证，快报与月报之间的正常变化不会标为现值冲突',()=>{
  const reviews=Array.from({ length:11 },(_,i)=>hicpEvidence('2026-'+String(i+1).padStart(2,'0'),seen)!)
  const first=reviews.flatMap(r=>r.firstTable.conflicts)
  expect(first).toHaveLength(13)
  expect(first.filter(f=>f.vintage==='flash')).toHaveLength(7)
  for(const c of first){
    expect(c.apiValue).not.toBe(c.bulletinValue)
    expect(c.url).toContain('prc_hicp_fpd?')
    expect(c.receivedAt < reviewedAt).toBe(true)
  }
  expect(hicpEvidence('2026-03',early)).toBeNull()
  expect(hicpEvidence('2026-03',seen)!.firstTable.conflicts).toMatchObject([{
    vintage:'flash',id:'ea.core_hicp.yoy',apiValue:2.2,bulletinValue:2.3,
  }])
  expect(hicpConflict('ea.hicp.yoy','2026-03',seen)).toBe(false)
  expect(hicpConflict('ea.core_hicp.yoy','2026-03',seen)).toBe(false)
})

it('现行表隔离四项冲突，重读相同数值不解除冲突，已明确的修订仍可用',()=>{
  const diffs=Array.from({ length:11 },(_,i)=>hicpEvidence('2026-'+String(i+1).padStart(2,'0'),seen)!)
    .flatMap(r=>r.currentTable.differences.map(d=>({...d,period:r.period})))
  expect(diffs).toHaveLength(6)
  expect(diffs.filter(d=>d.status==='unresolved_conflict')).toHaveLength(4)
  for(const d of diffs){
    const actual={value:d.current,knownAt:d.receivedAt,vintage:'current'}
    const check=(patch:object)=>hicpConflict(d.id,d.period,seen,{...actual,...patch})
    expect(hicpConflict(d.id,d.period,early)).toBe(false)
    expect(check({})).toBe(d.status==='unresolved_conflict')
    expect(check({value:d.final})).toBe(false)
    expect(check({knownAt:seen})).toBe(d.status==='unresolved_conflict')
    expect(check({knownAt:seen,vintage:'current.v2',value:d.final})).toBe(false)
    expect(check({vintage:'flash'})).toBe(false)
    expect(d.laterDocument.url).toContain('euro-indicators/w/')
  }
  expect(hicpConflict('ea.hicp.services','2026-02',seen)).toBe(false)
  expect(hicpConflict('ea.hicp.energy','2026-09',seen)).toBe(false)
  expect(hicpConflict('ea.hicp.energy','2026-06',seen)).toBe(true)
  expect(hicpConflict('ea.hicp.yoy','2026-07',seen)).toBe(true)
})
