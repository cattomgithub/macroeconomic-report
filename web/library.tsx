import { useState } from 'react'
import type { frontPage } from '../server/reader/desk.ts'
import type { ReaderItem } from '../server/reader/reports.ts'
import { Evidence } from './evidence.tsx'
import { lead, Notice } from './reader.tsx'
import { EventList } from './operations.tsx'
import {
  eventHref,
  Feedback,
  Keyword,
  long,
  metricHref,
  names,
  reportHref,
  search,
  Select,
  state,
  time,
  useRead,
  value,
  versionName,
} from './shared.tsx'

function Markets({ markets }: { markets: ReturnType<typeof frontPage>['markets'] }) {
  const [expanded, setExpanded] = useState(false)
  const rows = markets.filter((m) => m.value !== null).slice(0, 4)
  if (!rows.length)
    return (
      <p className="notice">
        暂无可展示行情。<a href="/data?view=markets">查看跨资产数据缺口</a>
      </p>
    )
  const date = rows.every((m) => m.period === rows[0].period) && rows[0].period
  const stale = rows.every((m) => m.stale)
  return (
    <section className="ticker">
      <div className="between meta">
        <h2>市场概览</h2>
        <span>
          {date ? '交易日 ' + date + ' · ' : ''}较上次观测{stale && <strong className="warn"> · 数据已过期</strong>}
        </span>
        <a href="/data?view=markets">跨资产观察</a>
      </div>
      <ul className={expanded ? 'expanded' : ''} id="quotes">
        {rows.map((m) => (
          <li key={m.id}>
            <a href={metricHref(m.id)}>
              <span>
                {m.name}
                {!date && ' · ' + m.period}
                {!stale && m.stale && ' · 已过期'}
              </span>
              <strong>{value(m.value, m.unit.includes('/') ? '' : m.unit)}</strong>
              <span className={m.change === null || !m.change ? 'meta' : m.change > 0 ? 'up' : 'down'}>
                {m.change === null
                  ? '暂无可比值'
                  : value(m.change, m.changeUnit.includes('/') ? '' : m.changeUnit, true)}
              </span>
            </a>
          </li>
        ))}
      </ul>
      {rows.length > 2 && (
        <button
          type="button"
          className="mobile-only link"
          aria-expanded={expanded}
          aria-controls="quotes"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? '收起行情' : '展开全部行情'}
        </button>
      )}
    </section>
  )
}

function ReportList({ items, brief = false }: { items: ReaderItem[]; brief?: boolean }) {
  return (
    <ul className="report-list">
      {items.map((r) => (
        <li key={r.id}>
          <div className="meta">
            {names[r.kind]} · {r.period}　
            {r.warning ? <strong className="warn">{r.warning}</strong> : versionName(r.version)}
          </div>
          <h3>
            <a href={reportHref(r)}>{r.title}</a>
          </h3>
          {!brief && !r.warning && <p>{lead(r.summary)}</p>}
        </li>
      ))}
    </ul>
  )
}

export function Home() {
  const load = useRead<ReturnType<typeof frontPage>>('home')
  const page = load.response?.result
  const latest = page?.latest
  const pending =
    page?.edition && !['published', 'with_reservations'].includes(page.edition.state) ? page.edition : null
  const deeper = page?.reports.filter((x) => long(x) && x.id !== latest?.id).slice(0, 5) ?? []
  const chart =
    latest?.parts.find((p) => p.kind === 'body' && p.evidence.length) ??
    latest?.parts.find((p) => p.evidence.length)
  const news = page?.calendar.filter((e) => e.flash) ?? []
  const upcoming =
    page?.calendar.filter((e) => !e.flash && ['scheduled', 'time_pending', 'date_pending'].includes(e.state)) ?? []
  return (
    <>
      <h1 className="sr-only">全球宏观研究首页</h1>
      <Feedback load={load} what="首页" />
      {page && (
        <>
          <Markets markets={page.markets} />
          {news[0] && (
            <a className="mobile-only" href={eventHref(news[0])}>
              快讯 · {news[0].name} · {state(news[0].state)}
            </a>
          )}
          <div className="front">
            <div>
              {latest ? (
                <article className="feature">
                  <div className="byline">
                    <strong>
                      {names[latest.kind]} · {latest.period}
                    </strong>
                    <span>
                      {latest.version ? '发布' : '可读'} {time(latest.availableAt)}
                    </span>
                  </div>
                  <h2>
                    <a href={reportHref(latest)}>{latest.title}</a>
                  </h2>
                  <Notice item={latest} />
                  <p className="opening">{lead(latest.summary)}</p>
                  <div className="actions">
                    <a href={reportHref(latest)} className="primary">
                      {long(latest) ? '阅读速览' : '阅读报告'}
                    </a>
                    {long(latest) && <a href={reportHref(latest, '#full')}>阅读全文</a>}
                  </div>
                  {chart && <Evidence facts={chart.evidence} label={chart.heading} compact />}
                </article>
              ) : (
                <section>
                  <h2>当期报告</h2>
                  <p>
                    暂无可读报告。<a href="/settings">查看出刊安排与任务</a>
                  </p>
                </section>
              )}
              {(pending || (page.lastDaily && page.lastDaily.id !== latest?.id)) && (
                <section className="ruled">
                  <h2>日报</h2>
                  {pending && (
                    <p className="warn">
                      {pending.report.period} · {state(pending.state)}
                      {pending.overdue && '，已过目标时间'}　<a href="/settings">查看进度</a>
                    </p>
                  )}
                  {page.lastDaily && (
                    <p>
                      {page.lastDaily.period}　<a href={reportHref(page.lastDaily)}>{page.lastDaily.title}</a>
                      {page.lastDaily.warning && ' · ' + page.lastDaily.warning}
                    </p>
                  )}
                </section>
              )}
            </div>
            <aside>
              <section>
                <div className="between">
                  <h2>事件快讯</h2>
                  <a href="/calendar?view=flash">全部快讯</a>
                </div>
                {news.length ? <EventList rows={news.slice(0, 4)} brief /> : <p>暂无已核验快讯。</p>}
              </section>
              <section className="ruled">
                <div className="between">
                  <h2>即将公布</h2>
                  <a href="/calendar">经济日历</a>
                </div>
                {upcoming.length ? <EventList rows={upcoming.slice(0, 4)} brief /> : <p>暂无已确认日程。</p>}
              </section>
            </aside>
            <section className="ruled">
              <div className="between">
                <h2>深度研究</h2>
                <a href="/reports">全部报告</a>
              </div>
              {deeper.length ? <ReportList items={deeper} brief /> : <p>暂无其他周报、月报或季报。</p>}
            </section>
          </div>
        </>
      )}
    </>
  )
}

