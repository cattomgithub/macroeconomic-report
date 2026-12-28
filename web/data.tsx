import { useMemo, useRef, useState } from 'react'
import { tableFeatures, rowPaginationFeature, createPaginatedRowModel, useTable } from '@tanstack/react-table'
import type {
  ReaderIndicator,
  ReaderMarket,
  ReaderPoint,
  ReaderSeries,
  ReaderVersion,
} from '../server/reader/markets.ts'
import { Reference } from './evidence.tsx'
import { Spark } from './brief.tsx'
import { Timeline } from './timeline.tsx'
import {
  encode,
  eventHref,
  Feedback,
  Keyword,
  metricHref,
  replay,
  search,
  Select,
  Source,
  SourceText,
  Table,
  time,
  useRead,
  useTitle,
  value,
} from './shared.tsx'

const features = tableFeatures({ rowPaginationFeature, paginatedRowModel: createPaginatedRowModel() })
const columns = [
  { accessorKey: 'period', header: '报告期' },
  { accessorKey: 'value', header: '数值' },
  { accessorKey: 'knownAt', header: '可知时间' },
  { id: 'source', header: '版本与来源' },
]

function Provenance({ entry: v }: { entry: ReaderVersion }) {
  return (
    <li>
      <strong>
        {v.name}　{value(v.value, v.unit)}
      </strong>
      {v.conflict && <p className="warn">有来源冲突，未用于计算。</p>}
      <p>
        {v.basis}
        {v.adjustment !== '不适用' && !v.basis.includes(v.adjustment) && '，' + v.adjustment}
        {v.annualized && !v.basis.includes('折年') && '，折年'}
      </p>
      {(v.previous !== null || v.before !== null) && (
        <p>
          前值 {value(v.previous, v.unit)}
          {v.before !== null && '，修订前 ' + value(v.before, v.unit)}
        </p>
      )}
      <Source url={v.url}>{v.source} 原文</Source>
      <small>{v.locator}</small>
      <small>
        发布批次 {v.releasePeriod}　版本 <span lang="en">{v.vintage}</span>
      </small>
      <small>
        <SourceText text={v.usage} />
      </small>
      <small>
        官方公布 {v.releasedAt ? time(v.releasedAt, true) : '时刻未核实'}　可知时间 {time(v.knownAt, true)}
      </small>
    </li>
  )
}

export function HistoryTable({ rows, indicator }: { rows: ReaderPoint[]; indicator: ReaderIndicator }) {
  const data = useMemo(() => rows.slice().reverse(), [rows])
  const table = useTable({
    features,
    columns,
    data,
    initialState: { pagination: { pageIndex: 0, pageSize: 20 } },
  })
  return (
    <>
      <Table
        title={[indicatorLabel(indicator) + '（' + indicator.unit + '）', rows[0].scope, rows[0].basis]
          .filter(Boolean)
          .join('，')}
        headers={columns.map((c) => c.header)}
      >
        {table.getRowModel().rows.map(({ original: r }) => (
          <tr key={r.period}>
            <th scope="row">{r.period}</th>
            <td className={r.reason ? 'data-gap' : 'num'}>{r.reason ?? value(r.value, indicator.unit)}</td>
            <td>{r.knownAt ? time(r.knownAt, true) : '未记录'}</td>
            <td>
              <Reference label={[indicator.name, r.period, r.scope].filter(Boolean).join('　')}>
                {r.selected && (
                  <ul className="sources" role="list">
                    <Provenance entry={r.selected} />
                  </ul>
                )}
                {!!r.alternatives.length && (
                  <>
                    <h2>其他批次</h2>
                    <ul className="sources" role="list">
                      {r.alternatives.map((v, i) => (
                        <Provenance key={i} entry={v} />
                      ))}
                    </ul>
                  </>
                )}
                {!!r.inputs.length && (
                  <>
                    <h2>计算依据</h2>
                    <p>{indicator.basis}</p>
                    <ul className="sources" role="list">
                      {r.inputs.map((v, i) => (
                        <Provenance key={i} entry={v} />
                      ))}
                    </ul>
                  </>
                )}
                {r.reason && <p>{r.reason}</p>}
              </Reference>
              {!!r.alternatives.length && <small>另有 {r.alternatives.length} 个批次</small>}
            </td>
          </tr>
        ))}
      </Table>
      {table.getPageCount() > 1 && (
        <div className="actions">
          <button
            type="button"
            aria-disabled={!table.getCanPreviousPage()}
            onClick={() => table.getCanPreviousPage() && table.previousPage()}
          >
            上一页
          </button>
          <span role="status">
            第 {table.state.pagination.pageIndex + 1} 页，共 {table.getPageCount()} 页
          </span>
          <button
            type="button"
            aria-disabled={!table.getCanNextPage()}
            onClick={() => table.getCanNextPage() && table.nextPage()}
          >
            下一页
          </button>
        </div>
      )}
    </>
  )
}

