import { openReader } from '../../server/db.ts'
import { coverage } from '../../server/collection/coverage.ts'
import { historyAudit } from '../../server/collection/history.ts'

// A static, price-free audit of one local snapshot. Keep publication counts
// separate from distinct periods, even for multivariate and city releases.
export function historyCoverage(result: ReturnType<typeof historyAudit>) {
  const { from,to,asOf,rows,totals }=result
  const counts = new Map(rows.map(r=>[r.id,r]))
  const status = { calendar:'交易日历',partial_calendar:'局部日历',monthly:'月',quarterly:'季',weekly:'周',
    observed_only:'仅已见期' }
  const lines = [
    '# 直连指标历史明细',
    '',
    '查询范围为 '+from+' 至 '+to+'，截点为 `'+asOf+'`。共 '+totals.indicators+' 项，'+totals.multiple+
      ' 项有多个统计期，'+totals.single+' 项仅一期。详见 [P3 补充验收](p3-supplement.md)和[来源定义](coverage.md)。',
    '',
    '按指标、统计期去重。同一期的不同发布版本、地区或适用范围均只计一期。首发期数按已核首份公告统计，后续表重列、停发周附表和政府转载均不算首发。它不能证明项目在发布时已取得该数据。多版期数包含模型更新、不同地区口径和读取版本，不能当作官方修订次数。起止期仅指本机可见的最早与最晚统计期。',
    '',
    '已覆盖 / 可检查只统计有明确日历或已结束的规则期次。月季数据未考虑全部发布滞后，末尾暂缺不会自动判为漏报。局部日历只检查有证据的日期。仅已见期的项目没有可靠的应有期数。中间空期仅指首尾之间可确认的空档。跨口径、未决冲突和年度重置等规则另行控制计算。',
    '',
    '已核单月新增贷款空档见[累计差分估算](loan-estimates.md)。估算不计入正式期数。德法按瑞典央行报价日，意大利按 MTS Italy 交易日。意大利按月公布日表，当月不纳入分母。',
    '',
    '数据来自各指标对应的[官方与授权来源](coverage.md)。引自国家统计局网站 www.stats.gov.cn。稿件来源为中国人民银行网站。境内指数日历及日期来自同花顺金融数据 API，仅列覆盖数量。Source: Sveriges Riksbank。项目整理及计算由本项目负责。',
    '',
  ]
  for (const region of new Set(coverage.filter(r=>counts.has(r.id)).map(r=>r.economy))) {
    lines.push('## '+region,'','| 指标 | 频率 | 首期 | 末期 | 不同期数 | 首发期数 | 多版期数 | 检查方式 | 已覆盖 / 可检查 | 中间空期 | 未决冲突 |',
      '| --- | --- | --- | --- | ---: | ---: | ---: | --- | ---: | ---: | --- |')
    for (const item of coverage.filter(c=>c.economy===region && counts.has(c.id))) {
      const r=counts.get(item.id)!
      const denominator=r.expected===null?'—':r.covered+' / '+r.expected
      const gap=r.expected===null?'—':r.internalGaps.length
      lines.push('| '+[item.name+' `'+r.id+'`',r.frequency,r.first??'—',r.last??'—',r.periods,r.firstReleasePeriods,r.multipleEditions,
        status[r.calendar as keyof typeof status],denominator,gap,r.sourceConflicts.join('、')||'—'].join(' | ')+' |')
    }
    lines.push('')
  }
  return lines.join('\n')
}

if (import.meta.main) {
  const [path,from,to,asOf] = process.argv.slice(2)
  if (!path || !from || !to || !asOf || process.argv.length!==6) throw Error('expected_db_from_to_asof')
  const db=openReader(path, 'report')
  try {
    db.exec('BEGIN')
    process.stdout.write(historyCoverage(historyAudit(db,from,to,asOf)))
  } finally { db.close() }
}
