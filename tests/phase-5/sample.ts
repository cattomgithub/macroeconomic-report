import { sections } from '../../server/research/templates.ts'
import type { Evidence, Review } from '../../server/research/types.ts'

// Synthetic output for worker tests only. Never a fallback for a failed CLI.
export function sampleDraft(evidence: Evidence) {
  const observations = evidence.facts.map(f => f.id)
  return JSON.stringify({
    title: '回放样稿', changes: '证据范围有限，维持观察。',
    sections: sections(evidence.task.report.kind).map(heading => ({
      heading, observations,
      text: ['股票', '债券', '黄金', '商品', '外汇'].includes(heading)
        ? '暂不判断。期限为短期，变化待核，依据与反证尚缺，失效条件是新证据改变判断。'
        : ['美国', '中国', '欧元区', '日本'].includes(heading)
          ? '增长景气、通胀、就业与消费、货币流动性、财政信用和外部贸易的完整比较尚缺可比数据。'
          : heading + '仍有不确定性，本回放仅验证流程。',
    })),
  })
}

export function sampleReview(verdict: Review['verdict']) {
  return JSON.stringify({ verdict, findings: verdict === 'approved' ? '模拟审阅通过。' : '请核查数字。',
    checks: { numbers: verdict === 'approved', units: true, timing: true, citations: true,
      causality: true, counterevidence: true, history: true, uncertainty: true } })
}
