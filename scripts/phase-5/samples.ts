import { openReader, dataset } from '../../server/db.ts'
import { listReports, readReport } from '../../server/reports.ts'

const inputs = process.argv.slice(2)
if (!inputs.length) throw Error('expected_trial_file')
const labels = { daily: '日报', weekly: '周报', monthly: '月报', quarterly: '季报', event: '事件点评' }
const sections: string[] = []
for (const path of inputs) {
  const db = openReader(path)
  try {
    if (dataset(db) !== 'replay') throw Error('replay_database_required')
    db.exec('BEGIN')
    for (const r of listReports(db)) {
      const report = readReport(db,String(r.id),r.version === null ? undefined : Number(r.version))!
      const note = report.reservations
      const lines = ['## ' + (note ? '【附保留意见】' : '') + labels[r.kind as keyof typeof labels] + ' · ' + r.period + '　' + r.title,
        note ? '**' + note.warning + '**　|　证据截止 ' + r.cutoff + '　|　模拟可读时间 ' + r.availableAt :
          '独立审阅通过 · 第 ' + r.version + ' 版　|　证据截止 ' + r.cutoff + '　|　模拟发布时间 ' + r.publishedAt]
      if (note) lines.push('### 第三次审阅的保留意见', note.findings, '以下为仍有上述问题的研究正文，供核对。')
      for (const part of report.parts) {
        const [heading,...body] = part.content.split('\n')
        lines.push('### ' + heading, body.join('  \n'))
        if (part.evidence.length && part.kind !== 'chart' && heading !== '出处、日程与资料限制')
          lines.push('引用观测　' + part.evidence.map(e => e.observationId).join('、'))
      }
      const facts = new Map(report.parts.flatMap(p=>p.evidence).map(f=>[f.observationId,f]))
      if (facts.size) lines.push('### 原文索引', [...facts.values()].map(f =>
        '- ' + f.observationId + '　[' + f.source + ' · ' + f.period + ' · ' + f.name + ' · ' + f.basis +
        '](' + f.url + ')　' + f.locator).join('\n'))
      sections.push(lines.join('\n\n'))
    }
  } finally { db.close() }
}
if (!sections.length) throw Error('no_readable_samples')
console.log(['# 全球宏观报告 · 第五阶段历史回放',
  '以下回放稿供个人核验。采用历史公开数据，模拟采集、排期和出刊时钟。时间以 UTC 表示，另标北京时间的除外。市场判断只对应当时证据。三次有效审阅后仍有问题的稿件以【附保留意见】标记，不属于正式定稿。先读保留意见再看正文。',
  ...sections].join('\n\n'))
