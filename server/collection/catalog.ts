import type { DatabaseSync } from 'node:sqlite'
import { indicators, sources } from '../data/dictionary.ts'
import { registerDictionary } from '../data/store.ts'
import type { Indicator, Source } from '../data/types.ts'
import { beaIndicators, beaSources } from './beaCatalog.ts'
import { blsIndicators } from './blsCatalog.ts'
import { nbsIndicators } from './nbsCatalog.ts'
import { housingIndicators } from './housing.ts'
import { policyCnIndicators } from './policyCn.ts'
import { euIndicators } from './euCatalog.ts'
import { wageSource, wageSeries } from './euWages.ts'
import { tradeIndicators, tradeSources } from './trade.ts'
import { pbcIndicators } from './pbcCatalog.ts'
import { japanIndicators, japanSources } from './japanCatalog.ts'
import { claimsIndicators, claimsSources } from './claims.ts'
import { gdpNowIndicators, gdpNowSources } from './gdpNow.ts'
import { jpHouseholdIndicators, jpHouseholdSources } from './jpHousehold.ts'
import { retailIndicators, retailSources } from './retail.ts'
import { usBudgetIndicators, usBudgetSource } from './usBudget.ts'
import { italyBondIndicators, italyBondSource } from './euBondsItaly.ts'
import { euBondIndicators, euBondSource } from './euBonds.ts'
import { policyRateIndicators, policyRateSources } from './policyRates.ts'
import { jpGdpIndicators } from './jpGdp.ts'
import { fuyaoSource, indexIndicators } from './commercial/indices.ts'

const additionalSources: Source[] = [
  fuyaoSource,
  usBudgetSource, ...policyRateSources, euBondSource, italyBondSource, ...beaSources, ...japanSources, ...claimsSources, ...tradeSources, ...retailSources,
  ...gdpNowSources, ...jpHouseholdSources, wageSource,
  { id: 'ust', name: 'U.S. Department of the Treasury', usage: '美国财政部名义与实际收益率日表，引用交易日及期限，不能推断盘中反应。' },
  { id: 'ecb', name: 'European Central Bank', usage: '欧洲央行欧元参考汇率，仅作信息参考。交叉汇率由本项目计算。' },
  { id: 'fed', name: 'Federal Reserve', usage: '美联储 H.4.1 表 5 周三时点，项目将百万美元换算为亿美元。' },
  { id: 'nyfed', name: 'Federal Reserve Bank of New York',
    usage: '© 2026 Federal Reserve Bank of New York. Content from the New York Fed subject to the Terms of Use at newyorkfed.org. 本项目自行换算单位及计算衍生值。' },
  { id: 'mof-jp', name: '日本财务省', usage: '取日本财务省日债利率表，按当地交易日引用，本项目摘编。' },
  { id: 'metals', name: '金属行情待选', usage: '合约、定盘时刻和留存授权待确认。' },
]

const yieldRate = {
  economy: '美国', frequency: '日', unit: '%', dimension: '跨资产', change: '年收益率',
  sourceId: 'ust', adjustment: '不适用', annualized: false, validFrom: null, level: 'B',
} as const
const cn = {
  economy: '中国', frequency: '月', unit: '%', dimension: '通胀', change: '同比',
  sourceId: 'nbs', adjustment: '未注明', annualized: false, validFrom: null, level: 'S',
} as const
const balance = {
  ...yieldRate, dimension: '货币流动性', unit: '亿美元', change: '余额', frequency: '周',
} as const
const metals = { ...yieldRate, economy: '全球', sourceId: 'metals', change: '价格' }

