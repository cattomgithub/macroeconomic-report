import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { comparePbcStock, fetchPbc, fetchPbcLoans, parsePbcReport, parsePbcReprints,
  parsePbcStock } from '../../server/collection/pbc.ts'
import { isOriginal } from '../../server/data/store.ts'

const seen = '2026-12-28T09:32:00.000Z'
const received = '2026-12-28T09:30:00.000Z'
const reports = 'https://www.pbc.gov.cn/diaochatongjisi/116219/116225/'
const tables = 'https://www.pbc.gov.cn/diaochatongjisi/attachDir/2026/'
const stockUrl = tables + '02/2026021416101539242.htm'
const summerUrl = reports + '2972dbe4d53540e5a9d0b5781c71480d/index.html'
const fallUrl = reports + 'f294561578884c22878d115780ba7c08/index.html'
const springUrl = reports + '2025080618505068053/index.html'
beforeEach(() => { vi.useFakeTimers({toFake:['Date']}).setSystemTime(new Date(seen)) })
afterEach(() => { vi.useRealTimers() })

function article(month: number, date: string, stock = true) {
  const title = '2025年' + month + '月金融统计数据报告'
  return '<title>' + title + '</title><meta name="ArticleTitle" content="' + title + '">' +
    '<meta name="PubDate" content="' + date + '"><h2>' + title + '</h2>' + date + ' 17:00:01<div id="zoom">' +
    (stock ? '<p>初步统计，2025年' + month + '月末社会融资规模存量为410.21万亿元，同比增长7.4%。</p>' : '') +
    '<p>' + month + '月末，广义货币（M2）余额333.00万亿元,同比增长5.1%。狭义货币(M1)余额122万亿元,同比下降0.2%。</p>' +
    '<p>注' + (stock ? 5 : 4) + '：自统计2025年1月份数据起，M1包括个人活期存款、非银行支付机构客户备付金。</p></div>'
}
const fall = article(10,'2025-11-13')
const spring = article(2,'2025-03-14',false)
const one = Array.from({length:12},(_,index) => index+1)
function sheet(year = 2025, amount = '410.22') {
  const rows = [['社会融资规模存量统计表'],['Aggregate Financing to the Real Economy (Stock)'],
    ['单位：万亿元人民币'],['Unit:Trillion Yuan'],['',...one.map(m=>year+'.'+m)],
    ['项目 Items',...one.flatMap(()=>['存量','增速(%)'])],
    ['',...one.flatMap(()=>['Stock','Growth Rate(%)'])],
    ['社会融资规模存量 AFRE(stock)',...one.flatMap(m=>m===10?[amount,'7.4']:['310.'+m,'6.5'])],
    ['人民币贷款',...one.flatMap(()=>['123','3'])]]
  return '<table>' + rows.map(r=>'<tr><td>'+r.join('</td><td>')+'</td></tr>').join('') + '</table>'
}

it('旧报告按目录、标题及页面时间核对，迁移路径中的数字不作为发布时间',()=>{
  const [r] = parsePbcReport('2025-02',springUrl,spring,seen)
  expect(r).toMatchObject({family:'CN-MONEY',vintage:'release',releasedAt:'2025-03-14T09:00:01.000Z',
    firstSeenAt:seen,knownAt:seen,observations:[{indicatorId:'cn.m1.yoy',value:-0.2},{indicatorId:'cn.m2.yoy',value:5.1}]})
  expect(r.locator).toContain('注 4')
  expect(parsePbcReport('2025-07',summerUrl,article(7,'2025-08-13',false),seen)).toHaveLength(1)
  for (const invalid of [spring.replaceAll('2025-03-14','2025-08-06'),spring.replace('注4','注5'),
    spring.replace('个人活期存款','定期存款'),spring.replace('2月末','3月末')]) {
    expect(()=>parsePbcReport('2025-02',springUrl,invalid,seen)).toThrow('check_manually')
  }
  for (const url of [summerUrl,springUrl+'?q',springUrl.replace('www.pbc.gov.cn','other.example')]) {
    expect(()=>parsePbcReport('2025-02',url,spring,seen)).toThrow('check_manually')
  }
})

