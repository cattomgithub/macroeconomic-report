import { sources } from '../data/dictionary.ts'
import type { Indicator } from '../data/types.ts'
import { catalog } from './catalog.ts'
import { definitions } from './derived.ts'
import { displayBasis } from './releaseBasis.ts'

export const economies = ['美国', '中国', '欧元区', '日本'] as const
export const dimensions = ['增长景气', '通胀', '就业与消费', '货币流动性', '财政信用', '外部贸易'] as const

type Row = {
  id: string
  line: number | null
  economy: string
  dimension: string
  name: string
  frequency: string
  unit: string
  basis: string
  source: string
  level: Indicator['level']
  status: '已验证' | '待同步'
  note: string
  connected: boolean
}

// The research inventory is broader than the runtime dictionary. A candidate
// source or a successful offline replay alone never counts as a live connection.
export type Coverage = Row & { kind: 'direct' | 'derived' }

type Candidate = Pick<Row, 'source' | 'status' | 'note' | 'connected'>
const pending = (source: string, note: string): Candidate => ({ source, note, status: '待同步', connected: false })
const verified = (source: string, note: string, connected = false): Candidate =>
  ({ source, note, status: '已验证', connected })

function group(economy: string, dimension: string) {
  return (line: number | null, id: string, name: string, frequency: string, unit: string,
    basis: string, candidate: string | Candidate, level: Row['level'] = 'A'): Row => ({
    line, id, economy, dimension, name, frequency, unit, basis, level,
    ...(typeof candidate === 'string' ? pending(candidate, '待核原稿日期、取数方式和修订记录') : candidate),
  })
}

function sample(line: number, id: string, note: string) {
  const row = catalog.find(i => i.id === id)!
  const source = sources.find(s => s.id === row.sourceId)!
  return listed(line, id, verified(source.name, note))
}

function listed(line: number | null, id: string, candidate: Candidate,
  section?: ReturnType<typeof group>, label?: string) {
  const row = catalog.find(i => i.id === id)!
  const add = section ?? group(row.economy, row.dimension)
  return add(line, id, label ?? row.name, row.frequency, row.unit, displayBasis(row), candidate, row.level)
}

function calculation(section: ReturnType<typeof group>, line: number | null, id: string, name: string,
  frequency: string, candidate: Candidate, level: Row['level'] = 'A') {
  const { unit, formula } = definitions[id]
  return section(line, id, name, frequency, unit, formula, candidate, level)
}

const [growth, prices, labor, money, fiscal, trade] = dimensions
const usGrowth = group('美国', growth)
const usPrices = group('美国', prices)
const usLabor = group('美国', labor)
const usMoney = group('美国', money)
const usFiscal = group('美国', fiscal)
const usTrade = group('美国', trade)
const bls = pending('BLS', '直连受阻，待核定日原稿和自动取数')
const nfpNote = '2026 年 3 月 BLS 原版 PDF 摘要表 A、B 已核，归档直连受阻'
const cpiNote = '定日原稿已核，直连受阻，支持导入已核文本'

