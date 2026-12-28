// Wind EDB codes are provider identifiers. The target is the research
// definition, not a license to substitute a related instrument for it.
export type WindSeries = [metric: string, symbol: string, name: string, source: string, unit: string | null]
type AdditionalSeries = {
  target: string
  symbol: string
  name: string
  source: string
  unit: string | null
  frequency: '日' | '周'
  currency?: '美元' | '欧元'
  basis: 'credit' | 'shipping' | 'active' | 'continuous' | 'volatility'
  candidate: boolean
  note: string
  limitation: string
}

const secondary = '根据新闻整理'
export const supplemental: AdditionalSeries[] = [
  { target: 'us.hy.oas', symbol: 'G1139859', name: '美国:BofA高收益债指数期权调整利差',
    source: secondary, frequency: '日', unit: '%', basis: 'credit', candidate: true,
    note: 'benchmark_unverified', limitation: '未明示 H0A0 及美国国债曲线 Govt OAS，保留百分比单位说明，不作为基点数据入库。' },
  { target: 'shipping.bdi', symbol: 'S0031550', name: '波罗的海干散货指数(BDI)',
    source: secondary, frequency: '日', unit: null, basis: 'shipping', candidate: false,
    note: 'unit_and_time_unverified', limitation: '未明示指数点单位，未核原发布时刻。' },
  { target: 'shipping.scfi', symbol: 'S0114089', name: '中国:上海出口集装箱运价指数:综合指数',
    source: secondary, frequency: '周', unit: '2009年10月16日=1000', basis: 'shipping', candidate: false,
    note: 'composite_publication_unverified', limitation: '已核上海出口综合口径及基期，未核原发布时刻。' },
  { target: 'shipping.wci', symbol: 'U7437067', name: '世界集装箱运价指数:综合指数',
    source: secondary, frequency: '周', unit: '美元/标准箱', currency: '美元', basis: 'shipping', candidate: true,
    note: 'publisher_and_box_unverified', limitation: '缺 Drewry 和 40 英尺箱证明，不按 FEU 或 TEU 换算。' },
  { target: 'oil.brent', symbol: 'S0254694', name: '期货结算价(活跃合约):IPE布油',
    source: 'ICE', frequency: '日', unit: '美元/桶', currency: '美元', basis: 'active', candidate: true,
    note: 'active_contract_only', limitation: '缺实际交割月、换月日及换月规则，不能确认 ICE Brent 近月。' },
  { target: 'oil.wti', symbol: 'S0180938', name: '期货结算价(活跃合约):NYMEX轻质原油',
    source: 'NYMEX', frequency: '日', unit: '美元/桶', currency: '美元', basis: 'active', candidate: true,
    note: 'active_contract_only', limitation: '缺实际交割月、换月日及换月规则，CL 活跃月可能早于近月切换。' },
  { target: 'metals.comex_copper', symbol: 'S0180946', name: '期货结算价(活跃合约):COMEX铜',
    source: '纽约金属交易所', frequency: '日', unit: '美元/磅', currency: '美元', basis: 'active', candidate: true,
    note: 'active_contract_only', limitation: '缺实际交割月和换月依据，原单位美元/磅，未换算为近月美分/磅。' },
  { target: 'gas.ttf', symbol: 'U0382514', name: '期货结算价(连续):ICE荷兰TTF天然气',
    source: 'ICE', frequency: '日', unit: '欧元/兆瓦时', currency: '欧元', basis: 'continuous', candidate: true,
    note: 'continuous_contract_only', limitation: '缺 ICE Endex 月度 TFM 交割月、换月规则、复权及底层合约信息。' },
]

export const checkId = (s: AdditionalSeries) => (s.candidate ? 'candidate.' : '') + s.target
export const supplementalSeries = supplemental.map((s): WindSeries =>
  [checkId(s), s.symbol, s.name, s.source, s.unit])
// The securities tool is separate from EDB. Its generic price field says
// 元 even for this index. Never interpret that unit as index points.
export const move: AdditionalSeries = {
  target: 'vol.move', symbol: 'MOVE.GI', name: '美林MOVE指数', source: 'Wind Alice 证券历史趋势',
  unit: '元', frequency: '日', basis: 'volatility', candidate: true, note: 'move_unit_unverified',
  limitation: '代码和名称匹配，但通用字段标为收盘价(元)。指数点、标准期限及官方估值时刻待核。',
}
export const details = new Map([...supplemental, move].map(s => [checkId(s), s]))
