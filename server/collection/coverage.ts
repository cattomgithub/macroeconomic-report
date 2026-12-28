import { sources } from '../data/dictionary.ts'
import type { Indicator } from '../data/types.ts'
import { catalog } from './catalog.ts'
import { definitions } from './derived.ts'
import { displayBasis } from './releaseBasis.ts'
import { details as windChecks } from './commercial/windCatalog.ts'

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
  status: '已验证' | '待同步' | '来源缺失' | '权限受限'
  note: string
  connected: boolean
}

// The research inventory is broader than the runtime dictionary. A candidate
// source or a successful offline replay alone never counts as a live connection.
export type Coverage = Row & { kind: 'direct' | 'derived' }

type Candidate = Pick<Row, 'source' | 'status' | 'note' | 'connected'>
const pending = (source: string, note: string): Candidate => ({ source, note, status: '待同步', connected: false })
const licensed = (source: string, note = '自动采集与历史留存权限待核'): Candidate =>
  ({ source, note, status: '权限受限', connected: false })
const missing = (note: string): Candidate => ({ source: '待选', note, status: '来源缺失', connected: false })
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
const ism = licensed('ISM', '2026 年 2、3 月原稿字段及 Wind 月末样本已核。供应商单位、版本及历史使用权限待核')
const bls = pending('BLS', '直连受阻，待核定日原稿和自动取数')
const nfpNote = '2026 年 3 月 BLS 原版 PDF 摘要表 A、B 已核，归档直连受阻'
const cpiNote = '定日原稿已核，直连受阻，支持导入已核文本'