const usa: Row[] = [
  ...['us.gdp.annualized', 'us.gdp.pce', 'us.gdp.equipment', 'us.gdp.net_exports']
    .map(id => listed(11, id, verified('BEA', '2024 年一季度起共 11 季、32 版，2025 年三季度为初估与更新两版', true), usGrowth)),
  listed(12, 'us.gdpnow', verified('亚特兰大联储', '12 个目标季度，按模型更新日留版，独立于官方 GDP 及调查共识', true), usGrowth),
  ...['us.pce.yoy', 'us.pce.mom', 'us.core_pce.yoy', 'us.core_pce.mom']
    .map(id => listed(14, id, verified('BEA', '按新闻稿统计月及季调口径核对', true), usPrices)),
  ...['us.cpi.mom', 'us.cpi.yoy', 'us.core_cpi.mom', 'us.core_cpi.yoy'].map(id => sample(15, id, cpiNote)),
  usPrices(16, 'us.ppi.yoy', '最终需求 PPI', '月', '%', '未季调同比', bls),
  sample(17, 'us.payrolls.private', nfpNote),
  sample(17, 'us.payrolls.change', '首发和前两月修订已核，直连受阻'),
  sample(18, 'us.unemployment', nfpNote),
  sample(18, 'us.participation', nfpNote),
  sample(18, 'us.hourly_earnings', nfpNote),
  ...['us.claims.initial', 'us.claims.continuing']
    .map(id => listed(19, id, verified('美国劳工部 ETA', '统计周分别入库，保留前周修订。停发七周优先采用复发周报附表，现行表作对照', true), usLabor)),
  usLabor(20, 'us.jolts.openings', 'JOLTS 职位空缺', '月', '千人', '季调，月末空缺数', bls),
  listed(20, 'us.retail.control', verified('美国普查局', '项目按 MARTS 同版季调分项交叉加总后计算环比', true), usLabor),
  ...['us.ffr.lower', 'us.ffr.upper'].map(id =>
    listed(21, id, verified('FOMC', '声明和实施说明核对上下限，决议日与执行日分列', true), usMoney)),
  usMoney(21, 'us.sep.dots', '联邦基金利率点阵图', '季', '%', '逐预测年和长期利率分布', 'FOMC SEP'),
  usGrowth(13, 'us.sep.gdp', 'SEP 增长预测', '季', '%', '实际 GDP，四季度同比中值，按预测年度留版', 'FOMC SEP'),
  usPrices(13, 'us.sep.inflation', 'SEP 通胀预测', '季', '%', 'PCE，四季度同比中值，按预测年度留版', 'FOMC SEP'),
  listed(22, 'us.fed.assets', verified('美联储', 'H.4.1 表 5 周三时点余额，已换算为亿美元', true)),
  listed(22, 'us.tga', verified('美联储', 'H.4.1 表 5 续表，与总资产同日，不用周均值', true)),
  listed(22, 'us.onrrp', verified('纽约联储', '取隔夜逆回购中标额，排除其他期限和小额演习', true)),
  listed(23, 'us.budget.deficit', verified('美国财政部 Fiscal Data', 'MTS 表 1，核对连续 12 个月及财年累计', true), usFiscal),
  usFiscal(23, 'us.treasury.issuance', '国债发行节奏', '季', '十亿美元', '再融资公告的预计净借款额', '美国财政部'),
  usFiscal(24, 'us.housing.starts', '新屋开工', '月', '千套', '季调折年水平', '美国普查局'),
  ...['us.trade.exports', 'us.trade.imports', 'us.trade.balance']
    .map(id => listed(null, id, verified('美国普查局、BEA', '国际收支口径，按同期工作簿核对', true), usTrade)),
]

const cnGrowth = group('中国', growth)
const cnPrices = group('中国', prices)
const cnLabor = group('中国', labor)
const cnMoney = group('中国', money)
const cnFiscal = group('中国', fiscal)
const cnTrade = group('中国', trade)
const nbs = pending('国家统计局', '待核定日原稿和自动读取条件')
const pbc = pending('中国人民银行', '待核发布时间和自动读取条件')
const customs = '海关总署'

