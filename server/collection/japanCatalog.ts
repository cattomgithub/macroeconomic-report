import type { Indicator, Source } from '../data/types.ts'

export const japanSources: Source[] = [
  { id: 'stat-jp', name: '日本总务省统计局（e-Stat）', usage: '本项目摘编自总务省统计局消费价格指数月报，保留地区、基期、表号和来源。' },
  { id: 'mhlw', name: '日本厚生劳动省', usage: '本项目摘编自每月勤劳统计调查，保留初报、确报和实际工资平减口径。' },
]

const cpi = {
  sourceId: 'stat-jp', economy: '日本', dimension: '通胀', frequency: '月', unit: '%', change: '同比',
  adjustment: '未季调', annualized: false, validFrom: null, level: 'A', family: 'JP-CPI',
} as const
const wages = { ...cpi, sourceId: 'mhlw', dimension: '就业与消费', family: 'JP-WAGES' }
export const japanIndicators: Indicator[] = [
  { ...cpi, id: 'jp.core_cpi', name: '全国核心 CPI', basis: '剔除生鲜食品，同比', level: 'S' },
  { ...cpi, id: 'jp.core_core_cpi', name: '全国核心核心 CPI', basis: '剔除生鲜食品和能源，同比' },
  { ...cpi, id: 'jp.cpi.services', name: '全国服务价格', basis: '服务分项同比', level: 'B' },
  { ...cpi, id: 'jp.cpi.energy', name: '全国能源价格', basis: '能源分项同比', level: 'B' },
  { ...cpi, family: 'JP-TOKYO', id: 'jp.tokyo.cpi', name: '东京都区部 CPI', basis: '区部综合同比，区别于全国' },
  { ...cpi, family: 'JP-TOKYO', id: 'jp.tokyo.core_cpi', name: '东京都区部核心 CPI', basis: '区部剔除生鲜食品同比' },
  { ...wages, id: 'jp.wages.nominal', name: '名义工资', basis: '每月勤劳统计，现金工资总额同比' },
  { ...wages, id: 'jp.wages.real', name: '实际工资', basis: '实际工资指数同比，按剔除自有住房估算租金的综合 CPI 平减' },
]