it('年表校验存量与同比的列对、年月、单位及部门，不把 1 月当成 10 月',()=>{
  const read = (html:string,month='10') => parsePbcStock('2025-'+month,stockUrl,html,received)
  const [r] = read(sheet())
  expect(r).toMatchObject({vintage:'current',releasedAt:null,timeBasis:'retrieval',knownAt:received,observations:[
    {indicatorId:'cn.afre.stock',value:410.22},{indicatorId:'cn.afre.stock.yoy',value:7.4},
  ]})
  expect(isOriginal(r.vintage)).toBe(false)
  expect(read(sheet(),'01')[0].observations[0].value).toBe(310.1)
  for(const bad of ['社会融资规模存量统计表','万亿元人民币','AFRE(stock)','2025.10','Growth Rate(%)','410.22']) {
    expect(()=>read(sheet().replace(bad,''))).toThrow('check_manually')
  }
  expect(()=>read(sheet(2026))).toThrow('check_manually')
  expect(()=>parsePbcStock('2026-10',stockUrl,sheet(2026),received)).toThrow('check_manually')
  expect(read(sheet().replace('410.22','').replace('7.4',''))).toEqual([])
})

it('原稿与年表有差异时仅给变化项记录前值，核对时刻不早于任一版本',()=>{
  const [,initial] = parsePbcReport('2025-10',fallUrl,fall,seen)
  const [current] = parsePbcStock('2025-10',stockUrl,sheet(),received)
  const [result] = comparePbcStock(current,initial)
  expect(result).toMatchObject({vintage:'current',firstSeenAt:received,knownAt:seen,
    observations:[{value:410.22,before:410.21},{value:7.4,before:null}]})
  expect(result.locator).toContain('年表与原稿差异待核')
  expect(initial.observations[0].before).toBeNull()
  const [same] = parsePbcStock('2025-10',stockUrl,sheet(2025,'410.21'),received)
  expect(comparePbcStock(same,initial)).toEqual([])
  expect(comparePbcStock(current)).toEqual([current])
  expect(()=>comparePbcStock(current,{...initial,period:'2025-09'})).toThrow('check_manually')
})

it('统一入口读取当期报告和年表，遇拒绝立即停止，不补造另一个版本',async()=>{
  const request = vi.fn(async (url: string | URL | Request)=>{
    const body = url === fallUrl ? fall : url === stockUrl ? sheet() : null
    return new Response(body,{status:body?200:404,headers:{'Content-Type':'text/html'}})
  })
  const rows = await fetchPbc('2025-10',request)
  expect(rows.map(r=>[r.family,r.vintage])).toEqual([
    ['CN-MONEY','release'],['CN-AFRE','release'],['CN-AFRE','current'],
  ])
  expect(request.mock.calls.slice(0,2).map(c=>c[0])).toEqual([fallUrl,stockUrl])
  for (const code of [403,429]) {
    const denied = vi.fn(async () => new Response('',{status:code}))
    await expect(fetchPbc('2025-02',denied)).rejects.toThrow('http_'+code)
    expect(denied).toHaveBeenCalledOnce()
  }
})

const sh = 'https://jrj.sh.gov.cn/SCGK194/20250217/01ac96e8b04e4226b2bfbe1b28c0f4ab.html'
const sz = 'https://jrjgj.suzhou.gov.cn/szdfjr/jrsx/202502/7bb4052662cc4d76a7d9e10c7aaea8ad.shtml'
const jan = '<p>1月末，广义货币(M2)余额218.7万亿元，同比增长2%。狭义货币(M1)余额91万亿元，同比增长0.1%。</p>' +
  '<p>1月份人民币贷款增加1.99万亿元。分部门看，住户贷款增加448亿元，其中，短期贷款增加2亿元，中长期贷款增加446亿元；' +
  '企（事）业单位贷款增加1.32万亿元，其中，短期贷款增加0.11万亿元，中长期贷款增加1.21万亿元，票据融资减少10亿元。</p>' +
  '<p>注4：中国人民银行自统计2025年1月份数据起，M1包括个人活期存款、非银行支付机构客户备付金。</p>'