export function Archive() {
  const load = useRead<ReaderItem[]>('reports')
  const [kind, setKind] = useState(search.get('kind') ?? '')
  const [period, setPeriod] = useState('')
  const [topic, setTopic] = useState('')
  const [query, setQuery] = useState('')
  const reports = load.response?.result ?? []
  const results = reports.filter(
    (r) =>
      (!kind || r.kind === kind) &&
      (!period || r.period === period) &&
      (!topic || r.topics.includes(topic)) &&
      [r.period, r.title, r.summary, r.changes, ...r.topics]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  return (
    <>
      <h1>研究报告</h1>
      <search aria-label="筛选报告" className="filters">
        <Select label="报告类型" options={names} selected={kind} onChange={setKind} />
        <Select
          label="期次"
          selected={period}
          options={[...new Set(reports.map((r) => r.period))]}
          onChange={setPeriod}
        />
        <Select
          label="研究主题"
          options={[...new Set(reports.flatMap((r) => r.topics))]}
          selected={topic}
          onChange={setTopic}
        />
        <Keyword label="搜索标题或摘要" query={query} onChange={setQuery} />
        <button
          type="button"
          onClick={() => {
            setKind('')
            setPeriod('')
            setTopic('')
            setQuery('')
          }}
        >
          清除筛选
        </button>
      </search>
      <Feedback load={load} what="报告目录" />
      {load.response && (
        <section className="narrow">
          <h2 className="sr-only">报告目录</h2>
          <p role="status" className="meta">
            {!reports.length
              ? '暂无可读报告。'
              : results.length
                ? '共 ' + results.length + ' 篇，按可读时间倒序排列'
                : '没有符合条件的报告，请调整筛选。'}
          </p>
          <ReportList items={results} />
        </section>
      )}
    </>
  )
}

export function Review() {
  const load = useRead<ReaderItem[]>('reports')
  const [asset, setAsset] = useState('')
  const [kind, setKind] = useState('')
  const reports = load.response?.result.filter((x) => x.allocations.length) ?? []
  const results = reports.filter(
    (r) => (!kind || kind === r.kind) && (!asset || r.allocations.some((a) => a.asset === asset)),
  )
  return (
    <>
      <h1>观点复盘</h1>
      <search className="filters" aria-label="筛选配置观点">
        <Select
          label="资产类别"
          options={[...new Set(reports.flatMap((r) => r.allocations.map((a) => a.asset)))]}
          selected={asset}
          onChange={setAsset}
        />
        <Select
          label="报告类型"
          options={Object.fromEntries(reports.map((r) => [r.kind, names[r.kind]]))}
          selected={kind}
          onChange={setKind}
        />
      </search>
      <Feedback load={load} what="配置观点" />
      {load.response && (
        <p className="meta" role="status">
          {results.length
            ? '共 ' + results.length + ' 期 · 以下为宏观环境判断，未计入资产回报。'
            : '暂无符合条件的配置观点。'}
        </p>
      )}
      {results.map((item) => {
        const next = reports.find((r) => r.previous?.id === item.id && r.previous.version === item.version)
        return (
          <section className="ruled narrow" key={item.id}>
            <h2>
              <a href={reportHref(item)}>
                {item.period} {names[item.kind]} · {item.title}
              </a>
            </h2>
            <Notice item={item} />
            <p className="meta">
              {versionName(item.version)} · 截止 {time(item.cutoff)}
            </p>
            <p>{item.changes}</p>
            <ul className="views">
              {item.allocations
                .filter((a) => !asset || a.asset === asset)
                .map((v) => {
                  const old = item.previous?.allocations.find((a) => a.asset === v.asset)
                  return (
                    <li key={v.position}>
                      <h3>
                        {v.asset}　{v.stance ?? '见原文'}
                      </h3>
                      <p>{v.text}</p>
                      <div className="actions">
                        <a href={reportHref(item, '#part-' + v.position)}>查看{v.asset}本期证据</a>
                        {old && item.previous ? (
                          <a href={reportHref(item.previous, '#part-' + old.position)}>
                            上期{v.asset} · {item.previous.period} · {old.stance ?? '查看依据'}
                          </a>
                        ) : (
                          <span>暂无可核对的上期观点</span>
                        )}
                      </div>
                      <small>后续结果　{v.outcome ?? '尚无验证记录'}</small>
                    </li>
                  )
                })}
            </ul>
            {next && (
              <a href={reportHref(next)}>
                查看后续复盘 · {next.period} {versionName(next.version)}
              </a>
            )}
          </section>
        )
      })}
    </>
  )
}
