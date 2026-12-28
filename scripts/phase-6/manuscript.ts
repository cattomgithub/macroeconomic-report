import { sections } from '../../server/research/templates.ts'
import type { Evidence } from '../../server/research/types.ts'

// Qualitative copy for the offline reader fixture. The real template inserts
// the dates, numbers and citations from the worker's frozen public evidence.
export function manuscript({ task, facts }: Evidence) {
  const { report, version } = task
  const refs = (...series: string[]) =>
    series.flatMap((s) => facts.filter((f) => f.indicator === s).map((f) => f.id))
  const cpi = refs('us.cpi.mom', 'us.core_cpi.mom')
  const prices = [...cpi, ...refs('us.cpi.yoy', 'us.core_cpi.yoy')]
  const bonds = refs('us.ust.10y', 'us.ust.2y', 'us.tips.10y')
  const payrolls = refs('us.payrolls.change')
  const china = refs('cn.afre.ytd', 'cn.afre.stock', 'cn.pmi.manufacturing')
  const europe = refs('ea.hicp.yoy')
  const japan = refs('jp.gdp.annualized', 'jp.gdp.qoq')
  const parts = new Map<string, { text: string; observations: number[] }>()
  const add = (heading: string, text: string, observations: number[]) => parts.set(heading, { text, observations })
  let title: string
  let changes: string
  switch (report.kind) {
    case 'event':
      if (report.eventFamily === 'US-NFP') {
        title = '非农就业由减转增，前期数据有升有降'
        changes = '本次发布同时修订了前期就业数据，尚无可比的上期点评。'
        add(
          '核心速览',
          '美国非农就业重回净增加。此前月份的修订方向相反，单月改善能否持续仍要看后续招聘。',
          payrolls,
        )
        add('发布与预期', '当月就业增加，前月降幅扩大。缺少发布前调查，预期差未知。', payrolls)
        add('影响与市场反应', '就业回升或有助于支撑收入。核验窗口内缺少可比行情，无法判断债市反应。', payrolls)
        add('替代解释与验证', '招聘也可能只是短暂回补。若新增岗位重新减少，需求改善的解释将受到挑战。', payrolls)
      } else {
        title = '美国物价涨幅扩大，核心环比持平'
        changes = '本期整体与核心物价的环比涨幅拉开差距，暂无可对照的上期点评。'
        add(
          '核心速览',
          '美国整体物价环比涨幅扩大，剔除食品和能源后，涨幅与前月相同。判断涨价是否扩散还需分项证据。',
          cpi,
        )
        add('发布与预期', '同比和环比口径分开比较。缺少事前调查，不能计算预期差。', prices)
        add(
          '影响与市场反应',
          '整体物价上涨可能挤压家庭实际购买力。核验截点前没有盘中价格，无法确认市场如何解读这次发布。',
          cpi,
        )
        add('替代解释与验证', '涨价可能集中于波动较大的分项。若后续核心环比也加快，需重新检验这种解释。', prices)
      }
      break
    case 'daily':
      title = '周末回看美国物价，关注核心涨幅'
      changes = '暂无上期日报可供比较。'
      add(
        '核心速览',
        '美国整体物价涨得更快，核心环比涨幅持平。周末没有新增日表，判断利率方向还要等到下个交易日。',
        [...cpi, ...bonds],
      )
      add(
        '隔夜市场与数据',
        '长端名义收益率高于短端。日表给出期限间的差距，缺少盘中路径，不能据此推断物价发布对利率的影响。',
        [...bonds, ...cpi],
      )
      add(
        '今日看点与风险',
        '关注现金流承压是否蔓延到核心消费。若剔除食品和能源后的涨幅扩大，需上调对通胀持续性的关注。',
        prices,
      )
      break
    case 'weekly':
      title = '通胀读数分化，美债实际收益率持平'
      changes = '在物价点评基础上加入美债日表，暂缺上期周报。'
      add('核心速览', '美国核心物价环比涨幅持平。对照本周可比日表，长端名义收益率走高，实际收益率未变。', [
        ...cpi,
        ...bonds,
      ])
      add(
        '本周事件与新增证据',
        '本周物价点评强调总体与核心涨幅的差别。补入美债日表后，名义利率的变化仍无法直接归因于通胀消息。',
        [...prices, ...bonds],
      )
      add(
        '判断变化与反证',
        '实际收益率未升，削弱了名义利率走高完全源于实际融资成本上升的解释。流动性差异也可能影响定价。',
        bonds,
      )
      add('下周验证', '继续比较相同期限的名义与实际收益率，若变动方向趋同，需重新评估实际融资成本的作用。', bonds)
      break
    default: {
      const quarterly = report.kind === 'quarterly'
      const april = report.period === '2026-04'
      const updated = version === 2
      title = quarterly
        ? '从制造业到物价，复苏能否延续'
        : !april
          ? '制造业调查回升，需求仍待确认'
          : updated
            ? '日本增长下修，通胀分化仍待验证'
            : '美债利率回落，通胀压力扩散了吗'
      changes = updated
        ? '日本实际增长折年率下修，季度环比读数未变，维持债券环境中性的判断。'
        : april
          ? '加入日本增长初值，债券环境由暂不判断调整为中性。'
          : '暂缺可比的上期定稿，先核对调查、物价和融资数据。'
      const growth = updated
        ? '日本增长折年率下修，季度环比读数未变。'
        : april
          ? '日本实际产出环比增加。'
          : '中国制造业调查较前期回升。'
      add(
        '核心速览',
        growth +
          '美国整体物价环比加快，核心涨幅持平。美债样本中长短端收益率均回落，仍需观察涨价是否扩散。' +
          (april ? '短期债券环境评为中性。' : '跨资产证据有限，暂不判断配置倾向。'),
        [...japan, ...cpi, ...bonds, ...china],
      )
      add(
        '全球主题与市场定价',
        '对照所列交易日，美债长短端名义收益率均回落，长端实际收益率也走低。如此短的窗口难以判断市场是否已经消化物价压力。',
        bonds,
      )
      add(
        '美国',
        '通胀信号有分歧，整体与核心环比涨幅走势不同。就业与消费方面，非农岗位增加，消费尚缺直接证据。增长景气、货币流动性、财政信用与外部贸易资料不足，暂难判断需求强弱。',
        [...prices, ...payrolls],
      )
      add(
        '中国',
        (april ? '增长景气缺少当期调查。' : '增长景气方面，制造业调查回升。') +
          '财政信用方面，社融累计增量和期末余额均无法单独证明当月信贷需求增强。通胀、就业与消费、货币流动性及外部贸易待核。',
        china,
      )
      add(
        '欧元区',
        '通胀同比读数高于此前初值。增长景气、就业与消费、货币流动性、财政信用与外部贸易缺少可比数据，尚难区分供给扰动与需求变化。',
        europe,
      )
      add(
        '日本',
        (april ? growth : '日本实际产出尚待公布，可用的美国物价数据不足以推断日本增长。') +
          '增长景气的持续性需要后续数据验证。通胀、就业与消费、货币流动性、财政信用和外部贸易尚缺可比读数。',
        april ? japan : cpi,
      )
      add(
        '全球先行指标',
        april
          ? '中国社融反映融资情况，缺少同期订单和出口，不能用融资规模推断全球制造业方向。'
          : '制造业调查回升是否伴随出口改善，还需同口径的订单和贸易数据。',
        china,
      )
      add(
        '跨资产验证',
        '可比区间内，美债长端名义与实际收益率同向下行。股票和商品报价缺失，不能确认这一变化是否伴随风险偏好回升。',
        bonds,
      )
      add(
        '情景与风险',
        '若整体涨价主要集中在波动较大的分项，核心环比可能依旧平稳。若后续核心物价明显加速，需考虑更广泛的成本传导。',
        prices,
      )
      add(
        quarterly ? '上季假设检验' : '月度复盘',
        april
          ? '上期关注制造业调查能否得到需求验证。新增日本产出读数提供了增长线索，仍缺同口径的中国订单数据。'
          : '暂无可比的上期判断。后续跟踪调查回升能否得到实际产出支持。',
        april ? japan : china,
      )
      add(
        '股票',
        '暂不判断。期限至下期。变化待核。依据是就业改善可能支撑收入。反证是物价上涨可能压低购买力。失效条件是新增就业再度转负。',
        [...payrolls, ...cpi],
      )
      add(
        '债券',
        (april
          ? '中性。期限至下月。变化在于本期可作中性判断，上期证据不足。'
          : '暂不判断。期限至下月。变化缺少上期依据。') +
          '依据是样本内实际收益率回落。反证是整体通胀加快可能推高名义利率。失效条件是核心通胀加速且实际收益率持续上行。',
        [...bonds, ...cpi],
      )
      add(
        '黄金',
        '暂不判断。期限至下月。变化待核。依据是实际收益率回落或降低持有成本。反证是缺少金价验证，汇率也可能抵消这一影响。失效条件是实际收益率重新走高。',
        refs('us.tips.10y'),
      )
      add(
        '商品',
        '暂不判断。期限至下期。变化待核。依据是融资扩张可能支持采购。反证是累计融资无法确认新增实物需求。失效条件是融资增加而采购持续收缩。',
        china,
      )
      add(
        '外汇',
        '暂不判断。期限至下月。变化待核。依据是美债收益率变化或影响美元需求。反证是其他市场利率可能同步调整。失效条件是相对利差未变。',
        bonds,
      )
      break
    }
  }
  return JSON.stringify({
    title,
    changes,
    sections: sections(report.kind).map((heading) => ({ heading, ...parts.get(heading) })),
  })
}
