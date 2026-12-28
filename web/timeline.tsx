import { Fragment, useId, useMemo, useState, type ReactNode } from 'react'
import { Chart } from './evidence.tsx'

// Treat periods as source-calendar labels. For a daily series the rolling
// interval ends on the latest observation and excludes the same day N months ago.
// For monthly/quarterly observations use complete reporting periods instead.
function monthDistance(end: string, period: string) {
  const month = (p: string) =>
    Number(p.slice(0, 4)) * 12 + (p[5] === 'Q' ? Number(p[6]) * 3 : Number(p.slice(5, 7)))
  return month(end) - month(period) - Number(period.slice(8) > end.slice(8))
}

type Period = { period: string; value: number | null; second?: number | null }

// Supply observations in period order, with a common scope and basis.
export function Timeline<T extends Period>({
  rows,
  title,
  unit,
  legend,
  children,
}: {
  rows: T[]
  title: string
  unit: string
  legend?: ReactNode
  children: (shown: T[]) => ReactNode
}) {
  const id = useId()
  const end = rows.at(-1)?.period ?? ''
  const spans = useMemo(() => {
    const choices = end.includes('Q') ? [12, 24] : end.length === 7 ? [6, 12, 24] : [1, 3, 6, 12]
    const distance = rows.map((p) => monthDistance(end, p.period))
    const ranges = new Map<number, number>()
    for (const count of choices) {
      const start = distance.findIndex((d) => d < count)
      if (start > 0 && start < rows.length - 1 && ![...ranges.values()].includes(start))
        ranges.set(count, start)
    }
    ranges.set(0, 0)
    return ranges
  }, [rows, end])
  const [selection, choose] = useState<number | null>(null)
  const months = selection !== null && spans.has(selection) ? selection : spans.has(12) ? 12 : 0
  const start = spans.get(months) ?? 0
  const shown = useMemo(() => rows.slice(start), [rows, start])
  const points = useMemo(
    () =>
      shown.map((p) => ({ label: p.period, value: p.value, ...('second' in p ? { second: p.second } : {}) })),
    [shown],
  )
  const label = (count: number) => (count === 0 ? '全部' : count % 12 ? count + '个月' : count / 12 + '年')
  if (!rows.length) return <p role="status">暂无可用观测。</p>
  return (
    <Chart
      title={title}
      unit={unit}
      legend={legend}
      points={points}
      controls={
        <div className="data-interval">
          {spans.size > 1 && (
            <fieldset>
              <legend className="sr-only">图表和数据表的时间范围</legend>
              {[...spans.keys()].map((count) => (
                <label key={count} htmlFor={id + '-' + count}>
                  <input
                    type="radio"
                    name={id}
                    value={count}
                    id={id + '-' + count}
                    checked={count === months}
                    onChange={() => choose(count)}
                  />
                  {label(count)}
                </label>
              ))}
            </fieldset>
          )}
          <span role="status" className="meta">
            {shown.length > 1 && (
              <>
                {shown[0].period} 至 {end}　{shown.length} 期
              </>
            )}
            {shown.some((p) => p.value === null || ('second' in p && p.second == null)) && '　部分报告期缺值'}
          </span>
        </div>
      }
    >
      <Fragment key={months}>{children(shown)}</Fragment>
    </Chart>
  )
}
