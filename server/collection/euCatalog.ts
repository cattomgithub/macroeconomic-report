import type { Indicator } from '../data/types.ts'

const base = {
  economy: '欧元区', frequency: '月', unit: '%', sourceId: 'eurostat',
  level: 'A', validFrom: '2026-01-01', annualized: false,
} as const
const price = { ...base, dimension: '通胀', family: 'EA-PRICES', change: '同比', adjustment: '未注明' } as const
const consumer = { ...base, dimension: '就业与消费', adjustment: '季调' } as const
const adjusted = { ...base, change: '环比', adjustment: '季调及日历调整' } as const

export const euIndicators: Indicator[] = [
  { ...price, id: 'ea.core_hicp.yoy', name: '核心 HICP', basis: 'EA21 剔除能源、食品、酒和烟草，同比' },
  { ...price, id: 'ea.hicp.energy', level: 'B', name: 'HICP 能源', basis: 'EA21 能源分项同比' },
  { ...price, id: 'ea.hicp.services', level: 'B', name: 'HICP 服务', basis: 'EA21 服务分项同比' },
  { ...consumer, family: 'EA-LABOR', id: 'ea.unemployment', name: '失业率', change: '比率',
    basis: 'EA21 全部性别及年龄，失业人口占劳动力比例，季调' },
  { ...consumer, family: 'EA-CONFIDENCE', id: 'ea.confidence', name: '消费者信心', unit: '点',
    basis: 'EA21 消费者信心调查余额，季调', change: '调查余额' },
  { ...adjusted, family: 'EA-RETAIL', id: 'ea.retail', name: '零售销售', dimension: '就业与消费',
    basis: 'EA21 零售量指数（不含汽车和摩托车），季调及日历调整环比' },
  { ...adjusted, family: 'DE-OUTPUT', id: 'de.manufacturing', name: '德国制造业产出', economy: '德国',
    dimension: '增长景气', basis: 'NACE C 制造业生产量，季调及日历调整环比' },
  ...[['exports', '出口'], ['imports', '进口'], ['balance', '贸易差额']].map(([code, label]) => ({
    ...base, family: 'EA-TRADE', id: 'ea.trade.' + code, name: '区外货物' + label, dimension: '外部贸易',
    unit: '百万欧元', change: '当月金额', adjustment: '季调及工作日调整',
    basis: 'EA21 对区外货物' + label + '，季调及工作日调整',
  })),
]
