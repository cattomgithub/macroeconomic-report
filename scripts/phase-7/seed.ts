// Historical public measurements, simulated acquisition, writing, review
// and publication times. Never open an existing database for writing.
import { closeSync, existsSync, mkdirSync, openSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { openWriter, transaction } from '../../server/db.ts'
import { listEditions, publishDue } from '../../server/monitor/editions.ts'
import { processInputs } from '../../server/monitor/flashes.ts'
import { scheduleRevisions } from '../../server/monitor/revisions.ts'
import { readerReport } from '../../server/reader/reports.ts'
import { prepareTrial, slots } from '../../server/research/trial.ts'
import type { Evidence, Model } from '../../server/research/types.ts'
import { workOnce } from '../../server/research/worker.ts'
import { sampleReview } from '../../tests/phase-5/sample.ts'
import { manuscript } from '../phase-6/manuscript.ts'

export const issue = 'quarterly-2026-Q1'
export const first = '2026-05-18T23:51:00.000Z'
export const second = '2026-06-07T23:51:00.000Z'
export const after = '2026-06-08T02:00:00.000Z'

export function draftFor(e: Evidence) {
  const draft = JSON.parse(manuscript(e))
  const update = e.revision
  if (!update) return JSON.stringify(draft)
  const gdp = e.facts.filter((f) => f.family === 'JP-GDP').map((f) => f.id)
  const amended = update.baseVersion === 2
  const full = update.mode === 'full'
  const newData = amended
    ? '日本增长折年率下修，环比仍为正。'
    : '日本实际产出环比增加，增长能否延续仍待后续数据验证。'
  draft.title = amended ? '日本增长下修，需求复苏证据仍有限' : '日本产出回升，需求仍待验证'
  draft.changes = amended
    ? '核心判断改变。增长下修削弱了复苏假设，后续仍需验证内需。'
    : '核心判断不变。补入日本实际产出初值，尚不足以确认需求持续扩张。'
  if (!full) draft.sections = draft.sections.filter((p: { heading: string }) => update.headings.includes(p.heading))
  for (const part of draft.sections) {
    if (part.heading === '日本') {
      part.text = newData + '增长景气需分项印证。通胀、就业与消费、货币流动性、财政信用与外部贸易仍缺乏直接证据。'
      part.observations = gdp
    } else if (part.heading === '核心速览' || part.heading === '跨资产验证') {
      part.text =
        newData +
        (amended
          ? '需求扩张的解释减弱，仍缺可比的价格验证。'
          : '美债样本与日本增长发布时点不一致，暂不判断市场反应。') +
        '各类资产暂不判断。'
      part.observations = [...new Set([...gdp, ...part.observations])]
    } else if (part.heading === '债券') {
      part.text =
        '暂不判断。期限至下季。变化为增长依据转弱。依据是日本产出仍增长。反证是折年率下修。失效条件是产出转为收缩。\n验证结果 增长仍为正，但下修令持续扩张的解释减弱。'
      part.observations = [...gdp, ...part.observations]
    } else if (part.heading === '全球主题与市场定价' && amended) {
      part.text = '需求复苏仍欠支持。日本增长向下修订，单靠利率截面难以确定需求方向。'
      part.observations = [...gdp, ...part.observations]
    }
  }
  return JSON.stringify(draft)
}

export function discover(db: DatabaseSync, at: string) {
  return transaction(db, () => {
    processInputs(db, at, slots.quarterly)
    return scheduleRevisions(db, at)
  })
}

export async function runIssue(db: DatabaseSync, at: string, model?: Model) {
  const task = listEditions(db, at, issue).find((r) => !r.superseded)!
  let now = Date.parse(at)
  const result = await workOnce(db, {
    now: () => now,
    key: task.jobKey,
    maxCallsPerRole: 3,
    model: async (role, prompt) => {
      now += 60_000
      if (model) return model(role, prompt)
      return role === 'writer'
        ? draftFor(JSON.parse(prompt.split('\n').at(-1)!).evidence)
        : sampleReview('approved')
    },
  })
  publishDue(db, new Date(Math.max(now, Date.parse(task.targetAt))).toISOString(), task.jobKey)
  return result?.result
}

export async function replayUpdates(db: DatabaseSync) {
  prepareTrial(db)
  for (const at of [slots.quarterly, first, second]) {
    if (at !== slots.quarterly && discover(db, at).length !== 1) throw Error('missing_supplement')
    const result = await runIssue(db, at)
    if (result !== 'approved') throw Error('replay_failed_' + result)
  }
  const report = readerReport(db, issue, undefined, after)
  if (report?.version !== 3 || scheduleRevisions(db, after).length) throw Error('revision_mismatch')
  return {
    dataset: 'replay',
    simulation: '模拟采集时刻、判断和审阅，不调用外部模型',
    id: issue,
    versions: report.versions,
  }
}

if (import.meta.main) {
  process.umask(0o077)
  const [file, ...extra] = process.argv.slice(2)
  if (!file || file === ':memory:' || extra.length) throw Error('node scripts/phase-7/seed.ts NEW_FILE')
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  if (['-wal', '-shm', '-journal'].some((s) => existsSync(file + s))) throw Error('new_file_required')
  closeSync(openSync(file, 'wx', 0o600))
  const db = openWriter(file, 'replay')
  try {
    console.log(JSON.stringify(await replayUpdates(db), null, 2))
  } finally {
    db.close()
  }
}