const shanghai = {url:sh,seen,html:'<title>2025年1月金融统计数据报告_中共上海市委金融委员会办公室、中共上海市金融工作委员会</title>' +
  '<h2>信息来源：中国人民银行  发布时间：2025-02-17</h2><div id="ivs_content">'+jan+'</div>'}
const suzhou = {url:sz,seen:received,html:'<title>央行发布2025年1月金融统计数据报告 - 中共苏州市委金融委员会办公室</title>' +
  '<h1>央行发布2025年1月金融统计数据报告</h1><div class="article-attr">来源：中国人民银行 发布时间： 2025-02-17 10:27:00</div>' +
  '<ucapcontent>'+jan+'</ucapcontent>'}

it('两家转载分别核验归属和报告期，保留双出处且不推定央行发布时间',()=>{
  const [r] = parsePbcReprints([suzhou,shanghai])
  expect(r).toMatchObject({family:'CN-MONEY',period:'2025-01',url:sh,vintage:'reprint',sourceId:'pbc',
    firstSeenAt:seen,knownAt:seen,releasedAt:null,plannedAt:null,timeBasis:'retrieval',
    observations:[{indicatorId:'cn.m1.yoy',value:0.1},{indicatorId:'cn.m2.yoy',value:2}]})
  expect(r.locator).toContain(sz)
  expect(isOriginal(r.vintage)).toBe(false)
  const [loans] = parsePbcReprints([shanghai,suzhou],true)
  expect(loans).toMatchObject({family:'CN-LOANS',vintage:'reprint',observations:[
    {indicatorId:'cn.loans.rmb',value:19900},
    {indicatorId:'cn.loans.households',value:446},
    {indicatorId:'cn.loans.enterprise',value:12100},
  ]})
})

it('缺失转载、重复网址、不同署名或数字不一致时不推定可用',()=>{
  for(const entries of [[shanghai],[shanghai,shanghai],[shanghai,{...suzhou,url:sz+'?x'}]]) {
    expect(()=>parsePbcReprints(entries)).toThrow('check_manually')
  }
  for(const token of ['来源：中国人民银行','2025-02-17','2025年1月金融统计数据报告','个人活期存款','0.1%']) {
    const bad = {...suzhou,html:suzhou.html.replace(token,'0.2%')}
    expect(()=>parsePbcReprints([shanghai,bad])).toThrow('check_manually')
  }
  const wrong = {...suzhou,html:suzhou.html.replace('446亿元','445亿元')}
  expect(()=>parsePbcReprints([shanghai,wrong],true)).toThrow('check_manually')
})

it('补录一月单月贷款只走固定两份转载，禁止用单份结果或跟随重定向',async()=>{
  const reply = (html:string) => new Response(html,{headers:{'Content-Type':'text/html'}})
  const request = vi.fn<typeof fetch>(async (url,opts) => {
    expect(opts?.redirect).toBe('error')
    return reply(url===sh?shanghai.html:suzhou.html)
  })
  const [row] = await fetchPbcLoans('2025-01',request)
  expect(row.vintage).toBe('reprint')
  expect(request.mock.calls.map(c=>c[0])).toEqual([sh,sz])
  expect(await fetchPbcLoans('2025-01',async url=>url===sh?reply(shanghai.html):new Response('',{status:404}))).toEqual([])
  const denied = vi.fn(async()=>new Response('',{status:403}))
  await expect(fetchPbcLoans('2025-01',denied)).rejects.toThrow('http_403')
  expect(denied).toHaveBeenCalledOnce()
})
