import { writeFileSync } from 'node:fs'
import { coverage, economies, matrix, summarize, type Coverage } from '../../server/collection/coverage.ts'

function table(headers: string[], rows: (string | number)[][]) {
  return [headers, headers.map(() => '---'), ...rows]
    .map(cells => '| ' + cells.join(' | ') + ' |').join('\n')
}

function summaryRow(label: string, rows: Coverage[]) {
  const s = summarize(rows)
  return [label, s.total, s.connected + '/' + s.direct, s.verified, s.pending, s.missing, s.restricted]
}

function details(rows: Coverage[]) {
  return table(['原稿行', '指标与 ID', '频率与单位', '统计口径', '来源或输入', '级别', '状态', '说明'],
    rows.map(r => [
      r.line ? '[' + r.line + '](../../Idea.md#L' + r.line + ')' : '补充', r.name + ' `' + r.id + '`', r.frequency + ' · ' + r.unit, r.basis, r.source, r.level,
      r.status + (r.connected ? '（直连）' : r.kind === 'derived' ? '（派生）' : ''), r.note,
    ]))
}

export function renderCoverage() {
  const s = summarize(coverage)
  const directSamples = coverage.filter(r => r.kind === 'direct' && r.status === '已验证' && !r.connected).length
  const derivedSamples = coverage.filter(r => r.kind === 'derived' && r.status === '已验证').length
  const liveCells = matrix.filter(cell => cell.connected > 0).length
  const sampledCells = matrix.filter(cell => cell.verified > 0).length
  const headers = ['研究范围', '条目', '直连/原始', '已验证', '待同步', '来源缺失', '权限受限']
  const regions = [...economies, '英国', '瑞士', '全球']
  const parts = [
    '# 第三阶段指标覆盖矩阵',
    `[研究清单](../../Idea.md)与[实施计划](page://page_15e97d4ecf748191a42fb9412d519d06)共拆出 ${s.total} 项。其中 ${s.direct} 项为原始序列或事件，${s.total - s.direct} 项为派生指标。**直连实测 ${s.connected}/${s.direct}（${(100 * s.connected / s.direct).toFixed(1)}%）**。分子只计后台已从目标来源实际取到并核对过的原始指标，离线原稿、公式、日历预告与候选来源均不增加直连数。`,
    table(headers, [
      ...regions.map(region => summaryRow(region, coverage.filter(r => r.economy === region))),
      summaryRow('合计', coverage),
    ]),
    `已验证的 ${s.verified} 项中，${s.connected} 项直连实测，${directSamples} 项仅有原稿样本，${derivedSamples} 项用真实输入复算。该记录不能保证持续取数、实时性或每次发布的历史版本。`,
    '“待同步”表示有候选渠道或计算方法，仍缺可用输入、版本或自动取数验证。“来源缺失”表示尚无可复原的来源或一致的统计范围。“权限受限”包括自动使用与归档权限待核，参见[分用途说明](../phase-1/sources.md)。',
    '[P3 补充验收](p3-supplement.md)按统计期检查 111 个直连指标。2024 年 1 月至 2026 年 12 月核验窗口内，各指标均有多期记录。社融存量未决差异、66 个单月贷款中间空期和 4 个意债空期保留标记。[贷款估算](loan-estimates.md)单列。各指标的起止期、版本及日历证据见[历史明细](history-coverage.md)。',
    '[P2 商业渠道核验](p2.md)仅将已核交易日且能在本机留存的同花顺两条指数日线计入直连。Wind Alice 和富途的可读性回执、快照及 ETFirst 资讯线索分别记录，不代替收盘序列。数据来源于 Wind Alice 万得金融数据服务、富途牛牛、南方基金 ETFirst 和同花顺金融数据 API。',
    '[P2 补充核验](p2-supplement.md)覆盖境内指数逐日对照、[信用、波动率与航运](credit-shipping.md)、[能源与金属](commodity-basis.md)。九条补充序列仅保留核验信息。两条航运序列已核可读性，另外七条候选的统计定义、字段或合约仍有差异。均未增加直连计数。',
    '[P2 后续核验](p2-verification.md)新增黄金下午场候选、WTI 指定月份、航运和近月日历、[商业 PMI 期次核验](commercial-pmi.md)。20 项 PMI 的原稿目录和 8 项 ISM 供应商样本仅有核验元数据，不能复算指标。',
    '新增的含电热气水基建投资与原来的不含口径独立。贷款总额、住户中长期、企事业单位中长期各有单月新增和月末余额两个序列。直连仅证明至少一个统计期经实测取得，不能把 1 月新增当作 11 月新增。BLS 公开索引和国会旁证单独核对，未计入新增的正式验证数。',
    '## 四大经济体的六个维度',
    `24 格中有 ${sampledCells} 格至少核过一个指标，${liveCells} 格有直连实测。欧元区包含德法及区内主权利差研究，英国和瑞士单列。全球栏涵盖跨资产和其他地区的先行信号。同一指标只计一次，如美日利差和美元兑日元列入全球。四种状态的数量相加等于条目数。`,
    table(['经济体', '维度', ...headers.slice(1)], matrix.map(m => [m.economy, m.dimension, m.total,
      m.connected + '/' + m.direct, m.verified, m.pending, m.missing, m.restricted])),
    '## 如何核对',
    '原稿行号对应 Idea.md。补充项来自实施计划或为补齐六个维度、汇率换算及权益观察而选定。频率指观测或发布频率，监测级别为候选默认值。欧元区 HICP 的 S 级对应初值。正式触发还要按事件和版本判定。未接入项列的是计划口径及候选来源，需在接入前核对地区、单位、季调、版本、时区及授权。',
    '指标范围按仓库的 [Idea.md](../../Idea.md) 核对。出刊节奏、研究与阅读顺序、首页和详情设计以[已确认的规划页](page://page_8bab8bf652c88191a006e4b777a1e313)为准。阅读从市场定价开始，接着看领先指标，再对照硬数据。同一口径并列公布值、发布前预期和含修订的前值。待发布项应保留缺口和下次发布日期，不能填零或沿用旧值。预期差、滚动分位与趋势按指标查询，不重复计数。',
    '本轮新增[三家央行政策利率](policyRates.md)、[德法意国债](euBonds.md)、[美国财政赤字](usBudget.md)、[中国累计社融](afreYtd.md)和[日本 GDP](jpGdp.md)。可查[第二阶段字典](../phase-2/dictionary.md)、[新增指标](../../server/collection/catalog.ts)、[美国 CPI](cpi.md)、[美国财政部日度数据](treasury.md)、[Eurostat](eurostat.md)、[欧洲央行](ecb.md)、[日本财务省日债采集器](../../server/collection/jgb.ts)、[美国 BEA](bea.md)、[初请和续请](claims.md)、[零售](retail.md)、[美国就业](bls.md)、[国家统计局](nbs.md)、[人民银行](pbc.md)、[日本物价与工资](japan.md)和[派生公式](../../server/collection/derived.ts)。欧洲数据由项目摘编，Eurostat 不对译文或处理结果负责。国家统计局数据引自国家统计局网站 www.stats.gov.cn。日本 GDP 资料由项目摘编自内阁府。',
    '在仓库根目录运行 `node scripts/phase-3/coverage.ts` 可从[覆盖清单](../../server/collection/coverage.ts)重新生成本文。用 `node_modules/.bin/vitest run tests/phase-3/coverage.test.ts` 复核统计、来源和文档一致性。',
  ]
  for (const region of regions) {
    parts.push('## ' + region)
    const rows = coverage.filter(r => r.economy === region)
    for (const dimension of new Set(rows.map(r => r.dimension))) {
      parts.push('### ' + region + ' · ' + dimension, details(rows.filter(r => r.dimension === dimension)))
    }
  }
  return parts.join('\n\n') + '\n'
}

if (import.meta.main) writeFileSync(new URL('../../docs/phase-3/coverage.md', import.meta.url), renderCoverage())
