import { useEffect, useRef } from 'react'
import type { Brief } from '../server/reader/briefs.ts'
import { Timeline } from './timeline.tsx'
import {
  Feedback,
  metricHref,
  search,
  Source,
  SourceText,
  Table,
  time,
  useRead,
  useTitle,
  value,
} from './shared.tsx'
import {
  briefCopy,
  briefHref,
  changeScale,
  changeUnit,
  difference,
  isRate,
  latestPair,
  periodLabel,
  qualifier,
} from './briefCopy.ts'
import { Icon } from './icon.tsx'

export function Spark({ rows }: { rows?: { period: string; value: number | null }[] }) {
  const ref = useRef<HTMLSpanElement>(null)
  const enough = rows && rows.filter((row) => row.value !== null).length > 2
  useEffect(() => {
    if (!enough) return
    let dispose: (() => void) | undefined,
      active = true
    import('./plot.ts')
      .then(({ draw }) => {
        if (active && ref.current)
          dispose = draw(
            ref.current,
            rows.map((r) => ({ label: r.period, value: r.value })),
          )
      })
      .catch(() => {
        /* The adjacent quote and link to the full series remain available. */
      })
    return () => {
      active = false
      dispose?.()
    }
  }, [rows, enough])
  return enough ? <span className="mini" aria-hidden="true" ref={ref} /> : null
}

export function BriefList({ items, compact = false }: { items: Brief[]; compact?: boolean }) {
  return (
    <ul role="list" className={compact ? 'bulletins compact' : 'bulletins'}>
      {items.map((item) => {
        const { title, prose } = briefCopy(item)
        const last = latestPair(item)
        return (
          <li key={item.id}>
            <a href={briefHref(item)}>
              <div>
                <div className="bulletin-date meta">
                  <time dateTime={last.period}>{periodLabel(last.period)}</time> {qualifier(item)}
                </div>
                <h3>{title}</h3>
                {!compact && <p>{prose}</p>}
              </div>
              <Spark rows={item.rows.map((p) => ({ period: p.period, value: p.a }))} />
            </a>
          </li>
        )
      })}
    </ul>
  )
}

function Latest({ item }: { item: Brief }) {
  const last = latestPair(item)
  return (
    <div className="pair-legend">
      <span>
        {item.names[0]} <b>{value(last.a, item.unit)}</b>
      </span>
      <span>
        {item.names[1]} <b>{value(last.b, item.unit)}</b>
      </span>
    </div>
  )
}
export function BriefFigure({ item, detail = true }: { item: Brief; detail?: boolean }) {
  const rows = item.rows.map((p) => ({ period: p.period, value: p.a, second: p.b }))
  return (
    <div className="pair-figure">
      <Timeline key={item.id} title={item.topic} unit={item.unit} rows={rows} legend={<Latest item={item} />}>
        {(shown) => (
          <Table
            title={item.topic + '（' + item.unit + '）'}
            headers={[isRate(item) ? '交易日' : '报告期', ...item.names]}
          >
            {shown
              .slice()
              .reverse()
              .map((p) => (
                <tr key={p.period}>
                  <th scope="row">{p.period}</th>
                  <td className="num">{value(p.value, item.unit)}</td>
                  <td className="num">{value(p.second, item.unit)}</td>
                </tr>
              ))}
          </Table>
        )}
      </Timeline>
      <div className="between source-line meta">
        <span>来源　{item.url ? <Source url={item.url}>{item.source}</Source> : item.source}</span>
        {!detail && (
          <a href={briefHref(item)}>
            查看简报
            <Icon name="chevron-right" />
          </a>
        )}
      </div>
    </div>
  )
}

function ReadBrief({ item, items }: { item: Brief; items: Brief[] }) {
  const last = latestPair(item)
  const prev = item.rows.at(-2)!
  const { title, prose } = briefCopy(item)
  return (
    <div className="front reading-brief">
      <article>
        <header>
          <div className="byline">
            <a href="/reports?view=briefs">数据简报</a>
            <time dateTime={last.period}>{periodLabel(last.period)}</time>
            {qualifier(item)}
          </div>
          <h1 className="issue-title">{title}</h1>
          <p className="opening">{prose}</p>
        </header>
        <h2>{item.topic}</h2>
        <BriefFigure item={item} />
        <section className="brief-comparison">
          <h2>本期与上期</h2>
          <Table title={item.topic + '变动'} headers={['指标', last.period, prev.period, '变动']}>
            {(['a', 'b'] as const).map((column, i) => (
              <tr key={column}>
                <th scope="row">
                  <a href={metricHref(item.ids[i])}>{item.names[i]}</a>
                </th>
                <td className="num">{value(last[column], item.unit)}</td>
                <td className="num">{value(prev[column], item.unit)}</td>
                <td className="num">
                  {value(difference(last[column], prev[column], changeScale(item)), changeUnit(item), true)}
                </td>
              </tr>
            ))}
          </Table>
          {item.basis.map((basis, i) => (
            <p className="meta" key={i}>
              {item.names[i]}　{basis}
            </p>
          ))}
          <p className="meta">
            <SourceText text={item.usage} />
          </p>
          <p className="meta">
            本期两项数据均可查的时间为 {time(item.knownAt, true)}。简报按入库数据自动整理，随修订更新。
          </p>
        </section>
      </article>
      {items.length > 1 && (
        <aside>
          <h2>其他简报</h2>
          <BriefList compact items={items.filter((i) => i.id !== item.id)} />
        </aside>
      )}
    </div>
  )
}

export function BriefReader() {
  const load = useRead<Brief[]>('briefs')
  const item = load.response?.result.find((x) => x.id === search.get('brief'))
  useTitle(item ? briefCopy(item).title : '数据简报')
  return (
    <>
      <Feedback load={load} what="数据简报" />
      {item ? (
        <ReadBrief item={item} items={load.response!.result} />
      ) : (
        <>
          <h1>数据简报</h1>
          {load.response && (
            <p>
              这组数据暂无可比记录。<a href="/reports">查看其他报告</a>
            </p>
          )}
        </>
      )}
    </>
  )
}
