import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { fetchLpr, parsePolicyCn } from '../../server/collection/policyCn.ts'

const base = 'https://www.pbc.gov.cn/zhengcehuobisi/125207/125213/125440/3876551/'
const now = '2026-12-28T10:00:00.000Z'
beforeEach(() => { vi.useFakeTimers({toFake:['Date']}).setSystemTime(now) })
afterEach(() => vi.useRealTimers())

function article(day:string, time:string, shifted=false) {
  const label=day.slice(0,4)+'年'+Number(day.slice(5,7))+'月'+Number(day.slice(8))+'日'
  const title=label+'全国银行间同业拆借中心受权公布贷款市场报价利率（LPR）'+(shifted?'及调整发布时间':'')+'公告'
  const body='中国人民银行授权全国银行间同业拆借中心公布，'+label+'贷款市场报价利率（LPR）为：'+
    '1年期LPR为2.55%，5年期以上LPR为4.05%。以上LPR在下一次发布LPR之前有效。'
  const note='二、为加强预期管理，促进LPR发布时间与金融市场运行时间更好衔接，自2024年7月22日起，'+
    '将LPR发布时间由每月20日（遇节假日顺延）上午9:15调整为9：00。'
  return '<title>'+title+'</title><meta name="ArticleTitle" content="'+title+'"><meta name="PubDate" content="'+day+'">'+
    '<h2>'+title+'</h2>'+day+' '+time+'<div id="zoom">'+(shifted?'一、'+body+note:body)+'</div>'
}

it('固定历史链接按目录与公告日期双重校验，路径迁移或提前创建只允许核实的对应关系',async()=>{
  for (const [key,day] of [['2025100917205310604','2025-09-22'],['2025111413260464433','2025-10-20'],
    ['2026041714492978015','2026-04-20']]) {
    const url=base+key+'/index.html', month=day.slice(0,7)
    const text=article(day,'09:00:00')
    const request=vi.fn<typeof fetch>(async()=>new Response(text,{headers:{'content-type':'text/html'}}))
    const [row]=await fetchLpr(month,request)
    expect(request).toHaveBeenCalledExactlyOnceWith(url,expect.objectContaining({redirect:'error'}))
    expect(row).toMatchObject({releasedAt:day+'T01:00:00.000Z',knownAt:now,url,period:month,observations:[
      {indicatorId:'cn.lpr.1y',value:2.55},{indicatorId:'cn.lpr.5y',value:4.05},
    ]})
    expect(()=>parsePolicyCn('CN-LPR',month,url,article(month+'-21','09:00:00'))).toThrow('check_manually')
    expect(()=>parsePolicyCn('CN-LPR',month,base+'1234567/index.html',text)).toThrow('check_manually')
  }
})

it('2024 年 7 月双段公告分开报价与改时说明，旧稿保留原时间，错日期、遗漏和错期限均拒绝',()=>{
  const url=base+'5410019/index.html'
  const july=article('2024-07-22','09:00:00',true)
  const parse=(text:string)=>parsePolicyCn('CN-LPR','2024-07',url,text)
  expect(parse(july)[0]).toMatchObject({releasedAt:'2024-07-22T01:00:00.000Z',observations:[{value:2.55},{value:4.05}]})
  const old=parsePolicyCn('CN-LPR','2024-06',base+'5380534/index.html',article('2024-06-20','09:15:00'))
  expect(old[0].releasedAt).toBe('2024-06-20T01:15:00.000Z')
  for (const bad of [july.replace('9：00','9：30'),july.replace('一、',''),july.replace('二、',''),
    july.replace('5年期以上','5年期'),july.replace('4.05%','--'),july.replace('7月22日贷款','7月21日贷款')]) {
    expect(()=>parse(bad)).toThrow('check_manually')
  }
})

it('2024 年 1 月至 2026 年 11 月逐期只使用独立定日稿，404 不回退，拒绝和限流不重试',async()=>{
  const read=vi.fn<typeof fetch>(async()=>new Response('',{status:404}))
  for (let n=0;n<35;n++) {
    const month=new Date(Date.UTC(2024,n,1)).toISOString().slice(0,7)
    expect(await fetchLpr(month,read)).toEqual([])
  }
  const urls=read.mock.calls.map(([url])=>String(url))
  expect(urls).toHaveLength(35)
  expect(new Set(urls).size).toBe(35)
  expect(urls.every(url=>url.startsWith(base)&&url!==base+'index.html')).toBe(true)
  for (const status of [403,429]) {
    const denied=vi.fn<typeof fetch>(async()=>new Response('',{status}))
    await expect(fetchLpr('2024-10',denied)).rejects.toThrow('http_'+status)
    expect(denied).toHaveBeenCalledOnce()
  }
})
