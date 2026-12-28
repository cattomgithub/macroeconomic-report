import { loanEstimate } from '../../server/collection/loanEstimates.ts'
import { pbcLoanEvidence } from '../../server/collection/pbcLoans.ts'
import { instant } from '../../server/data/store.ts'

const groups = ['cn.loans.rmb','cn.loans.households','cn.loans.enterprise'] as const
const number = new Intl.NumberFormat('zh-CN')
export function renderEstimates(asOf: string) {
  instant(asOf)
  const lines = [
    '# 人民币贷款单月差分估算',
    '',
    '这三列是按中国人民银行金融统计数据报告计算的参考值，单位为亿元。只从同年相邻两份报告的累计新增额相减。负数表示当期累计额低于上月。每年 1 月使用当月明示金额作为 2 月的起点。正式单月观测、覆盖率、趋势和分位均不使用估算。',
    '',
    '数字后的括号列出两份原稿中较粗的末位单位，已换为亿元。它描述原文写法，不能视为误差上限。两份报告还可能采用不同的历史修订。点击统计月查看当月原稿，上一行提供上月原稿。每年 1 月只列链接。2025 年 1 月使用两份政府转载，未认定为央行首发。',
    '',
    '核验截点为 `'+asOf+'`。用 `node server/collect.ts history-series .local/observed.sqlite cn.loans.rmb 2025-02 2025-02` 可查两端原数、原始单位、小数位数和核验时间。另两个指标为 `cn.loans.households` 和 `cn.loans.enterprise`。',
    '',
    '| 统计月及出处 | 各项人民币贷款 | 住户中长期 | 企事业单位中长期 |',
    '| --- | ---: | ---: | ---: |',
  ]
  for (let year=2024;year<=2026;year++) for (let m=1;m<=12;m++) {
    const month=year+'-'+String(m).padStart(2,'0')
    const doc=pbcLoanEvidence(month,asOf)
    if (!doc) continue
    const values=groups.map(id=>{
      const estimate=loanEstimate(id,month,asOf)
      if (!estimate) return m===1 ? '明示' : '—'
      return number.format(estimate.value)+'（'+number.format(Math.max(estimate.prior.stepYi,estimate.current.stepYi))+'）'
    })
    const link='['+month+']('+doc.url+')'+(doc.reprintUrl?' [转载二]('+doc.reprintUrl+')':'')
    lines.push('| '+[link,...values].join(' | ')+' |')
  }
  return lines.join('\n')+'\n'
}

if (import.meta.main) process.stdout.write(renderEstimates(process.argv[2]))
