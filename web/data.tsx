import { useMemo, useRef, useState } from 'react'
import { tableFeatures, rowPaginationFeature, createPaginatedRowModel, useTable } from '@tanstack/react-table'
import type {
  ReaderIndicator,
  ReaderMarket,
  ReaderPoint,
  ReaderSeries,
  ReaderVersion,
} from '../server/reader/markets.ts'
import { Chart, Reference } from './evidence.tsx'
import {
  encode,
  eventHref,
  Feedback,
  Keyword,
  metricHref,
  search,
  Select,
  Source,
  SourceText,
  Table,
  time,
  useRead,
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
        {v.name} · {v.vintage}　{value(v.value, v.unit)}
      </strong>
      {v.conflict && <p className="warn">有来源冲突，未用于计算。</p>}
      <p>
        {v.basis} · {v.adjustment}
        {v.annualized && ' · 折年'} · 发布批次 {v.releasePeriod}
      </p>
      <p>
        前值 {value(v.previous, v.unit)}
        {v.before !== null && ' · 修订前 ' + value(v.before, v.unit)}
      </p>
      <Source url={v.url}>{v.source}原文</Source>
      <small>{v.locator}</small>
      <small>
        <SourceText text={v.usage} />
      </small>
      <small>
        官方公布 {v.releasedAt ? time(v.releasedAt, true) : '时刻未核实'} · 可知 {time(v.knownAt, true)}
      </small>
    </li>
  )
}

function HistoryTable({ rows, indicator }: { rows: ReaderPoint[]; indicator: ReaderIndicator }) {
  const data = useMemo(() => rows.slice().reverse(), [rows])
  const table = useTable({ features, columns, data, initialState: { pagination: { pageIndex: 0, pageSize: 20 } } })
  return (
    <>
      <Table
        title={indicator.name + '（' + indicator.unit + '）· 最近报告期在前'}
        headers={columns.map((c) => c.header)}
      >
        {table.getRowModel().rows.map(({ original: r }) => (
          <tr key={r.period}>
            <th scope="row">
              {r.period} {r.scope}
              <small>{r.basis}</small>
            </th>
            <td className="num">{r.reason ?? value(r.value, indicator.unit)}</td>
            <td>{r.knownAt ? time(r.knownAt, true) : '未记录'}</td>
            <td>
              {r.selected && (
                <span>
                  {r.selected.vintage} · {r.selected.source}
                </span>
              )}
              {!!r.alternatives.length && <small>另有 {r.alternatives.length} 个批次</small>}
              <Reference label={indicator.name + ' · ' + r.period + ' ' + (r.scope ?? '')}>
                {r.selected && (
                  <ul className="sources">
                    <Provenance entry={r.selected} />
                  </ul>
                )}
                {!!r.alternatives.length && (
                  <>
                    <h2>其他批次</h2>
                    <ul className="sources">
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
                    <ul className="sources">
                      {r.inputs.map((v, i) => (
                        <Provenance key={i} entry={v} />
                      ))}
                    </ul>
                  </>
                )}
                {r.reason && <p>{r.reason}</p>}
              </Reference>
            </td>
          </tr>
        ))}
      </Table>
      {table.getPageCount() > 1 && (
        <div className="actions">
          <button type="button" aria-disabled={!table.getCanPreviousPage()} onClick={() => table.previousPage()}>
            上一页
          </button>
          <span role="status">
            第 {table.state.pagination.pageIndex + 1} 页，共 {table.getPageCount()} 页
          </span>
          <button type="button" aria-disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}>
            下一页
          </button>
        </div>
      )}
    </>
  )
}

function Series({ series }: { series: ReaderSeries }) {
  const { indicator: i, points, reason, next } = series
  const [group, setGroup] = useState('0')
  const options = useMemo(() => {
    const groups = new Map<string, ReaderPoint[]>()
    for (const p of points) {
      const key = [p.scope, p.basis].filter(Boolean).join(' · ')
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push(p)
    }
    return [...groups.entries()].reverse()
  }, [points])
  const selection = options[+group] ?? options[0]
  return (
    <section className="ruled">
      <h2>
        {i.economy} · {i.name}
      </h2>
      <p>
        {i.frequency}频 · {i.basis} · 单位 {i.unit}
      </p>
      <p className="meta">来源　{i.source}</p>
      {next && (
        <p>
          下次公布　
          <a href={eventHref(next)}>
            {next.period} ·{' '}
            {next.plannedAt
              ? time(next.plannedAt)
              : next.date
                ? next.date + '（' + next.zone + '，时间待定）'
                : '日期待定'}
          </a>{' '}
          {next.attribution}
        </p>
      )}
      {reason && (
        <p className="notice" role="status">
          {reason}
        </p>
      )}
      {options.length > 1 && (
        <Select
          label="统计范围与口径"
          options={Object.fromEntries(options.map(([k], index) => [index, k]))}
          selected={group}
          onChange={setGroup}
          empty={null}
        />
      )}
      {selection && (
        <Chart
          key={group}
          title={i.name + ' · ' + selection[0]}
          unit={i.unit}
          points={selection[1].map((p) => ({ label: p.period, value: p.value }))}
        >
          <HistoryTable rows={selection[1]} indicator={i} />
        </Chart>
      )}
    </section>
  )
}

