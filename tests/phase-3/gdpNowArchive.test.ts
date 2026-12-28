import { zipSync } from 'fflate'
import { expect, it, vi } from 'vitest'
import { fetchGdpNowHistory, gdpNowArchiveUrl, parseGdpNowArchive } from '../../server/collection/gdpNow.ts'

const header = ['Forecast Date','Quarter being forecasted','Advance Estimate From BEA','GDP Nowcast','Final Sales']
const row = (day: string, target: string, value: number | null) =>
  [new Date(day),new Date(target),55,value,66]
const read = (rows: ReturnType<typeof row>[], name='TrackingArchives', titles=header) =>
  parseGdpNowArchive(name,[titles,...rows],'2026-12-28T09:41:48.024Z')

it('联储历史表只识别上线后的模型列，分开更新日及目标季，保留跨年估计、零和负数',()=>{
  const rows=read([row('2024-01-05','2023-12-31',1),row('2024-12-20','2024-12-31',0),
    row('2025-01-21','2024-12-31',-1.234),row('2026-10-29','2026-12-31',66)])
  expect(rows.map(r=>[r.period,r.vintage,r.observations[0].value])).toEqual([
    ['2024-Q4','model.2024-12-20',0],['2024-Q4','model.2025-01-21',-1.234],
  ])
  expect(rows.every(r=>r.url===gdpNowArchiveUrl && r.releasedAt===null && r.firstSeenAt===r.knownAt)).toBe(true)
})

it('禁止用回测、实绩、特殊模型或重复列替代 GDPNow，拒绝空值、错季和异常日期',()=>{
  const good=row('2025-04-29','2025-03-31',1.234)
  for(const sheet of ['TrackRecord','TrackingDeepArchives','25Q1TrackingHistoryGold']) {
    expect(()=>read([good],sheet)).toThrow('check_manually')
  }
  for(const head of [header.filter(h=>h!=='GDP Nowcast'),[...header,'GDP Nowcast']]) {
    expect(()=>read([good],'TrackingArchives',head)).toThrow('check_manually')
  }
  for (const input of [[good,good],[row('2025-04-29','2025-03-31',null)],
    [row('2025-04-29','2025-03-30',1)],[row('2025-04-29','2025-09-30',1)],
    [row('2025-09-30','2025-03-31',1)],[row('2025-04-29T02:00:00Z','2025-03-31',1)]]) {
    expect(()=>read(input)).toThrow('check_manually')
  }
})

it('历史入口严格限制季度、来源、响应类型和大小，限流与伪造归档不重试',async()=>{
  const request=vi.fn<typeof fetch>(async()=>new Response('private',{status:429}))
  for(const [a,b] of [['2023-Q4','2024-Q1'],['2024-Q1','2026-Q4'],['2026-Q2','2026-Q1'],['2025-10','2025-11']]){
    await expect(fetchGdpNowHistory(a,b,request)).rejects.toThrow()
  }
  expect(request).not.toHaveBeenCalled()
  await expect(fetchGdpNowHistory('2024-Q1','2026-Q3',request)).rejects.toThrow('http_429')
  expect(request).toHaveBeenCalledExactlyOnceWith(gdpNowArchiveUrl,expect.objectContaining({redirect:'error'}))
  const headers={'content-type':'application/octet-stream'}
  const fake=Buffer.from(zipSync({'xl/vbaProject.bin':Buffer.from('private')}))
  for (const reply of [new Response('html'),new Response(fake,{headers}),
    new Response('x',{headers:{...headers,'content-length':'20000000'}})]) {
    await expect(fetchGdpNowHistory('2024-Q1','2026-Q3',async()=>reply)).rejects.toThrow('check_manually')
  }
})