function indicatorLabel(i: ReaderIndicator) {
  return i.economy !== '全球' && !i.name.startsWith(i.economy) ? i.economy + ' ' + i.name : i.name
}

function Series({
  series,
  market,
  asOf,
  historical,
}: {
  series: ReaderSeries
  market?: ReaderMarket
  asOf: string
  historical: boolean
}) {
  const { indicator: i, points, reason, next } = series
  const [group, setGroup] = useState('0')
  const options = useMemo(() => {
    const groups = new Map<string, ReaderPoint[]>()
    for (const p of points) {
      const key = [p.scope, p.basis].filter(Boolean).join('，')
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push(p)
    }
    return [...groups.entries()].reverse()
  }, [points])
  const selection = options[+group] ?? options[0]
  const recent = selection?.[1].at(-1)
  // A new release can land between the market and series reads. Only attach
  // the change and freshness flag when both responses refer to this point.
  const quote =
    market &&
    recent &&
    recent.period === market.period &&
    recent.knownAt === market.knownAt &&
    recent.value === market.value &&
    recent.basis === market.basis
      ? market
      : undefined
  const source = recent?.selected
  const name = indicatorLabel(i)
  useTitle(name + ' | 宏观数据')
  return (
    <section className="ruled data-series">
      <div className="data-header">
        <h2>{name}</h2>
        {recent && (
          <div className="data-reading" aria-live="polite" aria-atomic="true">
            {!recent.reason && <strong>{value(recent.value, i.unit)}</strong>}
            <span>{recent.period}</span>
            {recent.reason ? (
              <span className="warn">{recent.reason}</span>
            ) : (
              <>
                {quote?.change != null && (
                  <span>
                    较 {quote.previousPeriod}{' '}
                    <b className={!quote.change ? undefined : quote.change > 0 ? 'up' : 'down'}>
                      {value(quote.change, quote.changeUnit, true)}
                    </b>
                  </span>
                )}
                {source?.previous != null && <span>前值 {value(source.previous, i.unit)}</span>}
                {source?.before != null && <span>修订前 {value(source.before, i.unit)}</span>}
              </>
            )}
          </div>
        )}
      </div>
      <div className="meta data-unit">
        <span>{['日', '周', '月', '季', '年'].includes(i.frequency) ? i.frequency + '频' : i.frequency}</span>
        <span>{selection?.[0] ?? i.basis}</span>
        {(!recent || recent.reason) && <span>单位 {i.unit}</span>}
        <span>
          来源{' '}
          {source?.url && !source.conflict ? <Source url={source.url}>{source.source}</Source> : i.source}
        </span>
        {quote?.stale && <strong className="warn">数据已过期</strong>}
      </div>
      {reason && <p className="notice">{reason}</p>}
      {options.length > 1 && (
        <Select
          label="统计范围与口径"
          options={Object.fromEntries(options.map(([k], index) => [index, k]))}
          selected={group}
          onChange={setGroup}
          empty={null}
        />
      )}
      {historical && (
        <p className="data-history">
          历史截点　<time dateTime={asOf}>{time(asOf, true)}</time>（北京时间）
        </p>
      )}
      {selection && (
        <Timeline key={group} rows={selection[1]} title={i.name + '，' + selection[0]} unit={i.unit}>
          {(shown) => <HistoryTable rows={shown} indicator={i} />}
        </Timeline>
      )}
      <div className="data-timing meta">
        {recent?.knownAt && (
          <span>
            可知时间 <time dateTime={recent.knownAt}>{time(recent.knownAt, true)}</time>
          </span>
        )}
        {next && (
          <span>
            下次公布{' '}
            <a href={eventHref(next)}>
              {next.period} 期，{next.date || next.plannedAt ? '预计 ' : ''}
              {next.plannedAt ? (
                <time dateTime={next.plannedAt}>{time(next.plannedAt)}</time>
              ) : next.date ? (
                next.date + '（' + next.zone + '，时间待定）'
              ) : (
                '日期待定'
              )}
            </a>
            {next.attribution && '　' + next.attribution}
          </span>
        )}
      </div>
    </section>
  )
}

