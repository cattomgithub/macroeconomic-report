import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchHousing, housingSample, parseHousing } from '../../server/collection/housing.ts'

const seen = '2026-12-28T09:33:51.532Z'
const january = 'https://www.stats.gov.cn/sj/zxfb/202602/t20260213_1962617.html'
beforeEach(() => { vi.useFakeTimers({toFake:['Date']}).setSystemTime(seen) })
afterEach(() => vi.useRealTimers())

const cities = housingSample[0].observations.slice(0,70).map(o => o.scope!)
const row = (cells:string[]) => '<tr><td>' + cells.join('</td><td>') + '</td></tr>'
function article(month:number, day:string, average = month !== 1) {
  const title = '2026年'+month+'月份70个大中城市商品住宅销售价格变动情况'
  const head = ['城市','环比','同比'], units = ['上月=100','上年同月=100']
  if (average) { head.push('1-'+month+'月平均'); units.push('上年同期=100') }
  const tables = ['新建商品住宅','二手住宅'].map((name,i) => {
    const line = (n:number) => [cities[n], (95 + i + n/10).toFixed(1),'121.2',...(average ? ['119.3'] : [])]
    const rows = Array.from({length:35}, (_, j) => row([...line(2*j),...line(2*j+1)])).join('')
    return '<p>表'+(i+1)+'：2026年'+month+'月70个大中城市'+name+'销售价格指数</p><table>'+
      row([...head,...head])+row([...units,...units])+rows+'</table>'
  }).join('')
  const pub = day+' 09:30'
  return '<title>'+title+' - 国家统计局</title><meta name="ArticleTitle" content="'+title+'">'+
    '<meta name="PubDate" content="'+pub+'"><p>'+pub+'</p><div class="trs_editor_view">'+tables+'</div>'
}

it('年初三列表与其余月份四列表分别定位左右两栏，保留城市并排除同比及平均', async () => {
  for (const [month,day,path] of [[1,'2026/02/13',january],
    [7,'2026/08/17','https://www.stats.gov.cn/sj/zxfbhjd/202608/t20260817_1965050.html']] as const) {
    const request = vi.fn<typeof fetch>(async () => new Response(article(month,day),{headers:{'Content-Type':'text/html'}}))
    const [result] = await fetchHousing('2026-0'+month,request)
    expect(request).toHaveBeenCalledExactlyOnceWith(path,expect.objectContaining({redirect:'error'}))
    expect(result.observations).toHaveLength(140)
    for (const [i,point] of result.observations.entries()) {
      expect(point).toMatchObject({scope:cities[i%70],value:Number((95+Math.floor(i/70)+(i%70)/10).toFixed(1))})
    }
  }
})

it('拒绝年初误列、其他月份漏列、空值、非数值、重复城市及错月',()=>{
  const valid = article(1,'2026/02/13')
  for (const html of [article(1,'2026/02/13',true),valid.replace('上月=100','上年同月=100'),
    valid.replace('95.1',''),valid.replace('95.1','-'),valid.replace('95.1','0.0'),valid.replace('唐山','北京')]) {
    expect(()=>parseHousing('2026-01',january,html,seen)).toThrow('check_manually')
  }
  const february = 'https://www.stats.gov.cn/sj/zxfb/202603/t20260316_1962774.html'
  expect(()=>parseHousing('2026-02',february,article(2,'2026/03/16',false),seen)).toThrow('check_manually')
  expect(()=>parseHousing('2026-02',february,valid,seen)).toThrow('check_manually')
})

it('仅查定日稿，不跨越 2026 年换基边界，拒绝后不转目录或重试', async()=>{
  for(const status of [403,429]) {
    const request = vi.fn<typeof fetch>(async()=>new Response('',{status}))
    await expect(fetchHousing('2025-12',request)).rejects.toThrow('check_manually')
    expect(request).not.toHaveBeenCalled()
    await expect(fetchHousing('2026-01',request)).rejects.toThrow('http_'+status)
    expect(request).toHaveBeenCalledTimes(1)
  }
})
