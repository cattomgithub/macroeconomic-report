import type { Indicator } from '../data/types.ts'

const payroll = {
  family: 'US-NFP', economy: '美国', dimension: '就业与消费', frequency: '月',
  sourceId: 'bls', adjustment: '季调', annualized: false, validFrom: null, level: 'A',
} as const

export const blsIndicators: Indicator[] = [
  { ...payroll, id: 'us.payrolls.private', name: '私人部门非农新增', unit: '人',
    basis: '季调后较上月增减', change: '较上月增减' },
  { ...payroll, id: 'us.unemployment', name: '失业率', unit: '%',
    basis: '季调，住户调查 U-3', change: '比率' },
  { ...payroll, id: 'us.participation', name: '劳动参与率', unit: '%',
    basis: '季调，16 岁及以上', change: '比率' },
  { ...payroll, id: 'us.hourly_earnings', name: '平均时薪', unit: '美元/时',
    basis: '季调，私人非农雇员', change: '水平' },
]