const china: Row[] = [
  ...['cn.gdp.yoy', 'cn.gdp.qoq']
    .map(id => listed(32, id, verified('国家统计局', '核对 11 个季度，2025-Q4 季调环比保留初报和后期表列修订', true), cnGrowth)),
  cnGrowth(32, 'cn.gdp.target', '年度增长目标', '年', '%', '政府工作报告原目标或区间', '国务院'),
  cnGrowth(32, 'cn.gdp.nominal.yoy', '名义 GDP', '季', '%', '现价，当季同比', nbs),
  cnGrowth(32, 'cn.gdp.price_gap', '名义与实际增长差', '季', '百分点', '名义同比减实际同比',
    pending('同季 GDP', '待核两种增速的同版数据'), 'B'),
  ...['cn.pmi.manufacturing', 'cn.pmi.nonmanufacturing', 'cn.pmi.output', 'cn.pmi.orders', 'cn.pmi.output_prices']
    .map(id => listed(33, id, verified('国家统计局', '2024 年 1 月至 2026 年 11 月，年末历史摘表和当期发布分开', true), cnGrowth)),
  calculation(cnGrowth, 33, 'cn.pmi.output_orders', '制造业产需差', '月',
    verified('国家统计局同一原稿', '11 月生产指数与新订单指数之差 1.1 个指数点'), 'B'),
  listed(34, 'cn.industrial_output', verified('国家统计局', '当月同比，跳过 1 至 2 月合并数', true), cnGrowth),
  listed(38, 'cn.retail.yoy', verified('国家统计局', '当月名义增速，与累计增速分开', true), cnLabor),
  listed(null, 'cn.unemployment', verified('国家统计局', '全国当月调查失业率，区别于城市分组', true), cnLabor),
  ...['cn.investment.total', 'cn.investment.manufacturing', 'cn.investment.real_estate', 'cn.investment.infrastructure_broad']
    .map(id => listed(35, id, verified('国家统计局', '年内累计同比，含电热气水的基建仅核 2026 年起', true), cnGrowth)),
  listed(35, 'cn.investment.infrastructure', verified('国家统计局', '22 期明确剔除电热气水，不与宽口径合并', true), cnGrowth),
  ...['cn.housing.area', 'cn.housing.sales']
    .map(id => listed(36, id, verified('国家统计局', '分别保留面积与金额，均为年初累计', true), cnFiscal)),
  ...['cn.housing.new', 'cn.housing.used'].map(id =>
    listed(36, id, verified('国家统计局', '70 个城市独立存放，上月为 100，未计算全国均值', true), cnFiscal)),
  ...['cn.cpi.yoy', 'cn.core_cpi.yoy', 'cn.ppi.yoy']
    .map(id => listed(37, id, verified('国家统计局', '2024 年起 35 期，2026 年 1 月换基前后分段', true), cnPrices)),
  calculation(cnPrices, 37, 'cn.ppi_cpi', 'PPI 与 CPI 剪刀差', '月',
    verified('国家统计局同月价格指数', '3 月原稿复算为 −0.5 个百分点')),
  listed(41, 'cn.afre.ytd', verified('中国人民银行', '自 2024 年起共 11 个季末累计，独立于单月增量', true)),
  ...['cn.afre.stock', 'cn.afre.stock.yoy', 'cn.afre.monthly', 'cn.afre.government']
    .map(id => listed(41, id, verified('中国人民银行', '金融统计稿、年度存量表及增量表。10 期存量差异另列', true), cnFiscal)),
  ...['cn.loans.rmb', 'cn.loans.households', 'cn.loans.enterprise']
    .map(id => listed(42, id, verified('中国人民银行', '2024–2026 年各 1 月明示值，2025 年核对两份转载。其余月份累计差分估算单列', true), cnFiscal)),
  ...['cn.loans.rmb.stock', 'cn.loans.households.stock', 'cn.loans.enterprise.stock']
    .map(id => listed(42, id, verified('中国人民银行', '信贷表的 35 个月末余额，不用于替代单月新增', true), cnFiscal)),
  ...['cn.m1.yoy', 'cn.m2.yoy']
    .map(id => listed(39, id, verified('中国人民银行', 'M1 按新口径自 2025 年起 23 期，M2 自 2024 年起 35 期。2025 年 1 月核对政府转载', true), cnMoney)),
  calculation(cnMoney, 39, 'cn.m1_m2', 'M1 与 M2 剪刀差', '月',
    verified('中国人民银行同月货币数据', '3 月原稿复算为 −3.4 个百分点')),
  ...['cn.lpr.1y','cn.lpr.5y'].map(id =>
    listed(40, id, verified('全国银行间同业拆借中心，经人民银行', '2024 年 1 月至 2026 年 12 月，两个期限独立读取', true), cnMoney)),
  listed(40, 'cn.repo.7d', verified('中国人民银行', '旧固定利率历史，仅限原稿明示的 7 天期', true), cnMoney),
  listed(40, 'cn.repo.overnight', verified('中国人民银行', '2026 年 11 月 2 日起的隔夜利率，与 7 天期分列', true), cnMoney),
  listed(40, 'cn.rrr', verified('中国人民银行', '同日按不同适用机构分开，不合并调整幅度', true), cnMoney),
  cnMoney(40, 'cn.bank.nim', '商业银行净息差', '季', '%', '商业银行汇总，统一年化口径', '金融监管总局'),
  cnFiscal(43, 'cn.debt.special', '新增专项债发行进度', '月', '%', '累计发行额占年度新增限额', '财政部'),
  cnFiscal(43, 'cn.debt.central', '国债发行进度', '月', '亿元', '年初累计发行额，区分特别国债', '财政部'),
  cnFiscal(43, 'cn.budget.revenue', '财政收入', '月', '亿元', '全国一般公共预算累计收入', '财政部'),
  cnFiscal(43, 'cn.budget.spending', '财政支出', '月', '亿元', '全国一般公共预算累计支出', '财政部'),
  cnFiscal(43, 'cn.land.revenue', '土地出让收入', '月', '亿元', '地方政府性基金中的国有土地使用权出让收入', '财政部'),
  cnFiscal(43, 'cn.budget.deficit', '财政赤字', '年', '亿元', '全国一般公共预算决算，另列预算目标', '财政部'),
  ...['cn.exports.yoy', 'cn.imports.yoy']
    .map(id => listed(44, id, verified('中国海关总署，经商务部', '当月美元金额同比，合并期与分伙伴累计数不代替单月', true), cnTrade)),
  ...[['us', '美国'], ['eu', '欧盟'], ['asean', '东盟']].map(([id, region]) =>
    cnTrade(44, 'cn.exports.' + id, '对' + region + '出口', '月', '%', '美元金额当月同比，按伙伴范围', customs)),
]

