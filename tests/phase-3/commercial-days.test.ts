import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { expect, it, onTestFinished } from 'vitest'
import { openWriter } from '../../server/db.ts'
import { buildApi } from '../../server/api.ts'
import { observationAt } from '../../server/data/store.ts'
import { initializeCatalog } from '../../server/collection/catalog.ts'
import { archiveBatch } from '../../server/collection/commercial/archive.ts'
import { readFuyao } from '../../server/collection/commercial/fuyao.ts'
import { channelStatus, marketChecks, marketDay } from '../../server/collection/commercial/review.ts'
import { readWind } from '../../server/collection/commercial/wind.ts'
import type { Check, Receipt } from '../../server/collection/commercial/types.ts'

const days = ['2025-04-21','2025-04-22','2025-04-23','2025-04-24','2025-04-25']
const original = '2025-04-28T05:00:00.000Z'
const checked = '2025-04-28T06:00:00.000Z'
const revised = '2025-04-28T07:00:00.000Z'
function fixture() {
  const dir = mkdtempSync(join(tmpdir(),'check-days-'))
  const path = join(dir,'sample.sqlite')
  const db = openWriter(path)
  initializeCatalog(db)
  onTestFinished(() => { db.close(); rmSync(dir,{recursive:true,force:true}) })
  return {db, path}
}

async function closes(db: DatabaseSync, at = original, first = 12345.67) {
  const times = days.slice(0,4).map(d => Date.parse(d+'T00:00:00+08:00'))
  const input = {calls:2, outcome:'ok', days:times, groups:['000001.SH','000300.SH'].map((thscode,i) => ({
    thscode, item:times.map((date_ms,j) => ({date_ms,close_price:i ? 76543.21 : j ? 12345.67 : first})),
  }))}
  const batch = await readFuyao(['cts4','query',days[0],days[3]],async () => JSON.stringify(input))
  batch.receipt.receivedAt = at
  for (const row of batch.rows) row.knownAt = row.firstSeenAt = at
  archiveBatch(db,batch)
}

async function compare(db: DatabaseSync, empty = false) {
  const dates = empty ? [] : [days[4],days[3],days[1],days[0]].map(d => d.replaceAll('-',''))
  const reply = {metrics:[{meta:{code:'M0020188',name:'上证综合指数',source:'上海证券交易所',freq:'日',unit:'点'},
    date:dates, value:empty ? [] : [67890.12,12345.67,12345.691,12345.671]}]}
  const receipt = await readWind(['edb',days[0],days[4],'cn'],
    async () => ({code:0,stdout:JSON.stringify(reply)}),
    (metric,day) => observationAt(db,metric,day,checked)?.observation)
  return {...receipt,receivedAt:checked}
}

function sparse(): Receipt {
  return {provider:'wind',action:'edb:2025-04-21:2025-04-25',receivedAt:checked,outcome:'partial',calls:1,checks:[{
    metric:'vol.vix',symbol:'G0003892',kind:'series',count:3,first:days[0],last:days[4],
    note:'unit_and_time_unverified',delay:'unknown',points:[0,2,4].map(i => ({day:days[i]})),
  }]}
}

it('稀疏日序列可按确切日期查看，区间内未返回的日期和早于接收时刻的查询都不标记为已核', () => {
  const {db} = fixture()
  const receipt = sparse()
  archiveBatch(db,{receipt})
  const row = (day:string,at=checked) => marketDay(db,day,at).rows.find(r=>r.id==='vol.vix')!
  expect(row(days[2],original).checks).toHaveLength(0)
  expect(days.map(day => row(day).status)).toEqual(['checked_only','restricted','checked_only','restricted','checked_only'])
  expect(channelStatus(db,checked).checks[0]).toMatchObject({points:receipt.checks![0].points})
  expect(channelStatus(db,original).checks).toHaveLength(0)
  const changed = sparse()
  changed.checks![0].points![1].day = days[1]
  expect(() => archiveBatch(db,{receipt:changed})).toThrow('conflicting_replay')
  expect(() => db.exec('DELETE FROM commercial_check_days')).toThrow('immutable_commercial_day')
  expect(() => db.exec("UPDATE commercial_check_days SET comparison='equal'")).toThrow('immutable_commercial_day')
})

