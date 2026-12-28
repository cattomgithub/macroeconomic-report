import type { ReaderFact, ReaderPart, ReaderReport } from '../server/reader/reports.ts'

// A citation can appear in the summary, body, chart and appendix. Compare
// its immutable observation once, keeping unlike series in separate rows.
function citations(parts: ReaderPart[]) {
  const byId = new Map<number, ReaderFact>()
  for (const part of parts) for (const fact of part.evidence) byId.set(fact.observationId, fact)
  const bySeries = new Map<string, ReaderFact[]>()
  for (const f of byId.values()) {
    const key = JSON.stringify([f.indicatorId, f.scope, f.basis, f.unit, f.period, f.source])
    const group = bySeries.get(key) ?? []
    group.push(f)
    bySeries.set(key, group)
  }
  return bySeries
}

function sameCitations(before: ReaderFact[], after: ReaderFact[]) {
  const ids = new Set(before.map((f) => f.observationId))
  return ids.size === after.length && after.every((f) => ids.has(f.observationId))
}

// Named templates have stable headings. Older free-form reports can repeat
// a generic heading, so match each occurrence individually.
function chapters(parts: ReaderPart[]) {
  const counts = new Map<string, number>()
  const result = new Map<string, ReaderPart>()
  for (const part of parts) {
    const label = JSON.stringify([part.kind, part.heading])
    const index = counts.get(label) ?? 0
    counts.set(label, index + 1)
    result.set(label + index, part)
  }
  return result
}

export function reportChanges(prior: ReaderReport, current: ReaderReport) {
  const oldFacts = citations(prior.parts)
  const newFacts = citations(current.parts)
  const facts = Array.from(new Set([...newFacts.keys(), ...oldFacts.keys()]), (key) => ({
    key,
    before: oldFacts.get(key) ?? [],
    after: newFacts.get(key) ?? [],
  })).filter(({ before, after }) => !sameCitations(before, after))
  const notices = [
    ...new Set(
      facts.flatMap(({ before, after }) =>
        [...before, ...after].filter((f) => f.usage).map((f) => f.source + '　' + f.usage),
      ),
    ),
  ]
  const oldParts = chapters(prior.parts)
  const newParts = chapters(current.parts)
  const sections = Array.from(new Set([...newParts.keys(), ...oldParts.keys()]), (key) => {
    const before = oldParts.get(key)
    const after = newParts.get(key)
    const text = before?.text !== after?.text
    const evidence = !sameCitations(before?.evidence ?? [], after?.evidence ?? [])
    return { key, before, after, text, evidence }
  }).filter(({ text, evidence }) => text || evidence)
  const assets = new Set([...current.allocations, ...prior.allocations].map((v) => v.asset))
  const stances = Array.from(assets, (asset) => ({
    asset,
    before: prior.allocations.find((v) => v.asset === asset),
    after: current.allocations.find((v) => v.asset === asset),
  }))
  return { facts, notices, sections, stances }
}
