import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { ReaderFact } from '../server/reader/reports.ts'
import type { Point } from './plot.ts'
import { Select, Source, SourceText, Table, time, value } from './shared.tsx'

export function Chart({
  points,
  unit,
  title,
  children,
}: {
  points: Point[]
  unit: string
  title: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const id = useId()
  const [table, setTable] = useState(false)
  const [failed, setFailed] = useState(false)
  const showTable = table || failed || !points.some((p) => p.value !== null)
  useEffect(() => {
    if (showTable) return
    let dispose: (() => void) | undefined,
      active = true
    import('./plot.ts')
      .then(({ draw }) => {
        if (active && ref.current) dispose = draw(ref.current, points)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
      dispose?.()
    }
  }, [showTable, points])
  const first = points[0],
    last = points.at(-1)
  return (
    <figure className="chart">
      <figcaption>
        <div className="between">
          <strong>
            {title}（{unit}）
          </strong>
          {!failed && points.some((p) => p.value !== null) && (
            <button
              type="button"
              className="link"
              aria-controls={id}
              aria-label={(table ? '查看图表' : '查看数据表') + ' · ' + title}
              onClick={() => setTable(!table)}
            >
              {table ? '查看图表' : '查看数据表'}
            </button>
          )}
        </div>
        {first && last && (
          <span className="meta">
            {first.label} 为 {value(first.value, unit)}
            {points.length > 1 && (
              <>
                ，{last.label} 为 {value(last.value, unit)}
              </>
            )}
            {points.some((p) => p.value === null) && '。部分报告期缺值。'}
          </span>
        )}
      </figcaption>
      <div id={id}>
        {failed && <p role="status">无法载入图表，已改用等价数据表。</p>}
        {showTable ? children : <div ref={ref} aria-hidden="true" className="plot" />}
      </div>
    </figure>
  )
}

export function Reference({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [open, setOpen] = useState(false)
  if (typeof HTMLDialogElement === 'undefined' || !HTMLDialogElement.prototype.showModal)
    return (
      <details>
        <summary>来源与口径 · {label}</summary>
        {children}
      </details>
    )
  return (
    <>
      <button
        type="button"
        className="link"
        aria-haspopup="dialog"
        aria-label={'来源与口径 · ' + label}
        onClick={(e) => {
          e.currentTarget.focus()
          setOpen(true)
          ref.current?.showModal()
        }}
      >
        来源与口径
      </button>
      <dialog ref={ref} aria-labelledby={id} onClose={() => setOpen(false)}>
        <div className="between">
          <h1 id={id}>来源与口径</h1>
          <form method="dialog">
            <button>关闭</button>
          </form>
        </div>
        <p>
          <strong>{label}</strong>
        </p>
        {open && children}
      </dialog>
    </>
  )
}

export function FactTable({ facts, title }: { facts: ReaderFact[]; title: string }) {
  const revisions = facts.some((f) => f.before !== null || f.revision !== null)
  return (
    <Table
      title={title}
      headers={['指标与口径', '报告期', '数值', '前值', ...(revisions ? ['修订前', '修订幅度'] : []), '数据来源']}
    >
      {facts.map((f) => (
        <tr key={f.observationId}>
          <th scope="row">
            {f.economy && !f.name.startsWith(f.economy) && f.economy} {f.name} {f.scope}
            <small>{f.basis}</small>
          </th>
          <td>{f.period}</td>
          <td className="num">{value(f.value, f.unit)}</td>
          <td className="num">{value(f.previous, f.unit)}</td>
          {revisions && (
            <>
              <td className="num">{value(f.before, f.unit)}</td>
              <td className="num">{value(f.revision, f.deltaUnit ?? '', true)}</td>
            </>
          )}
          <td>
            <Source url={f.url}>{f.source}</Source>
            <small>{f.locator}</small>
          </td>
        </tr>
      ))}
    </Table>
  )
}

export function FactSources({ facts, label }: { facts: ReaderFact[]; label: string }) {
  return (
    <Reference label={label}>
      <ol className="sources">
        {facts.map((f) => (
          <li key={f.observationId}>
            <strong>
              {f.economy && !f.name.startsWith(f.economy) && f.economy} {f.name} · {f.period} {f.scope}
            </strong>
            <p>
              {f.basis}，{value(f.value, f.unit)}。
              {f.revision !== null && <>修订 {value(f.revision, f.deltaUnit ?? '', true)}。</>}
            </p>
            <Source url={f.url}>{f.source}原文</Source>
            <small>
              {f.locator} · {f.vintage}{' '}
              {f.releasePeriod && f.releasePeriod !== f.period && ' · 发布批次 ' + f.releasePeriod}
            </small>
            <small>
              公布 {f.releasedAt ? time(f.releasedAt, true) : '时刻未核实'} · 可知 {time(f.knownAt, true)}
            </small>
            <small>
              <SourceText text={f.usage} />
            </small>
          </li>
        ))}
      </ol>
    </Reference>
  )
}

// Preserve the cited order and scope. Never line up revisions as separate periods.
function seriesFor(facts: ReaderFact[]) {
  const groups = new Map<string, ReaderFact[]>()
  for (const f of facts) {
    const key = JSON.stringify([f.indicatorId, f.scope, f.unit, f.basis])
    const group = groups.get(key) ?? []
    group.push(f)
    groups.set(key, group)
  }
  return Array.from(groups.values(), (g) => g.sort((a, b) => a.period.localeCompare(b.period))).sort(
    (a, b) => b.length - a.length,
  )
}

export function Evidence({
  facts,
  label,
  compact = false,
}: {
  facts: ReaderFact[]
  label: string
  compact?: boolean
}) {
  const groups = seriesFor(facts)
  const [index, setIndex] = useState(0)
  const series = groups[index] ?? groups[0]
  if (!series) return null
  const f = series[0]
  const title = (item: ReaderFact) => [item.economy, item.name, item.scope, item.basis].filter(Boolean).join(' · ')
  const points = series.map((x) => ({
    label: series.some((other) => other.period === x.period && other.observationId !== x.observationId)
      ? x.period + ' ' + x.vintage
      : x.period,
    value: x.value,
  }))
  return (
    <div className="evidence">
      {!compact && groups.length > 1 && (
        <Select
          label="图表指标"
          selected={String(index)}
          empty={null}
          options={Object.fromEntries(groups.map(([item], i) => [i, title(item)]))}
          onChange={(v) => setIndex(+v)}
        />
      )}
      <Chart title={title(f)} unit={f.unit} points={points}>
        <FactTable facts={series} title={label + ' · 图表数据'} />
      </Chart>
      <div className="between meta">
        <span>来源　{f.source}</span>
        <FactSources facts={series} label={title(f)} />
      </div>
    </div>
  )
}