it('双源严格比较和两位小数诊断分开，逐日标明缺口，读取接口无任何报价',async () => {
  const {db,path} = fixture()
  await closes(db)
  const receipt = await compare(db)
  archiveBatch(db,{receipt})
  expect(receipt.checks![0]).toMatchObject({count:4,first:days[0],last:days[4]})
  const points = receipt.checks![0].points!
  expect(points.map(p=>p.comparison)).toEqual(['different','different','missing_vendor','equal','missing_local'])
  expect(points.map(p=>p.sameAtTwoDecimals)).toEqual([true,false,undefined,undefined,undefined])
  const app = buildApi(path)
  try {
    const channels = await app.inject({url:'/api/channels?asOf='+checked})
    const verdicts = ['precision_match','mismatch','missing_vendor','exact_match','missing_local']
    const get = (metric:string) => channels.json().checks.find((c:Check) => c.metric === metric)
    expect(get('equity.sse').points).toEqual(points.map((p,i)=>({...p,verdict:verdicts[i]})))
    expect(get('equity.csi300').points.map((p:{verdict:string})=>p.verdict)).toEqual(Array(4).fill('missing_vendor'))
    expect(channels.body).not.toMatch(/12345|76543|67890|close_price/)
    for (const [i,point] of points.entries()) {
      const response = await app.inject({url:'/api/market?period='+point.day+'&asOf='+checked})
      const sse = response.json().rows.find((r:{id:string})=>r.id==='equity.sse')
      const check = sse.checks.find((c:{provider:string})=>c.provider==='wind')
      expect(check.comparison).toBe(point.comparison)
      expect(check.verdict).toBe(verdicts[i])
      expect(check.sameAtTwoDecimals).toBe(point.sameAtTwoDecimals)
      expect(sse.status).toBe(point.comparison==='missing_local' ? 'checked_only' : 'local_only')
      expect(response.body).not.toMatch(/12345|76543|67890|sample_differs_from_local_closes/)
    }
  } finally { await app.close() }
  const changed = structuredClone(receipt)
  changed.checks![0].points![0].sameAtTwoDecimals = false
  expect(() => archiveBatch(db,{receipt:changed})).toThrow('conflicting_replay')
})

it('全缺的 Wind 指数不计样本，只保存有本机依据的缺口，首次及末次日期均为空',async () => {
  const {db} = fixture()
  await closes(db)
  const receipt = await compare(db,true)
  archiveBatch(db,{receipt})
  expect(channelStatus(db,checked).checks[0]).toMatchObject({
    samples:0,firstDay:null,lastDay:null,note:'wind_closes_incomplete',
    points:days.slice(0,4).map(day=>({day,comparison:'missing_vendor'})),
  })
  const row = (day:string)=>marketDay(db,day,checked).rows.find(r=>r.id==='equity.sse')!
  expect(row(days[0]).status).toBe('local_only')
  expect(row(days[4]).checks).toHaveLength(0)
  const bad = structuredClone(receipt)
  bad.checks![0].first = days[0]
  expect(() => archiveBatch(db,{receipt:bad})).toThrow()
})

it('收盘更正后旧对照仅适用于原版本，历史回执仍允许原样重放',async () => {
  const {db} = fixture()
  await closes(db)
  const receipt = await compare(db)
  archiveBatch(db,{receipt})
  await closes(db,revised,12345.68)
  const checks = (at:string) => marketDay(db,days[0],at).rows.find(r=>r.id==='equity.sse')!.checks
  expect(checks(checked)).toContainEqual(expect.objectContaining({comparison:'different',sameAtTwoDecimals:true}))
  expect(checks(revised)).toContainEqual(expect.objectContaining({comparison:'prior_version',verdict:'prior_version'}))
  expect(JSON.stringify(checks(revised))).not.toContain('sameAtTwoDecimals')
  expect(archiveBatch(db,{receipt}).repeated).toBe(true)
  expect(() => archiveBatch(db,{receipt:{...receipt,receivedAt:revised}})).toThrow('invalid_commercial_record')
})