function SelectSeries({ id, asOf, market }: { id: string; asOf: string; market?: ReaderMarket }) {
  const load = useRead<ReaderSeries>('series/' + encode(id) + (asOf ? '?asOf=' + encode(asOf) : ''))
  const response = load.response
  return (
    <>
      <Feedback load={load} what="指标序列" />
      <div role="status" className="sr-only">
        {response && (
          <>
            {response.result.indicator.name}，
            {response.result.reason ?? (asOf ? '历史截点' : '最新修订') + time(response.asOf, true)}
          </>
        )}
      </div>
      {response && (
        <Series
          key={id + asOf}
          series={response.result}
          asOf={response.asOf}
          historical={!!asOf}
          market={asOf ? undefined : market}
        />
      )}
    </>
  )
}

function matches(i: ReaderIndicator, dimension: string, query: string) {
  return (
    (!dimension || i.dimension === dimension) &&
    [i.economy, i.name, i.basis, i.id, i.dimension, i.source]
      .join('')
      .toLowerCase()
      .replaceAll(/\s+/g, '')
      .includes(query.toLowerCase().replaceAll(/\s+/g, ''))
  )
}

function hasTrend(m: ReaderMarket) {
  return (m.spark?.filter((p) => p.value !== null).length ?? 0) > 2
}

function MarketTrend({ item }: { item: ReaderMarket }) {
  if (!item.spark || !hasTrend(item)) return <td className="meta">观测不足</td>
  const first = item.spark.find((p) => p.value !== null)!
  return (
    <td className="market-trend">
      <Spark rows={item.spark} />
      <span className="sr-only">
        {first.period} 为 {value(first.value, item.unit)}，{item.period} 为 {value(item.value, item.unit)}。
        {item.spark.some((p) => p.value === null) && '期间有缺值。'}
        可打开指标查看数据表。
      </span>
    </td>
  )
}

function Markets({ rows, asOf }: { rows: ReaderMarket[]; asOf: string }) {
  const [dimension, setDimension] = useState('')
  const [scope, setScope] = useState('')
  const [query, setQuery] = useState(search.get('q') ?? '')
  const filtered = rows.filter((m) => {
    if (!matches(m, dimension, query)) return false
    if (scope === 'stale') return m.stale
    if (scope === 'missing') return m.value === null
    return !scope || m.value !== null
  })
  const available = filtered.filter((m) => m.value !== null)
  const gaps = filtered.filter((m) => m.value === null)
  const compact = !scope && !query.trim() && !dimension && gaps.length > 0 && available.length > 0
  const missing = available.length === 0
  const withTrends = available.some(hasTrend)
  const counts = new Map<string, number>()
  for (const m of gaps) {
    const reason = m.reason ?? '暂无观测'
    counts.set(reason, (counts.get(reason) ?? 0) + 1)
  }
  const controls = useRef<HTMLElement>(null)
  function inspectGaps() {
    setScope('missing')
    controls.current?.querySelectorAll('select')[1]?.focus()
  }
  useTitle('跨资产观察 | 宏观数据')
  return (
    <div className={missing ? 'data-markets only-gaps' : 'data-markets'}>
      <search ref={controls} className="data-filters" aria-label="筛选跨资产指标">
        <Select
          label="维度"
          selected={dimension}
          options={[...new Set(rows.map((m) => m.dimension))]}
          onChange={setDimension}
        />
        <Select
          label="数据状态"
          selected={scope}
          options={{ observed: '有数值', stale: '数据已过期', missing: '缺失或受限' }}
          onChange={setScope}
        />
        <Keyword label="搜索指标或口径" query={query} onChange={setQuery} />
        <button
          type="button"
          className="link"
          aria-disabled={!query && !dimension && !scope}
          onClick={() => {
            if (!query && !dimension && !scope) return
            controls.current?.querySelector('input')?.focus()
            setQuery('')
            setDimension('')
            setScope('')
          }}
        >
          清除筛选
        </button>
      </search>
      <div className="between meta data-summary">
        <p role="status">
          {!rows.length ? (
            '暂无跨资产指标。'
          ) : !filtered.length ? (
            '没有符合条件的指标，请调整筛选。'
          ) : compact ? (
            <>
              {available.length} 项有数值，
              <button className="link" type="button" onClick={inspectGaps}>
                {gaps.length} 项缺失或受限
              </button>
            </>
          ) : (
            '共 ' + filtered.length + ' 个指标'
          )}
          {scope === 'observed' && filtered.some((m) => m.stale) && '（含已过期数据）'}
        </p>
        <span>
          查询时间 <time dateTime={asOf}>{time(asOf, true)}</time>
        </span>
      </div>
      {!!filtered.length && (
        <>
          <Table
            title="跨资产观察"
            headers={
              missing
                ? ['指标', '缺失原因', '来源']
                : [
                    '指标与交易日',
                    '数值',
                    '变动',
                    ...(withTrends ? ['近期走势'] : []),
                    '前次观测日',
                    '统计口径',
                    '来源与可知时间',
                  ]
            }
          >
            {(compact ? available : filtered).map((m) => (
              <tr key={m.id}>
                <th scope="row">
                  <a href={metricHref(m.id)}>{m.name}</a>
                  <small>{missing ? m.basis : (m.period ?? '暂无交易日')}</small>
                </th>
                <td className={m.reason ? 'data-gap' : 'num'}>
                  {m.reason ?? value(m.value, m.unit.includes('/') ? '' : m.unit)}
                  {m.unit.includes('/') && !m.reason && <small>{m.unit}</small>}
                  {m.stale && <small className="warn">数据已过期</small>}
                </td>
                {!missing && (
                  <>
                    <td className="num">
                      <span className={!m.change ? undefined : m.change > 0 ? 'up' : 'down'}>
                        {value(m.change, m.changeUnit.includes('/') ? '' : m.changeUnit, true)}
                        {m.changeUnit.includes('/') && m.change !== null && <small>{m.changeUnit}</small>}
                      </span>
                    </td>
                    {withTrends && <MarketTrend item={m} />}
                    <td className="market-prior">{m.previousPeriod ?? '暂无'}</td>
                    <td className="market-basis">{m.basis}</td>
                  </>
                )}
                <td>
                  {m.source}
                  {m.knownAt && (
                    <small>
                      <time dateTime={m.knownAt}>{time(m.knownAt, true)}</time>
                    </small>
                  )}
                </td>
              </tr>
            ))}
            {compact && (
              <tr className="market-gaps">
                <th scope="row">
                  <button type="button" className="link" onClick={inspectGaps}>
                    查看 {gaps.length} 项缺口
                  </button>
                </th>
                <td colSpan={withTrends ? 6 : 5}>
                  {[...counts].map(([reason, n]) => reason + ' ' + n + ' 项').join('，')}
                </td>
              </tr>
            )}
          </Table>
          {!missing && (
            <p className="meta">
              交易日按来源当地日期。变动以可比的前次观测为准，可能跨越多个交易日。
              {withTrends && '走势显示最近最多 30 期。'}
            </p>
          )}
        </>
      )}
    </div>
  )
}

