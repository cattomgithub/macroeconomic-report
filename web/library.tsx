import { useState } from 'react'
import type { Brief } from '../server/reader/briefs.ts'
import { BriefFigure, BriefList, Spark } from './brief.tsx'
import { briefCopy, briefHref, latestPair, periodLabel, qualifier } from './briefCopy.ts'
import { Icon } from './icon.tsx'
import type { frontPage } from '../server/reader/desk.ts'
import type { ReaderItem } from '../server/reader/reports.ts'
import { Timeline } from './timeline.tsx'
import { HistoryTable } from './data.tsx'
import type { ReaderSeries } from '../server/reader/markets.ts'
import { Evidence } from './evidence.tsx'
import { lead, Notice, PhraseTitle } from './reader.tsx'
import { upcomingEvent } from './operations.tsx'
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

type HomePage = ReturnType<typeof frontPage>
type Market = HomePage['markets'][number]

function Quote({ item: m, selected, choose }: { item: Market; selected: boolean; choose: () => void }) {
  const unit = (s: string) => (s.includes('/') ? '' : s === 'bp' ? '基点' : s)
  const direction = !m.change ? 'meta' : m.change > 0 ? 'up' : 'down'
  const region = m.id.split('.')[0]
  const displayName = m.id === 'us.ust.10y_2y' ? '美债 10Y−2Y' : m.name
  const symbol = m.dimension === '外汇' ? m.name.slice(0, 3) : region.toUpperCase()
  return (
    <li className={selected ? 'selected-quote' : undefined}>
      <button
        type="button"
        className="link choose-quote"
        aria-label={'查看' + displayName + '走势'}
        aria-pressed={selected}
        onClick={choose}
      />
      <span className={'market-symbol symbol-' + region} aria-hidden="true">
        {symbol}
      </span>
      <span className="quote-text">
        <a className="quote-name" href={metricHref(m.id)}>
          {displayName}
        </a>
        <span className="quote-value">
          <b>{value(m.value, unit(m.unit))}</b>
          <span className={direction}>
            {m.change === null ? '暂无可比值' : value(m.change, unit(m.changeUnit), true)}
          </span>
        </span>
        <span className="quote-when">
          <time dateTime={m.period!}>{m.period}</time>
          {m.stale && <strong className="warn">数据已过期</strong>}
        </span>
      </span>
      <Spark rows={m.spark} />
    </li>
  )
}

function MarketChart({ quote, asOf }: { quote: Market; asOf: string }) {
  const load = useRead<ReaderSeries>(
    'series/' + encodeURIComponent(quote.id) + '?asOf=' + encodeURIComponent(asOf),
  )
  const series = load.response?.result
  const latest = series?.points.at(-1)
  const matching =
    latest?.period === quote.period && latest?.knownAt === quote.knownAt && latest?.value === quote.value
  const rows = series?.points.filter((p) => p.basis === latest?.basis && p.scope === latest?.scope)
  return (
    <div className="market-chart">
      <Feedback load={load} what={quote.name + '走势'} />
      {series &&
        rows &&
        (matching && rows.length ? (
          <>
            <Timeline key={quote.id} rows={rows} title={quote.name} unit={quote.unit}>
              {(shown) => <HistoryTable rows={shown} indicator={series.indicator} />}
            </Timeline>
            <div className="between source-line meta">
              <span>
                {quote.name}　{quote.source}
                {quote.change !== null && quote.previousPeriod && (
                  <span className="sr-only">
                    　较 {quote.previousPeriod} {value(quote.change, quote.changeUnit, true)}
                  </span>
                )}
              </span>
              <a href={metricHref(quote.id)}>
                完整序列
                <Icon name="chevron-right" />
              </a>
            </div>
          </>
        ) : (
          <p>
            {series.reason ?? '报价与历史序列未能对齐。'} <a href={metricHref(quote.id)}>核对原始数据</a>
          </p>
        ))}
    </div>
  )
}