it('拒绝不匹配的本机观测、少报本地交易日、错期、错组、乱序、未脱敏字段和错误的比较诊断',async () => {
  const {db} = fixture()
  await closes(db)
  const receipt = await compare(db)
  const change: Array<(c:Check)=>void> = [
    c=>{ c.points![0].referenceId = observationAt(db,'equity.csi300',days[0],checked)!.observation.id },
    c=>{ c.points![1].referenceId = c.points![0].referenceId },
    c=>{ c.points![2].referenceId = undefined },
    c=>{ c.points!.splice(2,1) },
    c=>{ c.points![0].day = '2025-04-20' },
    c=>{ c.points![1].day = c.points![0].day },
    c=>{ c.points!.reverse() },
    c=>{ c.count++ },
    c=>{ c.last = days[3] },
    c=>{ c.points![3].sameAtTwoDecimals = true },
    c=>{ c.points![4].referenceId = c.points![0].referenceId },
    c=>{ Object.assign(c.points![0],{value:12345.671}) },
    c=>{ Object.assign(c.points![1],{sameAtTwoDecimals:1}) },
    c=>{ Object.assign(c,{raw:'sensitive'}) },
  ]
  for (const patch of change) {
    const invalid = structuredClone(receipt)
    patch(invalid.checks![0])
    expect(() => archiveBatch(db,{receipt:invalid})).toThrow('invalid_commercial_record')
  }
  for (const invalid of [{...receipt,action:receipt.action.replace(':cn',':market')},
    {...receipt,receivedAt:'2025-04-27T06:00:00.000Z'}, {...receipt,outcome:'ok' as const}]) {
    expect(() => archiveBatch(db,{receipt:invalid})).toThrow('invalid_commercial_record')
  }
  const other = sparse()
  other.checks![0].points![0].comparison = 'missing_local'
  expect(() => archiveBatch(db,{receipt:other})).toThrow('invalid_commercial_record')
  expect(db.prepare("SELECT count(*) AS n FROM commercial_receipts WHERE provider='wind'").get()?.n).toBe(0)
})

it('兼容旧版指纹和范围回执，不补造内部日期',()=>{
  const {db} = fixture()
  const receipt = sparse()
  delete receipt.checks![0].points
  const old = createHash('sha256').update(JSON.stringify([receipt,null,null])).digest('hex')
  const {id} = archiveBatch(db,{receipt})
  expect(db.prepare('SELECT fingerprint FROM commercial_receipts WHERE id=?').get(id)?.fingerprint).toBe(old)
  expect(archiveBatch(db,{receipt}).repeated).toBe(true)
  expect(marketDay(db,days[0],checked).rows.find(r=>r.id==='vol.vix')!.status).toBe('checked_only')
  expect(marketDay(db,days[2],checked).rows.find(r=>r.id==='vol.vix')!.status).toBe('restricted')
  expect(channelStatus(db,checked).checks[0]).not.toHaveProperty('points')
})

it('两位小数一致的上证与沪深样本可按新规则通过，旧回执按原状态和原严格差异留存',async () => {
  const {db} = fixture()
  await closes(db)
  const date = days.slice(0,4).map(d=>d.replaceAll('-',''))
  const metrics = [['M0020188','上证综合指数',12345.671],['M0020209','沪深300指数',76543.211]]
    .map(([code,name,close])=>({meta:{code,name,source:'上海证券交易所',freq:'日',unit:'点'},
      date,value:date.map(()=>close)}))
  const receipt = await readWind(['edb',days[0],days[3],'cn'],
    async () => ({code:0,stdout:JSON.stringify({metrics})}),
    (id,day) => observationAt(db,id,day,checked)?.observation)
  receipt.receivedAt = checked
  expect(receipt.outcome).toBe('ok')
  expect(receipt.checks!.every(c=>c.note==='sample_matches_at_two_decimals')).toBe(true)
  const legacy = structuredClone(receipt)
  legacy.receivedAt = '2025-04-28T05:30:00.000Z'
  legacy.outcome = 'partial'
  for (const check of legacy.checks!) check.note = 'sample_differs_from_local_closes'
  archiveBatch(db,{receipt:legacy})
  archiveBatch(db,{receipt})
  const audit = channelStatus(db,checked)
  expect(audit.receipts.slice(0,2).map(r=>r.outcome)).toEqual(['ok','partial'])
  expect(audit.checks[0]).toMatchObject({points:date.map(()=>({comparison:'different',
    sameAtTwoDecimals:true,verdict:'precision_match'}))})
  expect(audit.checks[2]).toMatchObject({note:'sample_differs_from_local_closes'})
  expect(archiveBatch(db,{receipt:legacy}).repeated).toBe(true)
})