const eaGrowth = group('欧元区', growth)
const eaPrices = group('欧元区', prices)
const eaLabor = group('欧元区', labor)
const eaMoney = group('欧元区', money)
const eaFiscal = group('欧元区', fiscal)
const eaTrade = group('欧元区', trade)
const eurostat = verified('Eurostat', '已取现行序列，不能据此还原初值', true)

const europe: Row[] = [
  ...[['ea', '欧元区'], ['de', '德国'], ['fr', '法国']].map(([id, name]) =>
    listed(52, id + '.gdp.qoq', eurostat, eaGrowth, name + '实际 GDP')),
  listed(52, 'de.manufacturing', verified('Eurostat', 'NACE C，现行版', true), eaGrowth),
  listed(54, 'ea.hicp.yoy', verified('Eurostat', 'EA 快报与正式稿逐月核对，另存固定 EA21 旧版', true)),
  ...['ea.core_hicp.yoy', 'ea.hicp.energy', 'ea.hicp.services']
    .map(id => listed(54, id, verified('Eurostat', 'EA 快报、首次月报及现值，另存固定 EA21 旧版', true), eaPrices)),
  listed(55, 'ea.wages', verified('ECB INW', '含、剔除一次性支付分别核对，区别于前瞻工资跟踪值', true), eaLabor),
  ...['ea.unemployment', 'ea.retail', 'ea.confidence']
    .map(id => listed(56, id, verified('Eurostat', '校验 EA21、季调方式与单位', true), eaLabor)),
  ...['ea.dfr', 'ea.mro'].map(id =>
    listed(57, id, verified('ECB', '同一会议决议和生效日，维持不变时核对历史利率表', true), eaMoney)),
  calculation(eaMoney, 57, 'ea.mro_dfr', '主要再融资与存款便利利差', '会议',
    verified('ECB 两项政策利率', '同版同生效日复算，未预设固定差值'), 'B'),
  eaGrowth(53, 'ea.projection.gdp', '欧央行增长预测', '季', '%', '实际 GDP 年增长率，按预测年度留版', 'ECB'),
  ...['de.bond.10y', 'fr.bond.10y'].map(id =>
    listed(58, id, verified('Sveriges Riksbank', 'SWEA 第 100 组，按瑞典银行营业日逐国核对，未提供精确估值时刻', true), eaFiscal)),
  listed(58, 'it.bond.10y', verified('Banca d’Italia', 'BMK0200 按 MTS Italy 交易日核对，4 日缺报价，未提供精确估值时刻', true), eaFiscal),
  calculation(eaFiscal, 58, 'it.de.10y', '意德 10 年利差', '日',
    verified('Banca d’Italia、Sveriges Riksbank，项目计算', '同一交易日，取双方较晚可知时刻，仅供历史对照')),
  calculation(eaFiscal, 58, 'fr.de.10y', '法德 10 年利差', '日',
    verified('Sveriges Riksbank，项目计算', '同一交易日和同版输入，缺一侧停算')),
  ...[['ea', '欧元区'], ['de', '德国'], ['fr', '法国']].map(([id, name]) =>
    eaFiscal(59, id + '.budget.deficit', name + '财政赤字', '季', '占 GDP %', '一般政府净借款，注明赤字符号', 'Eurostat')),
  ...['ea.trade.exports', 'ea.trade.imports', 'ea.trade.balance']
    .map(id => listed(null, id, verified('Eurostat', 'EA21 区外商品贸易，季调及工作日调整', true), eaTrade)),
  group('英国', money)(60, 'gb.bank_rate', '英格兰银行政策利率', '会议', '%', 'Bank Rate，按生效日', 'BoE'),
  group('英国', prices)(60, 'gb.cpi.services', '服务业 CPI', '月', '%', '服务价格同比，区分 CPIH', 'ONS'),
  group('英国', labor)(60, 'gb.wages', '常规薪资', '月', '%', '不含奖金，三个月平均周薪同比', 'ONS'),
]