function Markets({ markets, asOf, show }: { markets: Market[]; asOf: string; show: boolean }) {
  const [selection, select] = useState<string | null>(show ? '' : null)
  const [expanded, setExpanded] = useState(false)
  const [view, choose] = useState('概览')
  const available = markets.filter((m) => m.value !== null)
  const groups: Record<string, Market[]> = {
    概览: available,
    国债: available.filter((m) => m.dimension !== '外汇' && m.unit === '%'),
    外汇: available.filter((m) => m.dimension === '外汇'),
    利差: available.filter((m) => m.unit === 'bp' || m.unit === '基点'),
  }
  const all = groups[view]
  const rows = expanded ? all : all.slice(0, 4)
  const selected = selection === null ? null : (rows.find((m) => m.id === selection) ?? rows[0])
  if (!available.length)
    return (
      <p className="meta">
        暂无可展示行情。<a href="/data?view=markets">查看缺失原因</a>
      </p>
    )
  return (
    <section className="ticker" aria-label="市场概览">
      <div className="between market-heading">
        <div className="market-title">
          <h2>
            <a href="/data?view=markets">
              全球市场
              <Icon name="chevron-right" />
            </a>
          </h2>
          <div className="view-options" role="group" aria-label="行情分类">
            {Object.entries(groups).map(
              ([label, items]) =>
                items.length > 0 && (
                  <button
                    type="button"
                    className="link"
                    key={label}
                    aria-pressed={view === label}
                    onClick={() => {
                      choose(label)
                      setExpanded(false)
                      select('')
                    }}
                  >
                    {label}
                  </button>
                ),
            )}
          </div>
        </div>
        <div className="quote-tools">
          <span>较上次观测</span>
          {all.length > 2 && (
            <button
              type="button"
              className={all.length > 4 ? 'link' : 'link mobile-only'}
              aria-expanded={expanded}
              aria-controls="quotes"
              onClick={() => {
                setExpanded(!expanded)
                if (expanded) select(show ? '' : null)
              }}
            >
              {expanded ? '收起行情' : '展开全部行情'}
              <Icon name="chevron-down" />
            </button>
          )}
        </div>
      </div>
      <ul id="quotes" className={expanded ? 'expanded' : ''} role="list">
        {rows.map((m) => (
          <Quote item={m} key={m.id} selected={m.id === selected?.id} choose={() => select(m.id)} />
        ))}
      </ul>
      {selected && <MarketChart key={selected.id} quote={selected} asOf={asOf} />}
      <span role="status" className="sr-only">
        {selected?.name}
        {view}可查 {all.length} 项。变动相对上次观测，迷你图为最近最多 30 次观测的走势。
      </span>
    </section>
  )
}

function Dispatches({ rows, flash = false }: { rows: HomePage['calendar']; flash?: boolean }) {
  const sources = [...new Set(rows.map((r) => r.attribution).filter(Boolean))]
  return (
    <section className="dispatch">
      <div className="between">
        <h2>{flash ? '事件快讯' : '经济日历'}</h2>
        <a href={flash ? '/calendar?view=flash' : '/calendar?view=upcoming'} className="more">
          {flash ? '全部快讯' : '全部日程'}
          <Icon name="chevron-right" />
        </a>
      </div>
      <ul role="list">
        {rows.map((r) => {
          const date = r.time ? time(r.time) : r.date
          return (
            <li key={r.family + r.period}>
              <a href={eventHref(r)}>
                {r.time && date ? (
                  <time dateTime={r.time} className="diary-day">
                    <span className="sr-only">{date.slice(0, 4)}年</span>
                    <span>{Number(date.slice(5, 7))}月</span>
                    <b>{date.slice(8, 10)}</b>
                  </time>
                ) : (
                  <span className="meta">{date ? date + ' ' + r.zone : '日期待定'}</span>
                )}
                <div>
                  <strong>{r.name}</strong>
                  <span className="dispatch-note">
                    {r.period}
                    {r.status === 'holiday' ? '　假期调整' : ''}
                    {flash && '　' + state(r.state)}
                    {r.overdue && '，延迟'}
                  </span>
                </div>
                {r.time && date && <span className="hour">{date.slice(11)}</span>}
              </a>
            </li>
          )
        })}
      </ul>
      {!rows.length && <p>暂无已确认日程。</p>}
      {sources.map((source) => (
        <small key={source}>部分日程{source}</small>
      ))}
    </section>
  )
}