it('无引用的核验可独立重放，旧版整组一致不构成修订后的逐日一致', async () => {
  const {db}=fixture()
  await closes(db)
  const metric = {meta:{code:'M0020188',name:'上证综合指数',source:'上海证券交易所',freq:'日',unit:'点'},
    date:['20250421'],value:[12345.67]}
  const plain = await readWind(['edb',days[0],days[0],'equity'],async()=>({stdout:JSON.stringify({metrics:[metric]}),code:0}))
  plain.receivedAt = checked
  archiveBatch(db,{receipt:plain})
  const fake = {...plain,outcome:'ok' as const}
  expect(()=>archiveBatch(db,{receipt:fake})).toThrow('invalid_commercial_record')
  const legacy = structuredClone(plain)
  legacy.receivedAt='2025-04-28T06:30:00.000Z'
  delete legacy.checks![0].points
  legacy.checks![0].note='sample_equals_local_closes'
  archiveBatch(db,{receipt:legacy})
  await closes(db,revised,23456.78)
  const audit = marketDay(db,days[0],revised).rows.find(r=>r.id==='equity.sse')!
  expect(audit.checks).toContainEqual(expect.objectContaining({note:'legacy_comparison_unverified',verdict:'not_compared'}))
  expect(JSON.stringify(audit)).not.toContain('sample_equals_local_closes')
  expect(channelStatus(db,revised).checks).toContainEqual(expect.objectContaining({note:'sample_equals_local_closes'}))
})

it('在途修订用同一接收截点比较和归档，随后整组漏返不再沿用旧成功结果',async()=>{
  const {db}=fixture()
  await closes(db)
  const query=['edb',days[0],days[0],'cn']
  const metrics=[['M0020188','上证综合指数',23456.78],['M0020209','沪深300指数',76543.21]]
    .map(([code,name,close])=>({meta:{code,name,source:'上海证券交易所',freq:'日',unit:'点'},
      date:['20250421'],value:[close]}))
  const times:string[]=[]
  const lookup=(metric:string,period:string,asOf:string)=>{
    times.push(asOf)
    return observationAt(db,metric,period,asOf)?.observation
  }
  const full=await readWind(query,async()=>{
    await closes(db,revised,23456.78)
    return {code:0,stdout:JSON.stringify({metrics})}
  },lookup)
  expect(times).toEqual([full.receivedAt,full.receivedAt])
  expect(full.outcome).toBe('ok')
  full.receivedAt = '2025-04-28T08:00:00.000Z'
  archiveBatch(db,{receipt:full})
  const partial=await readWind(query,async()=>({code:0,stdout:JSON.stringify({metrics:metrics.slice(0,1)})}),lookup)
  partial.receivedAt='2025-04-28T09:00:00.000Z'
  archiveBatch(db,{receipt:partial})
  const missing=await readWind(query,async()=>({code:0,stdout:'{"metrics":[]}'}),lookup)
  missing.receivedAt='2025-04-28T10:00:00.000Z'
  archiveBatch(db,{receipt:missing})
  for(const [at,passed] of [[full.receivedAt,2],[partial.receivedAt,1],[missing.receivedAt,0]] as const) {
    const view=marketChecks(db,days[0],days[0],at)
    expect(view.indices.passed).toBe(passed)
    expect(view.indices.comparisons.filter(c=>c.verdict==='missing_vendor')).toHaveLength(2-passed)
  }
})