function SelectSeries({ id, asOf }: { id: string; asOf: string }) {
  const load = useRead<ReaderSeries>('series/' + encode(id) + (asOf ? '?asOf=' + encode(asOf) : ''))
  const series = load.response?.result
  return (
    <>
      <Feedback load={load} what="指标序列" />
      <div role="status" className="meta">
        {series &&
          series.indicator.name +
            ' · ' +
            series.points.length +
            ' 条记录 · ' +
            (asOf ? '历史截点 ' : '最新修订，截至 ') +
            time(load.response!.asOf, true)}
      </div>
      {series && <Series key={id + asOf} series={series} />}
    </>
  )
}

function Markets({ rows }: { rows: ReaderMarket[] }) {
  return (
    <>
      <p>日频观察按来源当地交易日列示。变动相对表中前次观测，未必是相邻交易日。</p>
      <Table title="跨资产观察" headers={['指标', '交易日', '数值', '变动', '前次观测日', '可知时间与来源']}>
        {rows.map((m) => (
          <tr key={m.id}>
            <th scope="row">
              <a href={metricHref(m.id)}>{m.name}</a>
              <small>{m.basis}</small>
            </th>
            <td>
              {m.period ?? '暂无'}
              {m.stale && <small className="warn">数据已过期</small>}
            </td>
            <td className="num">{m.reason ?? value(m.value, m.unit)}</td>
            <td className="num">{value(m.change, m.changeUnit, true)}</td>
            <td>{m.previousPeriod ?? '暂无'}</td>
            <td>
              {m.knownAt ? time(m.knownAt, true) : '未记录'}
              <small>
                {m.source} {m.zone}
              </small>
            </td>
          </tr>
        ))}
      </Table>
    </>
  )
}

function Catalog({ rows }: { rows: ReaderIndicator[] }) {
  const [economy, setEconomy] = useState('')
  const [dimension, setDimension] = useState('')
  const [query, setQuery] = useState('')
  const [id, setId] = useState(search.get('metric') ?? '')
  const [asOf, setAsOf] = useState('')
  const [message, setMessage] = useState('')
  const stamp = useRef<HTMLInputElement>(null)
  const request = useRef(0)
  const filtered = rows
    .filter(
      (i) =>
        (!economy || i.economy === economy) &&
        (!dimension || dimension === i.dimension) &&
        [i.name, i.basis, i.id].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => Number(!!a.reason) - Number(!!b.reason))
  const selected = filtered.find((i) => i.id === id) ?? filtered[0]
  function latest() {
    request.current++
    setAsOf('')
    setMessage('')
    if (stamp.current) stamp.current.value = ''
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
      setAsOf(instant.toString({ smallestUnit: 'millisecond' }))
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
    <>
      <search className="filters" aria-label="筛选宏观指标">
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
        <button
          type="button"
          onClick={() => {
            setQuery('')
            setEconomy('')
            setDimension('')
          }}
        >
          清除筛选
        </button>
      </search>
      <p role="status" className="meta">
        {filtered.length
          ? '共 ' + filtered.length + ' 个指标，当前有观测的排在前面。'
          : '没有符合条件的指标，请调整筛选。'}
      </p>
      {id && !rows.some((i) => i.id === id) && (
        <p className="notice" role="alert">
          目录中没有链接指定的指标，请在下方另选。
        </p>
      )}
      {selected && (
        <Select
          label="指标"
          selected={selected.id}
          options={Object.fromEntries(filtered.map((i) => [i.id, [i.economy, i.name, i.basis].join(' · ')]))}
          onChange={setId}
          empty={null}
        />
      )}
      <form
        className="filters"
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
            onChange={() => {
              request.current++
              setMessage('')
            }}
            aria-describedby={message ? 'date-error' : undefined}
            onInvalid={() => setMessage('请完整填写北京时间。')}
          />
        </div>
        <button type="submit">按截点查看</button>
        <button type="button" className="link" onClick={latest}>
          查看最新修订
        </button>
      </form>
      <div id="date-error" role="alert" className="warn">
        {message}
      </div>
      {selected && <SelectSeries id={selected.id} asOf={asOf} />}
    </>
  )
}

export function DataPage() {
  const load = useRead<{ indicators: ReaderIndicator[]; markets: ReaderMarket[] }>('data')
  const data = load.response?.result
  const cross = search.get('view') === 'markets'
  return (
    <>
      <div className="between">
        <h1>宏观数据</h1>
        <nav aria-label="数据栏目" className="actions">
          <a href="/data" aria-current={!cross ? 'page' : undefined}>
            指标序列
          </a>
          <a href="/data?view=markets" aria-current={cross ? 'page' : undefined}>
            跨资产观察
          </a>
        </nav>
      </div>
      <Feedback load={load} what="指标目录" />
      {data && (cross ? <Markets rows={data.markets} /> : <Catalog rows={data.indicators} />)}
    </>
  )
}