function Highlight({ items }: { items: Brief[] }) {
  const [key, change] = useState('')
  const current = items.find((b) => b.id === key) ?? items[0]
  const { title, prose } = briefCopy(current)
  const period = latestPair(current).period
  const shortNames: Record<string, string> = {
    treasury: '美债',
    japan: '日债',
    tokyo: '东京 CPI',
    prices: '中国 CPI',
    pmi: '中国 PMI',
    money: '中国货币',
    euro: '欧元区 HICP',
  }
  return (
    <article className="highlight">
      <div className="byline">
        <a className="section-link" href="/reports?view=briefs">
          数据简报
          <Icon name="chevron-right" />
        </a>
      </div>
      <div className="subject-switch" role="group" aria-label="切换简报">
        {items.map((item) => (
          <button
            className="link"
            type="button"
            key={item.id}
            aria-pressed={item.id === current.id}
            onClick={() => change(item.id)}
          >
            {shortNames[item.id] ?? item.topic}
          </button>
        ))}
      </div>
      <div className="byline">
        <time dateTime={period}>{periodLabel(period)}</time>
        {qualifier(current)}
      </div>
      <div aria-live="polite">
        <h2>
          <a href={briefHref(current)}>{title}</a>
        </h2>
        <p>{prose}</p>
      </div>
      <BriefFigure item={current} detail={false} />
    </article>
  )
}

function Published({ page }: { page: HomePage }) {
  const latest = page.latest!
  const chart =
    latest.parts.find((p) => p.kind === 'body' && p.evidence.length) ??
    latest.parts.find((p) => p.evidence.length)
  return (
    <article className="highlight">
      <header className="cover">
        <div className="byline">
          <a href="/reports">
            {names[latest.kind]}　{latest.period}
          </a>
          <span>
            {latest.version ? '发布' : '可读'} {time(latest.availableAt)}
          </span>
        </div>
        <h2>
          <a href={reportHref(latest)}>
            <PhraseTitle title={latest.title} />
          </a>
        </h2>
      </header>
      <Notice item={latest} />
      <p>{lead(latest.summary)}</p>
      <div className="actions">
        <a href={reportHref(latest)}>{long(latest) ? '阅读速览' : '阅读报告'}</a>
        {long(latest) && <a href={reportHref(latest, '#full')}>阅读全文</a>}
      </div>
      {chart && <Evidence facts={chart.evidence} label={chart.heading} compact />}
    </article>
  )
}

export function Home() {
  const load = useRead<HomePage>('home')
  const briefs = useRead<Brief[]>('briefs')
  const page = load.response?.result
  const items = briefs.response?.result
  const latest = page?.latest
  const pending =
    page?.edition && !['published', 'with_reservations'].includes(page.edition.state) ? page.edition : null
  const news = page?.calendar.filter((e) => e.flash) ?? []
  const upcoming = page?.calendar.filter(upcomingEvent) ?? []
  const others = page?.reports.filter((r) => r.id !== latest?.id) ?? []
  return (
    <>
      <h1 className="sr-only">全球宏观研究首页</h1>
      <Feedback load={load} what="首页" />
      {page && (
        <>
          <Markets markets={page.markets} asOf={load.response!.asOf} show={!latest} />
          <div className="front lead-layout">
            <div>
              {latest ? (
                <Published page={page} />
              ) : (
                <>
                  <Feedback load={briefs} what="数据简报" />
                  {items?.length ? (
                    <Highlight items={items} />
                  ) : (
                    items && (
                      <p>
                        暂无可读报告。<a href="/settings">查看出刊安排与任务</a>
                      </p>
                    )
                  )}
                </>
              )}
              {pending && (
                <p className="meta">
                  {pending.report.period} 日报{state(pending.state)}
                  {pending.overdue && '，已过目标时间'}。<a href="/settings">查看进度</a>
                </p>
              )}
              {pending && page.lastDaily && page.lastDaily.id !== latest?.id && (
                <p>
                  <a href={reportHref(page.lastDaily)}>
                    上一期日报　{page.lastDaily.period}　{page.lastDaily.title}
                  </a>
                </p>
              )}
            </div>
            <aside aria-label="快讯与日历">
              {news.length > 0 && <Dispatches rows={news.slice(0, 3)} flash />}
              <Dispatches rows={upcoming.slice(0, news.length ? 3 : 5)} />
            </aside>
          </div>
          {others.length > 0 ? (
            <section className="further">
              <div className="between">
                <h2>更多研究</h2>
                <a className="more" href="/reports">
                  全部报告
                  <Icon name="chevron-right" />
                </a>
              </div>
              <ReportList items={others.slice(0, 6)} brief />
            </section>
          ) : (
            items &&
            items.length > 1 && (
              <section className="further">
                <div className="between">
                  <h2>各地数据简报</h2>
                  <a className="more" href="/reports?view=briefs">
                    全部简报
                    <Icon name="chevron-right" />
                  </a>
                </div>
                <BriefList items={items.slice(1)} compact />
              </section>
            )
          )}
        </>
      )}
    </>
  )
}