const usa: Row[] = [
  ...['us.gdp.annualized', 'us.gdp.pce', 'us.gdp.equipment', 'us.gdp.net_exports']
    .map(id => listed(11, id, verified('BEA', '2024 年一季度起共 11 季、32 版，2025 年三季度为初估与更新两版', true), usGrowth)),
  ...[['manufacturing', '制造业'], ['services', '服务业']].flatMap(([sector, name]) => [
    usGrowth(12, 'us.ism.' + sector, 'ISM ' + name + ' PMI', '月', '点', '扩散指数，50 为分界', ism),
    usGrowth(12, 'us.ism.' + sector + '.orders', 'ISM ' + name + '新订单', '月', '点', '新订单扩散指数', ism, 'B'),
    usGrowth(12, 'us.ism.' + sector + '.jobs', 'ISM ' + name + '就业', '月', '点', '就业扩散指数', ism, 'B'),
    usGrowth(12, 'us.ism.' + sector + '.prices', 'ISM ' + name + '支付价格', '月', '点', '支付价格扩散指数', ism, 'B'),
  ]),
  listed(13, 'us.gdpnow', verified('亚特兰大联储', '12 个目标季度，按模型更新日留版，独立于官方 GDP 及调查共识', true), usGrowth),
  ...['us.pce.yoy', 'us.pce.mom', 'us.core_pce.yoy', 'us.core_pce.mom']
    .map(id => listed(15, id, verified('BEA', '按新闻稿统计月及季调口径核对', true), usPrices)),
  ...['us.cpi.mom', 'us.cpi.yoy', 'us.core_cpi.mom', 'us.core_cpi.yoy'].map(id => sample(16, id, cpiNote)),
  usPrices(16, 'us.cpi.supercore', '剔除住房的核心服务 CPI', '月', '%', '季调环比，须先固定分项与权重',
    missing('未确定可复原的组合序列或权重')),
  usPrices(17, 'us.inflation.1y', '密歇根大学短期通胀预期', '月', '%', '未来一年，初值与终值', licensed('密歇根大学')),
  usPrices(17, 'us.inflation.5y', '密歇根大学长期通胀预期', '月', '%', '未来 5 至 10 年，初值与终值', licensed('密歇根大学')),
  usPrices(18, 'us.ppi.yoy', '最终需求 PPI', '月', '%', '未季调同比', bls),
  sample(19, 'us.payrolls.private', nfpNote),
  sample(19, 'us.payrolls.change', '首发和前两月修订已核，直连受阻'),
  sample(20, 'us.unemployment', nfpNote),
  sample(20, 'us.participation', nfpNote),
  sample(20, 'us.hourly_earnings', nfpNote),
  ...['us.claims.initial', 'us.claims.continuing']
    .map(id => listed(21, id, verified('美国劳工部 ETA', '统计周分别入库，保留前周修订。停发七周优先采用复发周报附表，现行表作对照', true), usLabor)),
  usLabor(22, 'us.jolts.openings', 'JOLTS 职位空缺', '月', '千人', '季调，月末空缺数', bls),
  listed(22, 'us.retail.control', verified('美国普查局', '项目按 MARTS 同版季调分项交叉加总后计算环比', true), usLabor),
  ...['us.ffr.lower', 'us.ffr.upper'].map(id =>
    listed(23, id, verified('FOMC', '声明和实施说明核对上下限，决议日与执行日分列', true), usMoney)),
  usMoney(23, 'us.sep.dots', '联邦基金利率点阵图', '季', '%', '逐预测年和长期利率分布', 'FOMC SEP'),
  usGrowth(14, 'us.sep.gdp', 'SEP 增长预测', '季', '%', '实际 GDP，四季度同比中值，按预测年度留版', 'FOMC SEP'),
  usPrices(14, 'us.sep.inflation', 'SEP 通胀预测', '季', '%', 'PCE，四季度同比中值，按预测年度留版', 'FOMC SEP'),
  listed(24, 'us.fed.assets', verified('美联储', 'H.4.1 表 5 周三时点余额，已换算为亿美元', true)),
  listed(24, 'us.tga', verified('美联储', 'H.4.1 表 5 续表，与总资产同日，不用周均值', true)),
  listed(24, 'us.onrrp', verified('纽约联储', '取隔夜逆回购中标额，排除其他期限和小额演习', true)),
  listed(25, 'us.budget.deficit', verified('美国财政部 Fiscal Data', 'MTS 表 1，核对连续 12 个月及财年累计', true), usFiscal),
  usFiscal(25, 'us.treasury.issuance', '国债发行节奏', '季', '十亿美元', '再融资公告的预计净借款额', '美国财政部'),
  usFiscal(26, 'us.mortgage.30y', '30 年固定按揭利率', '周', '%', 'PMMS 周均利率', licensed('Freddie Mac')),
  usFiscal(26, 'us.housing.existing', '成屋销售', '月', '万套', '季调折年水平', licensed('NAR')),
  usFiscal(26, 'us.housing.starts', '新屋开工', '月', '千套', '季调折年水平', '美国普查局'),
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
const sp = licensed('标普全球 PMI', '2026 年 2、3 月已核原稿字段及解禁时刻。自动读取和历史归档授权待核')
const customs = '海关总署'

const china: Row[] = [
  ...['cn.gdp.yoy', 'cn.gdp.qoq']
    .map(id => listed(34, id, verified('国家统计局', '核对 11 个季度，2025-Q4 季调环比保留初报和后期表列修订', true), cnGrowth)),
  cnGrowth(34, 'cn.gdp.target', '年度增长目标', '年', '%', '政府工作报告原目标或区间', '国务院'),
  cnGrowth(34, 'cn.gdp.nominal.yoy', '名义 GDP', '季', '%', '现价，当季同比', nbs),
  cnGrowth(34, 'cn.gdp.price_gap', '名义与实际增长差', '季', '百分点', '名义同比减实际同比',
    pending('同季 GDP', '待核两种增速的同版数据'), 'B'),
  ...['cn.pmi.manufacturing', 'cn.pmi.nonmanufacturing', 'cn.pmi.output', 'cn.pmi.orders', 'cn.pmi.output_prices']
    .map(id => listed(35, id, verified('国家统计局', '2024 年 1 月至 2026 年 11 月，年末历史摘表和当期发布分开', true), cnGrowth)),
  calculation(cnGrowth, 35, 'cn.pmi.output_orders', '制造业产需差', '月',
    verified('国家统计局同一原稿', '11 月生产指数与新订单指数之差 1.1 个指数点'), 'B'),
  cnGrowth(36, 'cn.ratingdog.manufacturing', 'RatingDog 制造业 PMI', '月', '点', '与官方系列分开，标注更名', sp),
  cnGrowth(36, 'cn.ratingdog.services', 'RatingDog 服务业 PMI', '月', '点', '与官方非制造业区分', sp),
  listed(37, 'cn.industrial_output', verified('国家统计局', '当月同比，跳过 1 至 2 月合并数', true), cnGrowth),
  listed(41, 'cn.retail.yoy', verified('国家统计局', '当月名义增速，与累计增速分开', true), cnLabor),
  listed(null, 'cn.unemployment', verified('国家统计局', '全国当月调查失业率，区别于城市分组', true), cnLabor),
  ...['cn.investment.total', 'cn.investment.manufacturing', 'cn.investment.real_estate', 'cn.investment.infrastructure_broad']
    .map(id => listed(38, id, verified('国家统计局', '年内累计同比，含电热气水的基建仅核 2026 年起', true), cnGrowth)),
  listed(38, 'cn.investment.infrastructure', verified('国家统计局', '22 期明确剔除电热气水，不与宽口径合并', true), cnGrowth),
  ...['cn.housing.area', 'cn.housing.sales']
    .map(id => listed(39, id, verified('国家统计局', '分别保留面积与金额，均为年初累计', true), cnFiscal)),
  ...['cn.housing.new', 'cn.housing.used'].map(id =>
    listed(39, id, verified('国家统计局', '70 个城市独立存放，上月为 100，未计算全国均值', true), cnFiscal)),
  ...['cn.cpi.yoy', 'cn.core_cpi.yoy', 'cn.ppi.yoy']
    .map(id => listed(40, id, verified('国家统计局', '2024 年起 35 期，2026 年 1 月换基前后分段', true), cnPrices)),
  calculation(cnPrices, 40, 'cn.ppi_cpi', 'PPI 与 CPI 剪刀差', '月',
    verified('国家统计局同月价格指数', '3 月原稿复算为 −0.5 个百分点')),
  listed(44, 'cn.afre.ytd', verified('中国人民银行', '自 2024 年起共 11 个季末累计，独立于单月增量', true)),
  ...['cn.afre.stock', 'cn.afre.stock.yoy', 'cn.afre.monthly', 'cn.afre.government']
    .map(id => listed(44, id, verified('中国人民银行', '金融统计稿、年度存量表及增量表。10 期存量差异另列', true), cnFiscal)),
  cnFiscal(44, 'cn.afre.private', '私人部门融资', '月', '亿元', '按融资主体归类',
    missing('扣除政府债仍含其他公共部门，需确定主体分类源')),
  ...['cn.loans.rmb', 'cn.loans.households', 'cn.loans.enterprise']
    .map(id => listed(45, id, verified('中国人民银行', '2024–2026 年各 1 月明示值，2025 年核对两份转载。其余月份累计差分估算单列', true), cnFiscal)),
  ...['cn.loans.rmb.stock', 'cn.loans.households.stock', 'cn.loans.enterprise.stock']
    .map(id => listed(45, id, verified('中国人民银行', '信贷表的 35 个月末余额，不用于替代单月新增', true), cnFiscal)),
  ...['cn.m1.yoy', 'cn.m2.yoy']
    .map(id => listed(42, id, verified('中国人民银行', 'M1 按新口径自 2025 年起 23 期，M2 自 2024 年起 35 期。2025 年 1 月核对政府转载', true), cnMoney)),
  calculation(cnMoney, 42, 'cn.m1_m2', 'M1 与 M2 剪刀差', '月',
    verified('中国人民银行同月货币数据', '3 月原稿复算为 −3.4 个百分点')),
  ...['cn.lpr.1y','cn.lpr.5y'].map(id =>
    listed(43, id, verified('全国银行间同业拆借中心，经人民银行', '2024 年 1 月至 2026 年 12 月，两个期限独立读取', true), cnMoney)),
  listed(43, 'cn.repo.7d', verified('中国人民银行', '旧固定利率历史，仅限原稿明示的 7 天期', true), cnMoney),
  listed(43, 'cn.repo.overnight', verified('中国人民银行', '2026 年 11 月 2 日起的隔夜利率，与 7 天期分列', true), cnMoney),
  listed(43, 'cn.rrr', verified('中国人民银行', '同日按不同适用机构分开，不合并调整幅度', true), cnMoney),
  cnMoney(43, 'cn.bank.nim', '商业银行净息差', '季', '%', '商业银行汇总，统一年化口径', '金融监管总局'),
  cnFiscal(46, 'cn.debt.special', '新增专项债发行进度', '月', '%', '累计发行额占年度新增限额', '财政部'),
  cnFiscal(46, 'cn.debt.central', '国债发行进度', '月', '亿元', '年初累计发行额，区分特别国债', '财政部'),
  cnFiscal(46, 'cn.budget.revenue', '财政收入', '月', '亿元', '全国一般公共预算累计收入', '财政部'),
  cnFiscal(46, 'cn.budget.spending', '财政支出', '月', '亿元', '全国一般公共预算累计支出', '财政部'),
  cnFiscal(46, 'cn.land.revenue', '土地出让收入', '月', '亿元', '地方政府性基金中的国有土地使用权出让收入', '财政部'),
  cnFiscal(46, 'cn.budget.deficit', '财政赤字', '年', '亿元', '全国一般公共预算决算，另列预算目标', '财政部'),
  ...['cn.exports.yoy', 'cn.imports.yoy']
    .map(id => listed(47, id, verified('中国海关总署，经商务部', '当月美元金额同比，合并期与分伙伴累计数不代替单月', true), cnTrade)),
  ...[['us', '美国'], ['eu', '欧盟'], ['asean', '东盟']].map(([id, region]) =>
    cnTrade(47, 'cn.exports.' + id, '对' + region + '出口', '月', '%', '美元金额当月同比，按伙伴范围', customs)),
  cnTrade(47, 'cn.exports.em', '对新兴市场出口', '月', '%', '美元金额当月同比',
    missing('需先确定国家清单并处理与东盟等分组的重叠')),
]

const eaGrowth = group('欧元区', growth)
const eaPrices = group('欧元区', prices)
const eaLabor = group('欧元区', labor)
const eaMoney = group('欧元区', money)
const eaFiscal = group('欧元区', fiscal)
const eaTrade = group('欧元区', trade)
const eurostat = verified('Eurostat', '已取现行序列，不能据此还原初值', true)

const europe: Row[] = [
  ...[['ea', '欧元区'], ['de', '德国'], ['fr', '法国']].flatMap(([id, name]) => [
    listed(55, id + '.gdp.qoq', eurostat, eaGrowth, name + '实际 GDP'),
    eaGrowth(57, id + '.pmi.manufacturing', name + '制造业 PMI', '月', '点', '初终值分开，2026 年 2 月署 HCOB、3 月署 S&P Global', sp),
    eaGrowth(57, id + '.pmi.services', name + '服务业 PMI', '月', '点', '初终值分开，2026 年 2 月署 HCOB、3 月署 S&P Global', sp),
  ]),
  listed(55, 'de.manufacturing', verified('Eurostat', 'NACE C，现行版', true), eaGrowth),
  eaGrowth(55, 'eu.south.services', '南欧服务业景气', '月', '点', '按成员国比较',
    missing('需明确国家范围、统一调查和加权方式')),
  eaGrowth(58, 'de.ifo', '德国 Ifo 商业景气', '月', '点', '总体商业景气指数，跟踪基期', licensed('ifo')),
  eaGrowth(58, 'de.zew', '德国 ZEW 经济景气', '月', '点', '经济预期调查差额', licensed('ZEW')),
  listed(59, 'ea.hicp.yoy', verified('Eurostat', 'EA 快报与正式稿逐月核对，另存固定 EA21 旧版', true)),
  ...['ea.core_hicp.yoy', 'ea.hicp.energy', 'ea.hicp.services']
    .map(id => listed(59, id, verified('Eurostat', 'EA 快报、首次月报及现值，另存固定 EA21 旧版', true), eaPrices)),
  listed(60, 'ea.wages', verified('ECB INW', '含、剔除一次性支付分别核对，区别于前瞻工资跟踪值', true), eaLabor),
  ...['ea.unemployment', 'ea.retail', 'ea.confidence']
    .map(id => listed(61, id, verified('Eurostat', '校验 EA21、季调方式与单位', true), eaLabor)),
  ...['ea.dfr', 'ea.mro'].map(id =>
    listed(62, id, verified('ECB', '同一会议决议和生效日，维持不变时核对历史利率表', true), eaMoney)),
  calculation(eaMoney, 62, 'ea.mro_dfr', '主要再融资与存款便利利差', '会议',
    verified('ECB 两项政策利率', '同版同生效日复算，未预设固定差值'), 'B'),
  eaGrowth(56, 'ea.projection.gdp', '欧央行增长预测', '季', '%', '实际 GDP 年增长率，按预测年度留版', 'ECB'),
  ...['de.bond.10y', 'fr.bond.10y'].map(id =>
    listed(63, id, verified('Sveriges Riksbank', 'SWEA 第 100 组，按瑞典银行营业日逐国核对，未提供精确估值时刻', true), eaFiscal)),
  listed(63, 'it.bond.10y', verified('Banca d’Italia', 'BMK0200 按 MTS Italy 交易日核对，4 日缺报价，未提供精确估值时刻', true), eaFiscal),
  calculation(eaFiscal, 63, 'it.de.10y', '意德 10 年利差', '日',
    verified('Banca d’Italia、Sveriges Riksbank，项目计算', '同一交易日，取双方较晚可知时刻，仅供历史对照')),
  calculation(eaFiscal, 63, 'fr.de.10y', '法德 10 年利差', '日',
    verified('Sveriges Riksbank，项目计算', '同一交易日和同版输入，缺一侧停算')),
  ...[['ea', '欧元区'], ['de', '德国'], ['fr', '法国']].map(([id, name]) =>
    eaFiscal(64, id + '.budget.deficit', name + '财政赤字', '季', '占 GDP %', '一般政府净借款，注明赤字符号', 'Eurostat')),
  ...['ea.trade.exports', 'ea.trade.imports', 'ea.trade.balance']
    .map(id => listed(null, id, verified('Eurostat', 'EA21 区外商品贸易，季调及工作日调整', true), eaTrade)),
  group('英国', money)(65, 'gb.bank_rate', '英格兰银行政策利率', '会议', '%', 'Bank Rate，按生效日', 'BoE'),
  group('英国', prices)(65, 'gb.cpi.services', '服务业 CPI', '月', '%', '服务价格同比，区分 CPIH', 'ONS'),
  group('英国', labor)(65, 'gb.wages', '常规薪资', '月', '%', '不含奖金，三个月平均周薪同比', 'ONS'),
  group('瑞士', money)(66, 'ch.policy_rate', '瑞士央行政策利率', '会议', '%', 'SNB Policy Rate', 'SNB'),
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
    listed(74, 'jp.gdp.' + field, verified(esri, '11 季 23 版，2025 年三季度二报起按 2020 年基准，跨基准停算', true), jpGrowth)),
  jpGrowth(76, 'jp.tankan.manufacturing', '短观大型制造业', '季', '点', '业况判断 DI，当期与预测分列', boj),
  jpGrowth(76, 'jp.tankan.services', '短观大型非制造业', '季', '点', '业况判断 DI，当期与预测分列', boj),
  jpGrowth(76, 'jp.tankan.capex', '短观资本开支计划', '季', '%', '按财年、企业规模和调查轮次记录同比', boj),
  ...['jp.tokyo.cpi', 'jp.tokyo.core_cpi']
    .map(id => listed(77, id, verified('日本总务省统计局', 'e-Stat 东京区部表，区分速報与后续版本', true), jpPrices)),
  ...['jp.core_cpi', 'jp.core_core_cpi', 'jp.cpi.services', 'jp.cpi.energy']
    .map(id => listed(78, id, verified('日本总务省统计局', 'e-Stat 全国表，2025 年基期', true), jpPrices)),
  ...['jp.wages.nominal', 'jp.wages.real']
    .map(id => listed(79, id, verified('日本厚生劳动省', '34 期初报及确报分版，5 人以上单位', true), jpLabor)),
  jpLabor(80, 'jp.shunto', '春斗谈判涨幅', '年内多轮', '%', '区分加薪总幅与基本工资及汇总轮次', '日本劳动组合总联合会'),
  listed(null, 'jp.spending', verified('日本总务省统计局', 'e-Stat 家计调查长期表 1-1，实际消费支出', true), jpLabor),
  listed(81, 'jp.policy_rate', verified(boj, '会议公布的无担保隔夜拆借利率目标附近水平', true), jpMoney),
  jpMoney(82, 'jp.bond_purchases', '日银国债购买', '月', '亿日元', '区分计划削减和实际买入面额', boj),
  jpMoney(82, 'jp.etf_sales', '日银 ETF 出售', '月', '亿日元', '区分出售计划与已实现处置，统一账面口径', boj),
  jpGrowth(75, 'jp.projection.gdp', '日银增长预测', '季', '%', '实际 GDP 财年增长率，按预测财年留版', boj),
  ...['jp.jgb.10y', 'jp.jgb.30y'].map(id =>
    listed(83, id, verified('日本财务省', '按日本当地交易日，报价日与可得日分开', true), jpFiscal)),
  jpFiscal(84, 'jp.budget.deficit', '财政赤字', '年', '亿日元', '中央政府一般会计财政收支，区分财年和日历年', '日本财务省'),
  ...['jp.trade.balance', 'jp.exports.yoy', 'jp.imports.yoy']
    .map(id => listed(85, id, verified('日本财务省海关', '35 个月，保留初报、各阶段详报和年度确定版，个别中间版本缺失', true), jpTrade)),
]

