import type { Indicator, Source } from './types.ts'

// Scope is the small set of facts in docs/phase-1/sources.md, never a blanket licence.
export const sources: Source[] = [
  { id: 'bls', name: 'BLS', usage: '美国劳工统计局定日发布，保留原文链接和表号。' },
  { id: 'nbs', name: '引自国家统计局网站 www.stats.gov.cn', usage: '自用摘录统计事实，保留署名和原文链接。' },
  { id: 'pbc', name: '中国人民银行', usage: '自用摘录，保留初步统计标识和出处。' },
  { id: 'eurostat', name: 'Eurostat', usage: '项目中文摘编，Eurostat 不对翻译、整理或解读负责。' },
  { id: 'esri', name: '日本内阁府 ESRI', usage: '由本项目摘编官方统计事实，保留原文及页码。' },
  { id: 'wind', name: 'Wind Alice 万得金融数据服务', usage: '个人研究记录，摘要注明数据来源于 Wind Alice 万得金融数据服务。' },
  { id: 'futunn', name: '富途牛牛', usage: '仅用于个人研究交叉核对，保留接口和采集时间。' },
]

const cpi = {
  family: 'US-CPI', economy: '美国', dimension: '通胀', sourceId: 'bls',
  frequency: '月', unit: '%', level: 'S', annualized: false, validFrom: null,
} as const
const baskets = [
  ['us.cpi', 'CPI-U'],
  ['us.core_cpi', 'CPI-U 除食品和能源'],
] as const
const afre = {
  family: 'CN-AFRE', economy: '中国', dimension: '财政信用', sourceId: 'pbc',
  unit: '万亿元', adjustment: '未注明', level: 'S', annualized: false, validFrom: null,
} as const
const gdp = {
  family: 'JP-GDP', economy: '日本', dimension: '增长景气', sourceId: 'esri',
  name: '实际 GDP', frequency: '季', change: '环比', adjustment: '季调', unit: '%',
  level: 'A', validFrom: null,
} as const

export const indicators: Indicator[] = [
  ...baskets.flatMap(([id, name]) => [
    { ...cpi, id: id + '.mom', name, basis: '季调环比', change: '环比', adjustment: '季调' },
    { ...cpi, id: id + '.yoy', name, basis: '未季调同比', change: '同比', adjustment: '未季调' },
  ]),
  {
    id: 'us.payrolls.change', family: 'US-NFP', economy: '美国', dimension: '就业与消费',
    name: '非农就业人数变化', basis: '季调，较上月增减', unit: '人', frequency: '月',
    change: '环比增减量', adjustment: '季调', annualized: false, validFrom: null, sourceId: 'bls', level: 'S',
  },
  {
    id: 'cn.pmi.manufacturing', family: 'CN-PMI', economy: '中国', dimension: '增长景气',
    name: '制造业 PMI', basis: '季调扩散指数，按原文百分数表示', unit: '%', frequency: '月',
    change: '指数水平', adjustment: '季调', annualized: false, validFrom: null, sourceId: 'nbs', level: 'S',
  },
  { ...afre, id: 'cn.afre.ytd', name: '社会融资规模增量', basis: '年初至季末累计', frequency: '季', change: '累计增量' },
  { ...afre, id: 'cn.afre.stock', name: '社会融资规模存量', basis: '月末余额', frequency: '月', change: '期末存量' },
  {
    id: 'ea.hicp.yoy', family: 'EA-HICP', economy: '欧元区', dimension: '通胀',
    name: '欧元区 HICP', basis: '全部项目同比', unit: '%', frequency: '月',
    change: '同比', adjustment: '未注明', annualized: false, validFrom: null, sourceId: 'eurostat', level: 'S',
  },
  { ...gdp, id: 'jp.gdp.qoq', basis: '季调环比', annualized: false },
  { ...gdp, id: 'jp.gdp.annualized', basis: '季调环比折年', annualized: true },
]