function Cutoff({ onChange }: { onChange: (asOf: string) => void }) {
  const [entered, setEntered] = useState('')
  const [message, setMessage] = useState('')
  const stamp = useRef<HTMLInputElement>(null)
  const request = useRef(0)
  function latest() {
    request.current++
    onChange('')
    setEntered('')
    setMessage('')
    stamp.current?.form?.reset()
  }
  async function apply() {
    const field = stamp.current!
    const raw = field.value
    const seq = ++request.current
    if (!raw) {
      latest()
      return
    }
    try {
      const temporal =
        (globalThis as { Temporal?: typeof import('temporal-polyfill').Temporal }).Temporal ??
        (await import('temporal-polyfill')).Temporal
      if (seq !== request.current) return
      const instant = temporal.PlainDateTime.from(raw).toZonedDateTime('Asia/Shanghai').toInstant()
      if (instant.epochMilliseconds > Date.now()) throw new RangeError()
      onChange(instant.toString({ smallestUnit: 'millisecond' }))
      setMessage('')
    } catch (e) {
      if (seq !== request.current) return
      setMessage(
        e instanceof RangeError
          ? '请输入不晚于当前时间的有效北京时间。'
          : '日期组件读取失败，请重试或查看最新修订。',
      )
      field.focus()
    }
  }
  return (
    <form
      className="data-cutoff"
      action="/data"
      method="get"
      aria-label="查询历史截点"
      onSubmit={(e) => {
        e.preventDefault()
        void apply()
      }}
    >
      <div className="field">
        <label htmlFor="asOf">历史截点（北京时间）</label>
        <input
          type="datetime-local"
          name="asOf"
          id="asOf"
          step="1"
          ref={stamp}
          aria-invalid={!!message}
          onChange={(e) => {
            request.current++
            setMessage('')
            setEntered(e.currentTarget.value)
          }}
          aria-describedby={message ? 'date-error' : undefined}
          onInvalid={() => setMessage('请完整填写北京时间。')}
        />
        {/* At high text zoom the native control may only show part of the time. */}
        {entered && (
          <small className="data-entered" aria-hidden="true">
            输入值 {entered.replace('T', ' ')}
          </small>
        )}
      </div>
      <div className="actions">
        <button type="submit">按截点查看</button>
        <button type="button" className="link" onClick={latest}>
          查看最新修订
        </button>
      </div>
      <div id="date-error" role="alert" className="warn">
        {message}
      </div>
    </form>
  )
}

