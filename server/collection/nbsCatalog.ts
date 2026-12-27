import type { Indicator } from '../data/types.ts'

const base = {
  economy: '中国', sourceId: 'nbs', dimension: '增长景气', frequency: '月', unit: '%',
  adjustment: '未注明', annualized: false, validFrom: null, level: 'A',
} as const

const pmi = { ...base, family: 'CN-PMI', adjustment: '季调', basis: '季调扩散指数', change: '指数水平' } as const
const activity = { ...base, family: 'CN-ACTIVITY' } as const
const housing = { ...activity, dimension: '财政信用', change: '年初累计' } as const
const gdp = { ...base, family: 'CN-GDP', frequency: '季', level: 'S' } as const

// Headline manufacturing PMI, CPI and PPI are already part of the earlier catalogs.
export const nbsIndicators: Indicator[] = [
  { ...pmi, id: 'cn.pmi.nonmanufacturing', name: '官方非制造业商务活动指数', level: 'S' },
  { ...pmi, id: 'cn.pmi.output', name: '制造业生产指数', level: 'B' },
  { ...pmi, id: 'cn.pmi.orders', name: '制造业新订单指数', level: 'B' },
  { ...pmi, id: 'cn.pmi.output_prices', name: '制造业出厂价格指数', level: 'B' },
  { ...base, id: 'cn.core_cpi.yoy', family: 'CN-CPI', dimension: '通胀', name: '核心 CPI', level: 'S',
    basis: '扣除食品与能源，当月同比', change: '同比' },
  { ...gdp, id: 'cn.gdp.yoy', name: '实际 GDP', basis: '不变价，当季同比', change: '同比' },
  { ...gdp, id: 'cn.gdp.qoq', name: '实际 GDP', basis: '季调环比，非折年', change: '环比', adjustment: '季调' },
  { ...activity, id: 'cn.industrial_output', name: '规模以上工业增加值', basis: '当月实际同比，排除合并月', change: '同比' },
  { ...activity, id: 'cn.retail.yoy', name: '社会消费品零售总额', dimension: '就业与消费',
    basis: '当月名义同比，排除合并月', change: '同比' },
  { ...activity, id: 'cn.unemployment', name: '全国城镇调查失业率', dimension: '就业与消费',
    basis: '当月全国城镇调查口径', change: '当月水平' },
  ...[['total', '固定资产投资（不含农户）'], ['manufacturing', '制造业投资'],
    ['infrastructure_broad', '基础设施投资（含电热气水）'], ['real_estate', '房地产开发投资']]
    .map(([id, name]) => ({ ...activity, id: 'cn.investment.' + id, name,
      basis: name + '，年初至当月累计同比', change: '累计同比' })),
  { ...housing, id: 'cn.housing.area', name: '新建商品房销售面积', unit: '万平方米', basis: '年初累计面积' },
  { ...housing, id: 'cn.housing.sales', name: '新建商品房销售额', unit: '亿元', basis: '年初累计金额' },
  { ...base, id: 'cn.investment.infrastructure', family: 'CN-INFRA', name: '基础设施投资（不含电热气水）',
    basis: '基础设施投资（不含电热气水），年初至当月累计同比', change: '累计同比' },
]
