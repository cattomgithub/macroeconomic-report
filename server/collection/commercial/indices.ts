import type { Indicator, Source } from '../../data/types.ts'

export const fuyaoSource: Source = {
  id: 'fuyao', name: '同花顺金融数据 API',
  usage: '本机个人研究。按上海交易日保留少量价格指数日线收盘和取数时间。未经核实不得对外提供原始行情。',
}

export const equitySymbols = { '000001.SH': 'equity.sse', '000300.SH': 'equity.csi300' } as const
export const indexUrl = 'https://fuyao.aicubes.cn/docs/api-reference/a-share-index/'
export const indexLocator = '同花顺金融数据 API，000001.SH 与 000300.SH，历史日线 close_price，按 A 股交易日历核对'
export const indexIndicators: Indicator[] = Object.values(equitySymbols).map(id => ({
  id, family: 'CN-INDICES', name: id === 'equity.sse' ? '上证综合指数' : '沪深 300',
  economy: '全球', dimension: '权益', frequency: '日', change: '价格指数', unit: '点',
  basis: '价格指数，当地收盘', adjustment: '不适用', annualized: false, validFrom: null,
  sourceId: fuyaoSource.id, level: 'B',
}))