const jpGrowth = group('日本', growth)
const jpPrices = group('日本', prices)
const jpLabor = group('日本', labor)
const jpMoney = group('日本', money)
const jpFiscal = group('日本', fiscal)
const jpTrade = group('日本', trade)
const boj = '日本银行'
const esri = '日本内阁府 ESRI'
const japan: Row[] = [
  ...['qoq', 'annualized', 'domestic', 'external', 'consumption', 'investment'].map(field =>
    listed(68, 'jp.gdp.' + field, verified(esri, '11 季 23 版，2025 年三季度二报起按 2020 年基准，跨基准停算', true), jpGrowth)),
  jpGrowth(70, 'jp.tankan.manufacturing', '短观大型制造业', '季', '点', '业况判断 DI，当期与预测分列', boj),
  jpGrowth(70, 'jp.tankan.services', '短观大型非制造业', '季', '点', '业况判断 DI，当期与预测分列', boj),
  jpGrowth(70, 'jp.tankan.capex', '短观资本开支计划', '季', '%', '按财年、企业规模和调查轮次记录同比', boj),
  ...['jp.tokyo.cpi', 'jp.tokyo.core_cpi']
    .map(id => listed(71, id, verified('日本总务省统计局', 'e-Stat 东京区部表，区分速報与后续版本', true), jpPrices)),
  ...['jp.core_cpi', 'jp.core_core_cpi', 'jp.cpi.services', 'jp.cpi.energy']
    .map(id => listed(72, id, verified('日本总务省统计局', 'e-Stat 全国表，2025 年基期', true), jpPrices)),
  ...['jp.wages.nominal', 'jp.wages.real']
    .map(id => listed(73, id, verified('日本厚生劳动省', '34 期初报及确报分版，5 人以上单位', true), jpLabor)),
  jpLabor(74, 'jp.shunto', '春斗谈判涨幅', '年内多轮', '%', '区分加薪总幅与基本工资及汇总轮次', '日本劳动组合总联合会'),
  listed(null, 'jp.spending', verified('日本总务省统计局', 'e-Stat 家计调查长期表 1-1，实际消费支出', true), jpLabor),
  listed(75, 'jp.policy_rate', verified(boj, '会议公布的无担保隔夜拆借利率目标附近水平', true), jpMoney),
  jpMoney(76, 'jp.bond_purchases', '日银国债购买', '月', '亿日元', '区分计划削减和实际买入面额', boj),
  jpMoney(76, 'jp.etf_sales', '日银 ETF 出售', '月', '亿日元', '区分出售计划与已实现处置，统一账面口径', boj),
  jpGrowth(69, 'jp.projection.gdp', '日银增长预测', '季', '%', '实际 GDP 财年增长率，按预测财年留版', boj),
  ...['jp.jgb.10y', 'jp.jgb.30y'].map(id =>
    listed(77, id, verified('日本财务省', '按日本当地交易日，报价日与可得日分开', true), jpFiscal)),
  jpFiscal(78, 'jp.budget.deficit', '财政赤字', '年', '亿日元', '中央政府一般会计财政收支，区分财年和日历年', '日本财务省'),
  ...['jp.trade.balance', 'jp.exports.yoy', 'jp.imports.yoy']
    .map(id => listed(79, id, verified('日本财务省海关', '35 个月，保留初报、各阶段详报和年度确定版，个别中间版本缺失', true), jpTrade)),
]

const lead = group('全球', '全球先行')
const rates = group('全球', '利率与信用')
const fx = group('全球', '外汇')
const equity = group('全球', '权益')
const indexSource = verified('同花顺金融数据 API', '2026 年 1 月 5 日至 12 月 25 日本机 238 个交易日，仅最后 5 日另经 Wind 两位小数核对', true)
const ust = verified('美国财政部', '2024 年至本次核验共 745 日，其中 2026 年 4 月与 XML 交叉核对', true)
const ecb = verified('ECB', '日参考汇率实测，不能代表事件后分钟行情', true)
const korea = '韩国关税厅'