export const additionalIndicators: Indicator[] = [
  ...indexIndicators,
  ...usBudgetIndicators, ...policyRateIndicators, ...euBondIndicators, ...italyBondIndicators, ...jpGdpIndicators,
  ...beaIndicators, ...blsIndicators, ...nbsIndicators, ...euIndicators, ...tradeIndicators,
  ...pbcIndicators, ...japanIndicators, ...claimsIndicators, ...retailIndicators,
  ...gdpNowIndicators, ...jpHouseholdIndicators,
  ...housingIndicators, ...policyCnIndicators, wageSeries,
  { ...yieldRate, id: 'us.ust.2y', family: 'US-UST', name: '2 年期美债', basis: '名义平价收益率，2 年' },
  { ...yieldRate, id: 'us.ust.10y', family: 'US-UST', name: '10 年期美债', basis: '名义平价收益率，10 年' },
  { ...yieldRate, id: 'us.tips.10y', family: 'US-TIPS', name: '10 年期 TIPS', basis: '实际平价收益率，10 年' },
  ...['USD', 'JPY'].map(code => ({
    ...yieldRate, id: 'fx.eur' + code.toLowerCase(), family: 'ECB-FX', economy: '全球',
    sourceId: 'ecb', name: 'EUR/' + code, unit: code + '/EUR', change: '参考汇率',
    basis: '欧洲央行每日参考汇率，每欧元折合' + (code === 'USD' ? '美元' : '日元'),
  })),
  ...[['ea', '欧元区', 'EA21'], ['de', '德国', 'DE'], ['fr', '法国', 'FR']].map(([code, economy, geo]) => ({
    ...cn, id: code + '.gdp.qoq', name: '实际 GDP', family: 'EU-GDP', economy, dimension: '增长景气',
    sourceId: 'eurostat', frequency: '季', change: '环比', adjustment: '季调及日历调整',
    basis: geo + ' 链式物量环比，非折年', level: 'A' as const,
  })),
  { ...cn, family: 'CN-CPI', id: 'cn.cpi.yoy', name: '全国居民消费价格', basis: '全国 CPI 当月同比' },
  { ...cn, family: 'CN-PPI', id: 'cn.ppi.yoy', name: '工业生产者出厂价格', basis: '全国 PPI 当月出厂价格同比' },
  { ...cn, family: 'CN-MONEY', id: 'cn.m1.yoy', name: '狭义货币 M1', sourceId: 'pbc', dimension: '货币流动性',
    basis: '月末余额可比口径同比，含个人活期存款及非银行支付机构客户备付金', validFrom: '2025-01-01' },
  { ...cn, family: 'CN-MONEY', id: 'cn.m2.yoy', name: '广义货币 M2', sourceId: 'pbc', dimension: '货币流动性',
    basis: '月末余额同比' },
  ...[10, 30].map(years => ({
    ...yieldRate, id: 'jp.jgb.' + years + 'y', family: 'JP-JGB', name: years + ' 年期日债', economy: '日本',
    sourceId: 'mof-jp', basis: years + ' 年期名义收益率，半年复利',
  })),
  { ...balance, id: 'us.fed.assets', family: 'US-FED', name: '美联储总资产', sourceId: 'fed', basis: '周三时点余额' },
  { ...balance, id: 'us.tga', family: 'US-TGA', name: '财政部一般账户', sourceId: 'fed', basis: '周三时点余额' },
  { ...balance, id: 'us.onrrp', family: 'US-RRP', name: '隔夜逆回购', sourceId: 'nyfed', basis: '当日隔夜操作中标额', frequency: '日' },
  // Definitions for alignment tests and future sources. No synthetic market data is seeded.
  { ...metals, id: 'metals.copper', family: 'COPPER', name: '铜', unit: '美元/吨', basis: '同日同一估值时点' },
  { ...metals, id: 'metals.gold', family: 'GOLD', name: '黄金', unit: '美元/金衡盎司', basis: '同日同一估值时点' },
]

export const catalog = [...indicators, ...additionalIndicators]
const monthlyStarts = new Map(catalog.filter(i=>i.frequency === '月' && i.validFrom)
  .map(i=>[i.id, i.validFrom!.slice(0,7)]))
// The old activity bulletin only reported investment excluding utilities.
monthlyStarts.set('cn.investment.infrastructure_broad', '2026-01')

export function appliesInMonth(id: string, period: string) {
  return period >= (monthlyStarts.get(id) ?? '')
}

export function initializeCatalog(db: DatabaseSync) {
  registerDictionary(db, [...sources, ...additionalSources], catalog)
}
