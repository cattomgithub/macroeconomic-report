// One-shot checks for two historical releases. Only the validated, normalized facts reach the writers.
import { pathToFileURL } from 'node:url'

const euro = 'https://ec.europa.eu/eurostat/en/web/products-euro-indicators/w/'
const urls = {
  'hicp-march': [euro + '2-31032026-ap', euro + '2-16042026-ap'],
  'afre-q1': ['https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/2026041311133582598/index.html'],
}

function body(html) {
  return html.replace(/<(script|style)\b[^>]*>[^]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ').replace(/\s+/g, ' ').replace(/\s+([%,])/g, '$1')
}

function unique(text, pattern) {
  const matches = [...text.matchAll(pattern)]
  if (!matches.length || matches.some(m => m[0] !== matches[0][0])) throw Error()
  return matches[0].slice(1).map(Number)
}

function hicp([early, full]) {
  if (!early.includes('31 March 2026 Next release:') || !full.includes('16 April 2026 Next release:')) throw Error()
  const [flash, previous] = unique(early, /Euro area annual inflation is expected to be ([\d.]+)% in March 2026, up from ([\d.]+)% in February according to a flash estimate from Eurostat/g)
  const [final, prev] = unique(full, /euro area annual inflation rate was ([\d.]+)% in March 2026, up from ([\d.]+)% in February/gi)
  const [linked] = unique(full, /euro area flash estimate for March 2026\s*, published on 31 March 2026\s*, was ([\d.]+)%/gi)
  if (flash !== 2.5 || final !== 2.6 || previous !== 1.9 || prev !== previous || linked !== flash) throw Error()
  return {
    kind: 'EA-HICP', period: '2026-03', source: urls['hicp-march'], cutoff: '2026-04-16', timeBasis: 'publication_day',
    facts: '据 Eurostat 两次发布及终值稿的修订说明，2026 年 3 月欧元区全项目 HICP 同比初值为 ' +
      flash + '%（3 月 31 日），终值为 ' + final + '%（4 月 16 日）。两稿均列 2 月同比为 ' +
      prev + '%。同月上修 0.1 个百分点，终值比 2 月高 0.7 个百分点。本稿为中文摘编，Eurostat 不对解读负责。',
    task: '解释初值到终值的修订和同比涨幅较上月变化为何不同。不能把初值当成市场预期、把同比之差当作月环比，或推断未给出的分项与政策。'
  }
}

function afre([text]) {
  if (!text.includes('2026年一季度金融统计数据报告') || !text.includes('2026-04-13 17:00:00')) throw Error()
  const [stock, rate] = unique(text, /初步统计，2026年3月末社会融资规模存量为([\d.]+)万亿元，同比增长([\d.]+)%/g)
  const [flow, less] = unique(text, /初步统计，2026年一季度社会融资规模增量累计为([\d.]+)万亿元，比上年同期少(\d+)亿元/g)
  if (stock !== 456.46 || rate !== 7.9 || flow !== 14.83 || less !== 3545) throw Error()
  return {
    kind: 'CN-AFRE', period: '2026-Q1', source: urls['afre-q1'][0], cutoff: '2026-04-13T17:00:00+08:00', timeBasis: 'page',
    facts: '依据中国人民银行 2026 年 4 月 13 日发布的一季度金融统计数据报告第一、二节初步统计，' +
      '2026 年一季度社会融资规模增量累计为 ' + flow + ' 万亿元，比上年同期少 ' + less +
      ' 亿元。3 月末社会融资规模存量为 ' + stock + ' 万亿元，同比增长 ' + rate +
      '%。本次证据仅列季度累计和月末存量，没有单列 3 月当月增量。',
    task: '解释一季度增量同比少增与存量同比增长为何可以并存。勿混用亿元和万亿元，不计算三月单月新增或将存量变化等同于累计增量，不臆测需求、政策或结构。'
  }
}

export async function verifyOfficial(id, request = fetch) {
  if (!Object.hasOwn(urls, id)) throw Error('unknown_sample')
  const start = performance.now()
  const texts = [], responses = []
  try {
    for (const url of urls[id]) {
      const res = await request(url, { redirect: 'error', signal: AbortSignal.timeout(20000),
        headers: { 'User-Agent': 'macroeconomic-report/0.1 (personal study)' } })
      responses.push(res.status)
      if (res.status !== 200 || !/^text\/html\b/i.test(res.headers.get('content-type'))) throw Error()
      texts.push(body(await res.text()))
    }
    const sample = id === 'hicp-march' ? hicp(texts) : afre(texts)
    return { sample, audit: { id, result: 'matched', responses, verifiedAt: new Date().toISOString(),
      sourceMs: Math.round(performance.now() - start) } }
  } catch {
    return { audit: { id, result: 'check_manually', responses, sourceMs: Math.round(performance.now() - start) } }
  }
}

if (process.argv[1] && (process.argv[1] === '-' || import.meta.url === pathToFileURL(process.argv[1]).href)) {
  if (process.argv.length !== 3 || !Object.hasOwn(urls, process.argv[2])) process.exit(2)
  const result = await verifyOfficial(process.argv[2])
  console.log(JSON.stringify(result))
  if (!result.sample) process.exitCode = 1
}