const global: Row[] = [
  lead(85, 'kr.exports', '韩国全月出口', '月', '%', '美元金额同比', korea),
  lead(85, 'kr.exports.10d', '韩国前 10 日出口', '月内', '%', '当月 1 至 10 日同比，另记工作日', korea),
  lead(85, 'kr.exports.20d', '韩国前 20 日出口', '月内', '%', '当月 1 至 20 日同比，另记工作日', korea),
  lead(85, 'kr.exports.chips', '韩国半导体出口', '月', '%', '全月美元金额同比', korea),
  lead(85, 'kr.exports.chips.10d', '韩国前 10 日半导体出口', '月内', '%', '半导体分项同期同比', korea),
  lead(85, 'kr.exports.chips.20d', '韩国前 20 日半导体出口', '月内', '%', '半导体分项同期同比', korea),
  lead(86, 'in.gdp.yoy', '印度实际 GDP', '季', '%', '不变价同比，按印度财年映射自然季度', '印度统计和计划实施部'),
  lead(87, 'tw.export_orders', '台湾外销订单', '月', '%', '美元金额同比，区别于已出口货物', '经济部门统计处'),
  lead(88, 'policy.tariffs', '关税变更', '事件', '百分点', '分经济体和商品编码，记录公布与生效日',
    pending('各国海关、财政部门', '待建税目映射，区分从量税与从价税')),
  listed(94, 'us.ust.2y', ust, rates),
  listed(94, 'us.ust.10y', ust, rates),
  listed(94, 'us.tips.10y', ust, rates),
  calculation(rates, 94, 'us.ust.10y_2y', '美债收益率曲线斜率', '日',
    verified('美国财政部', '4 月 10 日同日名义收益率复算为 50 bp'), 'B'),
  calculation(rates, null, 'us.breakeven.10y', '10 年期通胀补偿', '日',
    verified('美国财政部', '4 月 10 日名义和实际收益率复算为 236 bp'), 'B'),
  calculation(rates, 95, 'us.jp.10y', '美日 10 年利差', '日',
    verified('美国财政部、日本财务省', '4 月 10 日同日报价复算为 187.1 bp，两地收盘时刻不同')),
  calculation(rates, 22, 'us.net_liquidity', '美元净流动性代理', '周',
    verified('美联储、纽约联储', '按 4 月 8 日三项输入复算，代理值不等于银行准备金')),
  listed(96, 'fx.eurusd', ecb, fx),
  listed(null, 'fx.eurjpy', ecb, fx),
  calculation(fx, 96, 'fx.usdjpy', 'USD/JPY', '日',
    verified('ECB 同日参考汇率', '4 月 10 日交叉计算，约 159.1922 日元兑 1 美元'), 'B'),
  ...['equity.csi300','equity.sse'].map(id => listed(null, id, indexSource, equity)),
]

// Computed rows have no independent upstream connection. Keep them out of both
// sides of the direct coverage ratio, including when verified on real values.
const derived = new Set([
  ...Object.keys(definitions), 'cn.gdp.price_gap',
])

export const coverage: Coverage[] = [...usa, ...china, ...europe, ...japan, ...global].map(row => ({
  ...row, kind: derived.has(row.id) ? 'derived' : 'direct',
}))

const marketDimensions = new Set(['利率与信用', '外汇', '权益', '财政信用'])
export function isMarket(row: Coverage) {
  return row.frequency === '日' && marketDimensions.has(row.dimension)
}

export function summarize(rows: Coverage[]) {
  const count = (status: Coverage['status']) => rows.filter(r => r.status === status).length
  return {
    total: rows.length, direct: rows.filter(r => r.kind === 'direct').length,
    connected: rows.filter(r => r.connected).length,
    verified: count('已验证'), pending: count('待同步'),
    // Preserve the existing API shape for clients of /api/coverage.
    missing: 0, restricted: 0,
  }
}

export const matrix = economies.flatMap(economy => dimensions.map(dimension => ({
  economy, dimension, ...summarize(coverage.filter(r => r.economy === economy && r.dimension === dimension)),
})))
