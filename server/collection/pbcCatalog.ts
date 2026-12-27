import type { Indicator } from '../data/types.ts'

const base = {
  economy: '中国', sourceId: 'pbc', dimension: '财政信用', unit: '亿元', frequency: '月',
  adjustment: '未注明', annualized: false, validFrom: null, level: 'A',
} as const
const loans = [
  ['rmb', '各项人民币贷款'], ['households', '住户中长期贷款'], ['enterprise', '企事业单位中长期贷款'],
]

export const pbcIndicators: Indicator[] = [
  { ...base, family: 'CN-AFRE', id: 'cn.afre.stock.yoy', name: '社会融资规模存量增速',
    change: '同比', unit: '%', basis: '月末存量同比', level: 'S' },
  { ...base, family: 'CN-AFRE-FLOW', id: 'cn.afre.monthly', name: '社会融资规模增量',
    change: '当月增量', basis: '当月增量，禁止填入累计值', level: 'S' },
  { ...base, family: 'CN-AFRE-FLOW', id: 'cn.afre.government', name: '社融政府债券融资',
    change: '当月增量', basis: '政府债券当月净融资' },
  ...loans.flatMap(([key, name]) => [
    { ...base, family: 'CN-LOAN-STOCK', id: 'cn.loans.' + key + '.stock', name: name + '余额',
      change: '期末存量', basis: '金融机构人民币信贷收支表，' + name + '月末余额' },
    { ...base, family: 'CN-LOANS', id: 'cn.loans.' + key, name: name + '新增',
      change: '当月增量', basis: '金融统计数据报告，' + name + '明确列示的单月增减额',
      level: key === 'rmb' ? 'S' as const : 'A' as const },
  ]),
]
