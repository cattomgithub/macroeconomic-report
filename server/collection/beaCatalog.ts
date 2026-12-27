import type { Indicator, Source } from '../data/types.ts'

export const beaSources: Source[] = [{
  id: 'bea', name: 'U.S. Bureau of Economic Analysis',
  usage: 'BEA 定日新闻稿和同期归档，贸易由 U.S. Census Bureau 与 BEA 联合发布。引用原稿及表号，归档仅供研究。',
}]

const common = {
  sourceId: 'bea', economy: '美国', adjustment: '季调', validFrom: null,
  frequency: '月', annualized: false, unit: '%', level: 'S',
} as const
const gdp = { ...common, family: 'US-GDP', dimension: '增长景气', frequency: '季', annualized: true } as const

export const beaIndicators: Indicator[] = [
  { ...gdp, id: 'us.gdp.annualized', name: '实际 GDP', change: '环比折年率', basis: '季调环比折年率，分初值与修订' },
  ...[['pce', '个人消费支出'], ['equipment', '设备投资'], ['net_exports', '净出口']].map(([code, name]) => ({
    ...gdp, id: 'us.gdp.' + code, name: name + '贡献', unit: '百分点', level: 'A' as const,
    change: '增长贡献', basis: name + '对实际 GDP 季调环比折年增长的贡献',
  })),
  ...[['pce', 'PCE'], ['core_pce', '核心 PCE']].flatMap(([id, name]) =>
    [['mom', '环比'], ['yoy', '同比']].map(([code, change]) => ({
      ...common, family: 'US-PCE', dimension: '通胀', id: 'us.' + id + '.' + code,
      name: name + ' 物价指数', change, basis: '季调' + change + (id === 'pce' ? '，全部项目' : '，剔除食品与能源'),
    }))),
  ...[['exports', '出口'], ['imports', '进口'], ['balance', '贸易差额']].map(([code, name]) => ({
    ...common, family: 'US-TRADE', dimension: '外部贸易', id: 'us.trade.' + code, name,
    unit: '百万美元', level: 'A' as const, change: '当月金额', basis: '国际收支口径，季调货物与服务' + name,
  })),
]