const lead = group('全球', '全球先行')
const rates = group('全球', '利率与信用')
const vol = group('全球', '波动率')
const fx = group('全球', '外汇')
const goods = group('全球', '商品与贵金属')
const equity = group('全球', '权益')
const market = licensed('Wind Alice、富途牛牛', '已核 Wind 日频和富途日线，估值时刻、延迟及留存权限待核')
const indexSource = verified('同花顺金融数据 API', '2026 年 1 月 5 日至 12 月 25 日本机 238 个交易日，仅最后 5 日另经 Wind 两位小数核对', true)
function checkedSeries(target: string, source: string) {
  const item = [...windChecks.values()].find(s => s.target === target)!
  const scope = item.candidate ? '候选' : '仅核读取'
  return licensed(source, 'Wind ' + item.symbol + '（' + scope + '）。' + item.limitation)
}
const ust = verified('美国财政部', '2024 年至本次核验共 745 日，其中 2026 年 4 月与 XML 交叉核对', true)
const ecb = verified('ECB', '日参考汇率实测，不能代表事件后分钟行情', true)
const korea = '韩国关税厅'

const global: Row[] = [
  lead(92, 'kr.exports', '韩国全月出口', '月', '%', '美元金额同比', korea),
  lead(92, 'kr.exports.10d', '韩国前 10 日出口', '月内', '%', '当月 1 至 10 日同比，另记工作日', korea),
  lead(92, 'kr.exports.20d', '韩国前 20 日出口', '月内', '%', '当月 1 至 20 日同比，另记工作日', korea),
  lead(92, 'kr.exports.chips', '韩国半导体出口', '月', '%', '全月美元金额同比', korea),
  lead(92, 'kr.exports.chips.10d', '韩国前 10 日半导体出口', '月内', '%', '半导体分项同期同比', korea),
  lead(92, 'kr.exports.chips.20d', '韩国前 20 日半导体出口', '月内', '%', '半导体分项同期同比', korea),
  lead(93, 'in.gdp.yoy', '印度实际 GDP', '季', '%', '不变价同比，按印度财年映射自然季度', '印度统计和计划实施部'),
  lead(93, 'in.pmi.manufacturing', '印度制造业 PMI', '月', '点', '制造业扩散指数', sp),
  lead(93, 'in.pmi.services', '印度服务业 PMI', '月', '点', '服务业扩散指数', sp),
  lead(94, 'tw.export_orders', '台湾外销订单', '月', '%', '美元金额同比，区别于已出口货物', '经济部门统计处'),
  lead(95, 'shipping.bdi', 'BDI 干散货运价', '日', '点', '波罗的海干散货指数', checkedSeries('shipping.bdi','Baltic Exchange')),
  lead(95, 'shipping.scfi', 'SCFI 集装箱运价', '周', '点', '上海出口集装箱综合指数',
    checkedSeries('shipping.scfi','上海航运交易研究所（筹），此前为上海航运交易所')),
  lead(95, 'shipping.wci', 'Drewry 世界集装箱运价', '周', '美元/40 英尺箱', 'WCI 综合报价', checkedSeries('shipping.wci','Drewry')),
  lead(96, 'policy.tariffs', '关税变更', '事件', '百分点', '分经济体和商品编码，记录公布与生效日',
    pending('各国海关、财政部门', '待建税目映射，区分从量税与从价税')),
  lead(96, 'policy.trade', '贸易摩擦政策', '事件', '事件', '区分发起调查、裁决和实施',
    missing('待建跨经济体通报源和同一案件标识')),
  lead(91, 'world.pmi.manufacturing', '全球制造业 PMI', '月', '点', '全球制造业扩散指数', sp),
  lead(91, 'world.pmi.services', '全球服务业 PMI', '月', '点', '全球服务业扩散指数', sp),
  listed(102, 'us.ust.2y', ust, rates),
  listed(102, 'us.ust.10y', ust, rates),
  listed(102, 'us.tips.10y', ust, rates),
  calculation(rates, 102, 'us.ust.10y_2y', '美债收益率曲线斜率', '日',
    verified('美国财政部', '4 月 10 日同日名义收益率复算为 50 bp'), 'B'),
  calculation(rates, null, 'us.breakeven.10y', '10 年期通胀补偿', '日',
    verified('美国财政部', '4 月 10 日名义和实际收益率复算为 236 bp'), 'B'),
  calculation(rates, 103, 'us.jp.10y', '美日 10 年利差', '日',
    verified('美国财政部、日本财务省', '4 月 10 日同日报价复算为 187.1 bp，两地收盘时刻不同')),
  calculation(rates, 24, 'us.net_liquidity', '美元净流动性代理', '周',
    verified('美联储、纽约联储', '按 4 月 8 日三项输入复算，代理值不等于银行准备金')),
  rates(104, 'us.hy.oas', '美国高收益债利差', '日', '基点', 'H0A0 Govt OAS，相对美国国债即期曲线',
    checkedSeries('us.hy.oas','ICE BofA')),
  vol(105, 'vol.vix', 'VIX', '日', '点', '股票隐含波动率指数收盘',
    licensed('Cboe，经 Wind Alice、富途牛牛', '均核到日频样本，Wind 单位、收盘时刻及留存权限待核')),
  vol(105, 'vol.move', 'MOVE', '日', '点', '标准一个月期美债隐含波动率指数收盘', checkedSeries('vol.move','ICE')),
  fx(106, 'fx.dxy', '美元指数 DXY', '日', '点', '美元指数收盘，区别于贸易加权美元',
    licensed('Wind Alice', '已核日频样本，ICE 收盘口径及留存权限待核'), 'B'),
  fx(106, 'fx.usdcnh', 'USD/CNH', '日', '离岸人民币/美元', '离岸人民币即期，同一报价时点',
    licensed('Wind Alice、富途牛牛', 'EDB 即期及富途快照已核，单位、报价时刻、日切与留存待核'), 'B'),
  listed(106, 'fx.eurusd', ecb, fx),
  listed(null, 'fx.eurjpy', ecb, fx),
  calculation(fx, 106, 'fx.usdjpy', 'USD/JPY', '日',
    verified('ECB 同日参考汇率', '4 月 10 日交叉计算，约 159.1922 日元兑 1 美元'), 'B'),
  goods(107, 'oil.brent', '布伦特原油', '日', '美元/桶', '近月合约结算，标记换月', checkedSeries('oil.brent','ICE'), 'B'),
  goods(107, 'oil.wti', 'WTI 原油', '日', '美元/桶', '近月合约结算，标记换月', checkedSeries('oil.wti','CME NYMEX'), 'B'),
  goods(108, 'metals.copper', 'LME 铜', '日', '美元/吨', '现货官方价，区分三月期铜',
    licensed('LME，经 Wind Alice', '核到现货结算价，官方估值时刻与留存权限待核'), 'B'),
  goods(108, 'metals.comex_copper', 'COMEX 铜', '日', '美分/磅', '近月结算价，另记换月与换算',
    checkedSeries('metals.comex_copper','CME COMEX'), 'B'),
  goods(109, 'metals.gold', '黄金', '日', '美元/金衡盎司', '伦敦下午定盘',
    checkedSeries('metals.gold','LBMA、IBA'), 'B'),
  goods(107, 'gas.ttf', '欧洲 TTF 天然气', '日', '欧元/兆瓦时', '近月合约结算，标记换月', checkedSeries('gas.ttf','ICE Endex'), 'B'),
  calculation(goods, null, 'metals.copper_gold', '铜金比', '日',
    pending('LME 铜、伦敦黄金', '严格公式要求同一估值时刻。候选同日配对 4 天，12 月 24 日与下午场日历冲突，正式配对 0 天'), 'B'),
  ...[['sp500', '标普 500'], ['nasdaq', '纳斯达克综合指数'], ['hsi', '恒生指数']]
    .map(([id, name]) => equity(null, 'equity.' + id, name, '日', '点', '价格指数，当地收盘', market, 'B')),
  ...['equity.csi300','equity.sse'].map(id => listed(null, id, indexSource, equity)),
  ...[['eurostoxx50', '欧元区斯托克 50'], ['nikkei225', '日经 225'], ['topix', '东证指数']]
    .map(([id, name]) => equity(null, 'equity.' + id, name, '日', '点', '价格指数，当地收盘',
      licensed('Wind Alice', '已核日频，收盘时刻及留存待核' + (id === 'nikkei225' ? '。富途日线权限受限' : '')), 'B')),
]

// Computed rows have no independent upstream connection. Keep them out of both
// sides of the direct coverage ratio, including when verified on real values.
const derived = new Set([
  ...Object.keys(definitions), 'cn.gdp.price_gap', 'cn.pmi.output_orders', 'ea.mro_dfr', 'it.de.10y', 'fr.de.10y',
])

export const coverage: Coverage[] = [...usa, ...china, ...europe, ...japan, ...global].map(row => ({
  ...row, kind: derived.has(row.id) ? 'derived' : 'direct',
}))

export function summarize(rows: Coverage[]) {
  const count = (status: Coverage['status']) => rows.filter(r => r.status === status).length
  return {
    total: rows.length, direct: rows.filter(r => r.kind === 'direct').length,
    connected: rows.filter(r => r.connected).length,
    verified: count('已验证'), pending: count('待同步'), missing: count('来源缺失'), restricted: count('权限受限'),
  }
}

export const matrix = economies.flatMap(economy => dimensions.map(dimension => ({
  economy, dimension, ...summarize(coverage.filter(r => r.economy === economy && r.dimension === dimension)),
})))