function Catalog({ rows, markets }: { rows: ReaderIndicator[]; markets: ReaderMarket[] }) {
  const [economy, setEconomy] = useState('')
  const [dimension, setDimension] = useState('')
  const [query, setQuery] = useState(search.get('q') ?? '')
  const preferred =
    !replay && markets.some((m) => m.id === 'us.ust.10y' && m.value !== null) ? 'us.ust.10y' : ''
  const [id, setId] = useState(search.get('metric') ?? preferred)
  const [asOf, setAsOf] = useState('')
  const filtered = rows
    .filter((i) => (!economy || i.economy === economy) && matches(i, dimension, query))
    .sort((a, b) => Number(!!a.reason) - Number(!!b.reason))
  const selected = filtered.find((i) => i.id === id) ?? filtered[0]
  const controls = useRef<HTMLElement>(null)
  const labels = useMemo(() => {
    const counts = new Map<string, number>()
    for (const row of rows) {
      const label = indicatorLabel(row)
      counts.set(label, (counts.get(label) ?? 0) + 1)
    }
    return new Map(
      rows.map((row) => {
        const label = indicatorLabel(row)
        return [row.id, counts.get(label)! > 1 ? label + '（' + row.basis + '）' : label]
      }),
    )
  }, [rows])
  return (
    <div className="data-layout">
      <search ref={controls} className="data-filters" aria-label="筛选宏观指标">
        <Select
          label="经济体"
          selected={economy}
          options={[...new Set(rows.map((i) => i.economy))]}
          onChange={setEconomy}
        />
        <Select
          label="维度"
          selected={dimension}
          options={[...new Set(rows.map((i) => i.dimension))]}
          onChange={setDimension}
        />
        <Keyword label="搜索指标或口径" query={query} onChange={setQuery} />
        {selected && (
          <div className="data-chooser">
            <Select
              label="指标"
              selected={selected.id}
              options={Object.fromEntries(filtered.map((i) => [i.id, labels.get(i.id)!]))}
              onChange={setId}
              empty={null}
            />
          </div>
        )}
        <button
          type="button"
          className="link"
          aria-disabled={!query && !dimension && !economy}
          onClick={() => {
            if (!query && !dimension && !economy) return
            controls.current?.querySelector('input')?.focus()
            setQuery('')
            setEconomy('')
            setDimension('')
          }}
        >
          清除筛选
        </button>
      </search>
      {id && !rows.some((i) => i.id === id) && (
        <p className="notice" role="alert">
          目录中没有链接指定的指标，请另选。
        </p>
      )}
      <div role="status" className={filtered.length ? 'sr-only' : 'data-empty'}>
        {filtered.length
          ? '共 ' + filtered.length + ' 个指标，已有观测优先'
          : '没有符合条件的指标，请调整筛选。'}
      </div>
      {selected && (
        <SelectSeries id={selected.id} asOf={asOf} market={markets.find((m) => m.id === selected.id)} />
      )}
      <div hidden={!selected}>
        <Cutoff onChange={setAsOf} />
      </div>
    </div>
  )
}

export function DataPage() {
  const load = useRead<{ indicators: ReaderIndicator[]; markets: ReaderMarket[] }>('data')
  const snapshot = load.response
  const cross = search.get('view') === 'markets'
  return (
    <>
      <div className="between data-heading">
        <h1>宏观数据</h1>
        <nav aria-label="数据栏目" className="data-tabs">
          <a href="/data" aria-current={!cross ? 'page' : undefined}>
            指标序列
          </a>
          <a href="/data?view=markets" aria-current={cross ? 'page' : undefined}>
            跨资产观察
          </a>
        </nav>
      </div>
      <Feedback load={load} what="指标目录" />
      {snapshot &&
        (cross ? (
          <Markets rows={snapshot.result.markets} asOf={snapshot.asOf} />
        ) : (
          <Catalog rows={snapshot.result.indicators} markets={snapshot.result.markets} />
        ))}
    </>
  )
}
