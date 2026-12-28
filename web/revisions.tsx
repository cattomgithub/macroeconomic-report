import { useRef, useState } from 'react'
import type { ReaderFact, ReaderPart, ReaderReport } from '../server/reader/reports.ts'
import { reportChanges } from './reportChanges.ts'
import {
  encode,
  Feedback,
  reportHref,
  Source,
  SourceText,
  Table,
  time,
  useRead,
  value,
  versionName,
} from './shared.tsx'

type Edition = ReaderReport['versions'][number]
type Heading = 'h2' | 'h3'
const label = (n: number | null) => (n === 1 ? '首发版' : versionName(n))

function Values({ facts, edition }: { facts: ReaderFact[]; edition: string }) {
  if (!facts.length) return <td className="meta">未引用</td>
  return (
    <td>
      {facts.map((f) => (
        <div key={f.observationId}>
          <strong>{value(f.value, f.unit)}</strong>
          <small>
            {f.vintage === 'first' ? (
              '初值'
            ) : f.vintage === 'second' ? (
              '二次估计'
            ) : (
              <span lang="en">{f.vintage}</span>
            )}
            {f.releasedAt ? '，公布于' : '，可知于'}{' '}
            <time dateTime={f.releasedAt ?? f.knownAt}>{time(f.releasedAt ?? f.knownAt)}</time>
          </small>
          <Source url={f.url}>
            查看原文
            <span className="sr-only">
              　{f.source} {f.name} {f.basis} {f.period} {edition} <span lang="en">{f.vintage}</span>
            </span>
          </Source>
        </div>
      ))}
    </td>
  )
}

function TextVersion({ item, part }: { item: ReaderReport; part?: ReaderPart }) {
  const title = label(item.version)
  if (!part) return <div>{title}无此章节</div>
  return (
    <div>
      <a href={reportHref(item, part.kind === 'summary' ? '' : '#part-' + part.position)}>
        查看{title}原文<span className="sr-only">　{part.heading}</span>
      </a>
      <p>
        <SourceText text={part.text} />
      </p>
    </div>
  )
}

function Comparison({ item, base, heading: Title }: { item: ReaderReport; base: Edition; heading: Heading }) {
  const result = useRef<HTMLDivElement>(null)
  const query = new URLSearchParams({ version: String(base.version), asOf: item.availableAt })
  const load = useRead<ReaderReport>('reports/' + encode(item.id) + '?' + query)
  const prior = load.response?.result
  const valid =
    prior &&
    prior.id === item.id &&
    prior.version === base.version &&
    prior.cutoff === base.cutoff &&
    prior.publishedAt === base.publishedAt
  const diff = valid && reportChanges(prior, item)
  const oldLabel = label(base.version)
  const currentLabel = label(item.version)
  return (
    <div ref={result} tabIndex={-1} className="version-result">
      <Feedback load={load} what={oldLabel} focusTarget={result} />
      {prior && !valid && <p role="alert">返回的报告与所选版本不符，无法对照。请收起版本对照后重新展开。</p>}
      <p role="status" className="meta">
        {diff && (
          <>
            {oldLabel}与{currentLabel}对照，{diff.sections.length} 处章节改动，{diff.facts.length}{' '}
            组引用变化。
          </>
        )}
      </p>
      {diff && (
        <>
          <div className="version-tables">
            {diff.facts.length > 0 && (
              <div className="changed-facts">
                <Table title="引用数据变化" headers={['指标、口径与报告期', oldLabel, currentLabel]}>
                  {diff.facts.map(({ key, before, after }) => {
                    const f = after[0] ?? before[0]
                    return (
                      <tr key={key}>
                        <th scope="row">
                          {f.economy && !f.name.startsWith(f.economy) && f.economy} {f.name} {f.scope}
                          <small>{f.basis}</small>
                          <small>
                            {f.period}　{f.source}
                          </small>
                          <small>
                            {!before.length ? '新增引用' : !after.length ? '不再引用' : '更新引用'}
                          </small>
                        </th>
                        <Values facts={before} edition={oldLabel} />
                        <Values facts={after} edition={currentLabel} />
                      </tr>
                    )
                  })}
                </Table>
                {diff.notices.map((notice) => (
                  <small key={notice}>
                    <SourceText text={notice} />
                  </small>
                ))}
              </div>
            )}
            {diff.stances.length > 0 && (
              <div className="changed-stances">
                <Table title="配置倾向对照" headers={['资产', oldLabel, currentLabel]}>
                  {diff.stances.map(({ asset, before, after }) => (
                    <tr key={asset}>
                      <th scope="row">{asset}</th>
                      {[before, after].map((view, i) => (
                        <td key={i}>
                          {view ? (
                            <a href={reportHref(i ? item : prior, '#part-' + view.position)}>
                              <span className="sr-only">
                                {asset} {i ? currentLabel : oldLabel}依据　
                              </span>
                              {view.stance ?? '见原文'}
                            </a>
                          ) : (
                            '未涉及'
                          )}
                          {!!i && after?.stance && before?.stance && after.stance !== before.stance && (
                            <strong>　有调整</strong>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </Table>
              </div>
            )}
          </div>
          {diff.sections.length > 0 && <Title>章节改动</Title>}
          {diff.sections.map(({ key, before, after, text, evidence }) => (
            <details className="version-section" key={key}>
              <summary>
                {after?.heading ?? before?.heading}　
                <span className="meta">
                  {!before
                    ? '新增'
                    : !after
                      ? '删除'
                      : text && evidence
                        ? '文字与引用'
                        : text
                          ? '文字'
                          : '引用'}
                </span>
              </summary>
              <div className="version-passages">
                <TextVersion item={prior} part={before} />
                <TextVersion item={item} part={after} />
              </div>
            </details>
          ))}
        </>
      )}
    </div>
  )
}

export function Revisions({ item, heading }: { item: ReaderReport; heading: Heading }) {
  const [open, setOpen] = useState(false)
  const [first, setFirst] = useState(false)
  const versions = item.versions.filter((v) => v.version < (item.version ?? 0))
  const previous = versions.at(-1)
  if (!item.version || !previous) return null
  const base = first ? versions[0] : previous
  const { revision } = item
  const verdict = revision ? (revision.changed ? '核心判断改变' : '核心判断不变') : '本版修订'
  return (
    <div className="revision">
      <p>
        <strong>{verdict}</strong>
        {item.changes.startsWith(verdict) ? item.changes.slice(verdict.length) : '　' + item.changes}
      </p>
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary>版本对照与章节改动</summary>
        {revision &&
          (revision.mode === 'full' ? (
            <details className="reviewed-sections">
              <summary>全文重新研究，已复核 {revision.headings.length} 节</summary>
              <p>{revision.headings.join('、')}</p>
            </details>
          ) : (
            <p>局部修订。已复核{revision.headings.join('、')}。</p>
          ))}
        {versions.length > 1 && (
          <div className="view-options" role="group" aria-label="对照版本">
            <button type="button" className="link" aria-pressed={!first} onClick={() => setFirst(false)}>
              与上一版对照
            </button>
            <button type="button" className="link" aria-pressed={first} onClick={() => setFirst(true)}>
              与首发版对照
            </button>
          </div>
        )}
        {open && <Comparison item={item} base={base} heading={heading} />}
      </details>
    </div>
  )
}