function ReportList({ items, brief = false }: { items: ReaderItem[]; brief?: boolean }) {
  return (
    <ul className={brief ? 'report-list brief' : 'report-list'} role="list">
      {items.map((r) => (
        <li key={r.id}>
          <div className="issue-meta meta">
            <strong>{names[r.kind]}</strong>
            <span>{r.period}</span>
          </div>
          <div>
            <h3>
              <a href={reportHref(r)}>
                <PhraseTitle title={r.title} />
              </a>
            </h3>
            {r.warning && <strong className="warn">{r.warning}</strong>}
            {!brief && !r.warning && <p>{lead(r.summary)}</p>}
          </div>
          <div className="report-dates meta">
            <span>
              {r.version ? '发布 ' : '可读 '}
              <time dateTime={r.availableAt}>{time(r.availableAt)}</time>
            </span>
            {!r.warning && <span>{versionName(r.version)}</span>}
          </div>
        </li>
      ))}
    </ul>
  )
}

export function Archive() {
  const load = useRead<ReaderItem[]>('reports')
  const briefs = useRead<Brief[]>('briefs')
  const [kind, setKind] = useState(search.get('kind') ?? '')
  const [period, setPeriod] = useState('')
  const [topic, setTopic] = useState('')
  const [query, setQuery] = useState('')
  const reports = load.response?.result ?? []
  const showBriefs =
    search.get('view') === 'briefs' || (!search.has('view') && !kind && load.response && !reports.length)
  const entries = briefs.response?.result ?? []
  const matches = entries.filter(
    (b) =>
      (!topic || b.economy === topic) &&
      [b.topic, ...b.names, b.source, briefCopy(b).title]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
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
      <div className="between page-title">
        <h1>研究报告</h1>
        <nav className="section-tabs" aria-label="报告目录">
          <a href="/reports?view=reports" aria-current={!showBriefs ? 'page' : undefined}>
            研究报告
          </a>
          <a href="/reports?view=briefs" aria-current={showBriefs ? 'page' : undefined}>
            数据简报
          </a>
        </nav>
      </div>
      <Feedback load={load} what="报告目录" />
      {!load.response ? null : showBriefs ? (
        <section>
          <h2 className="sr-only">数据简报</h2>
          <search className="filters" aria-label="筛选简报">
            <Select
              label="经济体"
              options={[...new Set(entries.map((b) => b.economy))]}
              selected={topic}
              onChange={setTopic}
            />
            <Keyword label="搜索标题、指标或来源" query={query} onChange={setQuery} />
            <button
              className="link"
              type="button"
              onClick={() => {
                setTopic('')
                setQuery('')
              }}
            >
              清除筛选
            </button>
          </search>
          <Feedback load={briefs} what="数据简报" />
          {briefs.response && (
            <>
              <p className="meta" role="status">
                {matches.length
                  ? '共 ' + matches.length + ' 份，按入库数据自动整理。'
                  : '没有符合条件的简报。'}
              </p>
              <BriefList items={matches} />
            </>
          )}
        </section>
      ) : !reports.length ? (
        <p>
          尚无可读的研究报告。<a href="/reports?view=briefs">浏览数据简报</a>
        </p>
      ) : (
        <>
          <search aria-label="筛选报告" className="filters library-filters">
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
              className="link"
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

          {load.response && (
            <section className="catalog">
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
      )}
    </>
  )
}

export { Review } from './review.tsx'
