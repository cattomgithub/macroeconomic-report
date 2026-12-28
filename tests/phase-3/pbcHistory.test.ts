import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { comparePbcStock, fetchPbc, fetchPbcLoans, parsePbcReport, parsePbcReprints,
  parsePbcStock, parsePbcStockReport, pbcLoanEvidence } from '../../server/collection/pbc.ts'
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

it('2024 年原稿只取 M2，月度贷款排除同比多增、累计及旧口径 M1',async()=>{
  const title = '2024年1月金融统计数据报告'
  const url = reports + 'a46e2ace126b4c4391b512bf4bde01f9/index.html'
  const html = '<title>' + title + '</title><meta name="ArticleTitle" content="' + title + '">' +
    '<meta name="PubDate" content="2024-02-09"><h2>' + title + '</h2>2024-02-09 15:00:30<div id="zoom">' +
    '<p>一、广义货币增长2%</p>' + jan.replace('增加1.99万亿元。','增加1.99万亿元，同比多增135亿元。')
      .replace(/<p>注4：.+<\/p>/,'') + '</div>'
  const records = parsePbcReport('2024-01',url,html,seen)
  expect(records).toHaveLength(1)
  expect(records[0].observations.map(o=>o.indicatorId)).toEqual(['cn.m2.yoy'])
  expect(records[0].observations[0].value).toBe(2)
  expect(()=>parsePbcReport('2024-01',url,html.replace('增长2%','增长3%'),seen)).toThrow('check_manually')
  const [loan] = await fetchPbcLoans('2024-01', async source=>{
    expect(source).toBe(url)
    return new Response(html,{headers:{'Content-Type':'text/html'}})
  })
  expect(loan.observations.map(o=>o.value)).toEqual([19900,446,12100])
  expect(parsePbcReport('2024-01',url,html.replace('1月份人民币贷款','全年人民币贷款'),seen,true)).toEqual([])
  const stock = parsePbcStock('2024-10',tables.replace('2026/','2025/11/2025111416272086731.htm'),sheet(2024),seen)
  expect(stock[0]).toMatchObject({vintage:'current',releasedAt:null,observations:[{value:410.22},{value:7.4}]})
})

it('全部贷款证据按实际读取时刻可见，保留原单位、小数位、负号和两份转载',()=>{
  const cutoff = '2026-12-28T11:00:00.000Z'
  const snapshots = Array.from({length:35},(_,i)=>new Date(Date.UTC(2024,i,1)).toISOString().slice(0,7))
    .map(period=>pbcLoanEvidence(period,cutoff)!)
  for(const item of snapshots) {
    expect(item.coverage).toBe(item.period.endsWith('01')?'monthly':'cumulative_only')
    expect(item.knownAt > seen).toBe(true)
    expect(pbcLoanEvidence(item.period,new Date(Date.parse(item.knownAt)-1).toISOString())).toBeNull()
    expect(pbcLoanEvidence(item.period,item.knownAt)).toEqual(item)
    expect(Object.keys(item.amounts)).toHaveLength(3)
  }
  expect(snapshots[12]).toMatchObject({url:sh,reprintUrl:sz,releasedAt:null,coverage:'monthly',
    amounts:{'cn.loans.households':{value:4935,unit:'亿元',decimals:0}}})
  expect(snapshots[13].amounts['cn.loans.enterprise']).toEqual({value:4,unit:'万亿元',decimals:0})
  expect(snapshots[13].amounts['cn.loans.rmb']).toEqual({value:6.14,unit:'万亿元',decimals:2})
  expect(snapshots.slice(-2).map(item=>item.amounts['cn.loans.households'].value)).toEqual([-501,-1658])
  expect(pbcLoanEvidence('2026-12',cutoff)).toBeNull()
  expect(pbcLoanEvidence('2025-02','bad')).toBeNull()
})

it('独立社融存量稿按当月或年末核对，不能用增量、迁移日期或其他月份代替',()=>{
  const title='2024年社会融资规模存量统计数据报告'
  const url=reports+'a11eac6f438f498796e58609b5014d6c/index.html'
  const body='<title>'+title+'</title><meta name="ArticleTitle" content="'+title+'">'+
    '<meta name="PubDate" content="2025-01-14"><h2>'+title+'</h2>2025-01-14 15:00:01<div id="zoom">'+
    '<p>初步统计，2024年末社会融资规模存量为401.2万亿元，同比增长7%。</p>'+
    '<p>注1：社会融资规模存量是指一定时期末的资金余额。</p></div>'
  const read=(html:string)=>parsePbcStockReport('2024-12',url,html,seen)
  expect(read(body)).toMatchObject({family:'CN-AFRE',vintage:'release',period:'2024-12',
    releasedAt:'2025-01-14T07:00:01.000Z',observations:[{value:401.2},{value:7}]})
  for(const bad of [body.replaceAll('2025-01-14','2025-08-06'),body.replace('年末','年11月末'),
    body.replace('存量为','增量为'),body.replace('万亿元','亿元'),body.replace('注1','注3')]){
    expect(()=>read(bad)).toThrow('check_manually')
  }
  expect(()=>parsePbcStockReport('2024-12',fallUrl,body,seen)).toThrow()
  expect(()=>parsePbcStockReport('2025-01',url,body,seen)).toThrow()
})

it('金融统计、存量独立原稿与年表分别核对，已知有原稿的月份不能因 404 消除差异',async()=>{
  const title='2025年2月社会融资规模存量统计数据报告'
  const url=reports+'2025080618505073824/index.html'
  const stock='<title>'+title+'</title><meta name="ArticleTitle" content="'+title+'">'+
    '<meta name="PubDate" content="2025-03-14"><h2>'+title+'</h2>2025-03-14 17:00:00<div id="zoom">'+
    '<p>初步统计，2025年2月末社会融资规模存量为310.21万亿元，同比增长6.5%。</p>'+
    '<p>注1：社会融资规模存量是指一定时期末的资金余额。</p></div>'
  const read=(doc:string,table:string)=>fetchPbc('2025-02',async source=>{
    const text=source===springUrl?spring:source===url?doc:source===stockUrl?table:''
    return new Response(text,{status:text?200:404,headers:{'Content-Type':'text/html'}})
  })
  const rows=await read(stock,sheet())
  expect(rows.map(r=>r.vintage)).toEqual(['release','release','current'])
  expect(rows[2].locator).toContain('年表与原稿差异待核')
  expect(rows[2].observations).toMatchObject([{value:310.2,before:310.21},{value:6.5,before:null}])
  const same=await read(stock.replace('310.21','310.2'),sheet())
  expect(same[2].locator).not.toContain('差异待核')
  await expect(read('',sheet())).rejects.toThrow('check_manually')
  await expect(read(stock,'')).rejects.toThrow('check_manually')
})
