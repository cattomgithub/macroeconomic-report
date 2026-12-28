import { useState } from 'react'
import type { calendar, eventPage, operations } from '../server/reader/desk.ts'
import {
  eventHref,
  Feedback,
  Keyword,
  metricHref,
  names,
  replay,
  reportHref,
  search,
  Select,
  Source,
  SourceText,
  state,
  Table,
  time,
  useAutoRefresh,
  useRead,
  useTitle,
  value,
} from './shared.tsx'
import { Chart } from './evidence.tsx'
import { Icon } from './icon.tsx'
import { Article } from './reader.tsx'

type Rows = ReturnType<typeof calendar>
type Row = Rows[number]
type Event = NonNullable<ReturnType<typeof eventPage>>
type Plan = NonNullable<Event['calendar']>
type Tasks = ReturnType<typeof operations>

const weekday = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', weekday: 'short' })
const localDay = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'long' })
// Day-only announcements belong to the publisher's zone, not Beijing midnight.
const day = (r: Row) => (r.time ? time(r.time).slice(0, 10) : r.date)
const monthOf = (r: Row) => day(r)?.slice(0, 7) ?? 'undated'
const monthName = (month: string) =>
  month === 'undated' ? '日期待定' : month.slice(0, 4) + ' 年 ' + Number(month.slice(5)) + ' 月'

export const upcomingEvent = (row: Row) =>
  !row.flash && ['scheduled', 'date_pending', 'time_pending'].includes(row.state)

function EventTime({ row }: { row: Row }) {
  const date = day(row)
  if (!date)
    return (
      <span>
        <span className="sr-only">日期待定</span>
      </span>
    )
  return (
    <time className="calendar-date" dateTime={row.time ?? date}>
      <span>
        <span className="sr-only">{monthName(monthOf(row))}</span>
        <b>{date.slice(8)}</b> 日
      </span>
      {row.time ? (
        <>
          <span className="meta">{weekday.format(new Date(row.time))}</span>
          <span>{time(row.time).slice(11)}</span>
        </>
      ) : (
        <span className="meta">{row.zone}，时间待定</span>
      )}
    </time>
  )
}

function EventLine({ row: r }: { row: Row }) {
  const changed = r.status === 'holiday' || r.status === 'rescheduled'
  return (
    <a href={eventHref(r)}>
      <EventTime row={r} />
      <span className="calendar-title">
        <strong>{r.name}</strong>
        {r.reading && (
          <small>
            {r.reading.name}（{r.reading.basis}） {value(r.reading.value, r.reading.unit)}
          </small>
        )}
      </span>
      <span className="calendar-period">
        <span>报告期 </span>
        {r.period}
      </span>
      <span className="calendar-level">{r.level && r.level + ' 级'}</span>
      <span
        className={r.overdue || r.state === 'source_conflict' ? 'calendar-status warn' : 'calendar-status'}
      >
        {changed && <span>{state(r.status!)} </span>}
        <span className={r.state === 'scheduled' ? 'sr-only' : undefined}>{state(r.state)}</span>
        {r.overdue && '，延迟'}
      </span>
      <Icon name="chevron-right" />
    </a>
  )
}

function EventList({ rows }: { rows: Rows }) {
  const months = new Map<string, Rows>()
  for (const row of rows) {
    const month = monthOf(row)
    if (!months.has(month)) months.set(month, [])
    months.get(month)!.push(row)
  }
  return (
    <>
      {Array.from(months, ([month, list]) => (
        <div key={month} className="calendar-month">
          <h3>{monthName(month)}</h3>
          <ul role="list" className="events">
            {list.map((row) => (
              <li key={row.family + row.period}>
                <EventLine row={row} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  )
}

function Reload({ load, label }: { load: ReturnType<typeof useRead>; label: string }) {
  return (
    <button
      className="link service-refresh"
      type="button"
      aria-disabled={load.busy}
      onClick={() => {
        if (!load.busy) load.refresh()
      }}
    >
      <Icon name="rotate-cw" />
      {label}
    </button>
  )
}

export function Calendar() {
  const load = useRead<Rows>('calendar')
  const [view, setView] = useState(search.get('view') ?? '')
  const [query, setQuery] = useState('')
  const [level, setLevel] = useState('')
  const [month, setMonth] = useState('')
  const all = load.response?.result ?? []
  const months = [...new Set(all.map(monthOf))].sort()
  const normalize = (s: string) => s.replace(/\s+/g, '').toLowerCase()
  const needle = normalize(query)
  const rows = all.filter((r) => {
    const matches =
      view === 'flash'
        ? r.flash
        : view === 'upcoming'
          ? upcomingEvent(r)
          : view === 'progress'
            ? ['queued', 'writing', 'reviewing', 'revising', 'ready', 'retryable'].includes(r.state)
            : view === 'delayed'
              ? r.overdue
              : !view || view === r.state
    return (
      matches &&
      (!level || r.level === level) &&
      (!month || monthOf(r) === month) &&
      (!needle ||
        [
          r.name,
          r.family,
          r.period,
          r.time ? time(r.time) : day(r),
          r.reading?.name,
          r.time && localDay.format(new Date(r.time)),
          r.time && weekday.format(new Date(r.time)),
        ].some((part) => part && normalize(part).includes(needle)))
    )
  })
  const groups = [
    { name: '事实快讯', entries: rows.filter((r) => r.flash) },
    { name: '即将公布', entries: rows.filter(upcomingEvent) },
    { name: '其他日程', entries: rows.filter((r) => !r.flash && !upcomingEvent(r)) },
  ]
  const sources = [...new Set(rows.map((r) => r.attribution).filter(Boolean))]
  return (
    <>
      <div className="between">
        <h1>经济日历</h1>
        <Reload load={load} label="更新日历" />
      </div>
      <search aria-label="筛选事件" className="filters calendar-filters">
        <Keyword label="搜索事件、日期或报告期" query={query} onChange={setQuery} />
        <Select
          label="日历月份"
          selected={month}
          options={Object.fromEntries(months.map((m) => [m, m === 'undated' ? '日期待定' : m]))}
          onChange={setMonth}
        />
        <Select
          label="事件状态"
          selected={view}
          onChange={setView}
          options={{
            upcoming: '待公布',
            flash: '事实快讯',
            progress: '处理中',
            reviewing: '审阅中',
            delayed: '点评延迟',
            published: '已定稿',
            with_reservations: '附保留意见',
            source_conflict: '来源冲突',
            cancelled: '已取消',
          }}
        />
        <Select label="监测级别" selected={level} onChange={setLevel} options={['S', 'A', 'B']} />
        <button
          type="button"
          className="link"
          onClick={() => {
            setView('')
            setMonth('')
            setLevel('')
            setQuery('')
          }}
        >
          清除筛选
        </button>
        {load.response && (
          <p className="meta calendar-count" role="status">
            {load.busy
              ? '正在更新日历…'
              : rows.length
                ? '共 ' + rows.length + ' 项（北京时间）'
                : all.length
                  ? '没有符合条件的事件，请调整筛选。'
                  : '暂无日程。'}
          </p>
        )}
      </search>
      <Feedback load={load} what="经济日历" />
      {load.response && (
        <>
          {groups.map(
            ({ name, entries }) =>
              entries.length > 0 && (
                <section className="agenda" key={name}>
                  <div className="agenda-heading">
                    <h2>{name}</h2>
                    <div className="agenda-columns meta" aria-hidden="true">
                      <span>{name === '事实快讯' ? '快讯时间' : '预计时间'}</span>
                      <span>事件</span>
                      <span>报告期</span>
                      <span>级别</span>
                      <span>{name === '事实快讯' ? '点评进度' : ''}</span>
                    </div>
                  </div>
                  <EventList rows={entries} />
                </section>
              ),
          )}
          {sources.map((s) => (
            <p key={s} className="meta">
              部分日程{s}
            </p>
          ))}
        </>
      )}
    </>
  )
}

function PlanTime({ plan }: { plan: Plan }) {
  if (plan.plannedAt)
    return (
      <time dateTime={plan.plannedAt}>
        {time(plan.plannedAt).slice(0, 10)} {weekday.format(new Date(plan.plannedAt))}{' '}
        {time(plan.plannedAt).slice(11)} （北京时间）
      </time>
    )
  return plan.date ? (
    <span>
      {plan.date}（{plan.zone}，时间待定）
    </span>
  ) : (
    <span>日期待定</span>
  )
}

function Schedule({ data }: { data: Event }) {
  const plan = data.calendar
  if (!plan) return null
  return (
    <div className="event-plan">
      <p>
        {(data.flash || plan.status === 'cancelled') && '原定 '}
        <PlanTime plan={plan} />
        {plan.status !== 'scheduled' && plan.status !== data.status && <span> {state(plan.status)}</span>}
      </p>
      <Source url={plan.source}>日程来源</Source>
      {plan.attribution && <small>{plan.attribution}</small>}
      {data.schedule.length > 1 && (
        <details>
          <summary>历次日程</summary>
          {data.schedule.slice(0, -1).map((item) => (
            <p key={item.version}>
              <PlanTime plan={item} /> <Source url={item.source}>日程来源</Source> {item.attribution}
            </p>
          ))}
        </details>
      )}
    </div>
  )
}

function History({ series }: { series: Event['history'] }) {
  const primary = series.find((s) => s.points.some((p) => p.value !== null))
  const [choice, setChoice] = useState(primary?.id)
  const current = series.find((s) => s.id === choice && s.points.length) ?? primary
  const commonReason = !primary && series.every((s) => s.reason === series[0].reason) && series[0]?.reason
  const latest = current?.points.at(-1)
  const recent = [...new Set(series.map((s) => s.points.at(-1)?.period))]
  const uniform = recent.length === 1 && recent[0]
  return (
    <section className="event-history">
      <h2>{primary ? '往期数据' : '相关指标'}</h2>
      {commonReason && (
        <p className="meta">{commonReason === '该截点暂无可用观测' ? '暂无历史数据。' : commonReason}</p>
      )}
      <div className={current && series.length > 1 ? 'history-split' : undefined}>
        {current && latest && (
          <div className="event-chart">
            <Chart
              key={current.id}
              title={current.name}
              unit={current.unit}
              points={current.points.map(({ period, value }) => ({ label: period, value }))}
            >
              <Table title={current.name + '（' + current.basis + '）'} headers={['报告期', '数值', '来源']}>
                {current.points
                  .slice()
                  .reverse()
                  .map((p) => (
                    <tr key={p.period}>
                      <th scope="row">{p.period}</th>
                      <td className="num">
                        {p.reason ?? value(p.value, current.unit)}
                        {p.vintage === 'initial' && '（初步统计）'}
                      </td>
                      <td>{p.source ? <Source url={p.url}>{p.source}</Source> : '暂无'}</td>
                    </tr>
                  ))}
              </Table>
            </Chart>
            <p className="meta" aria-live="polite" aria-atomic="true">
              <span className="sr-only">
                已显示{current.name}。{latest.period} {latest.reason ?? value(latest.value, current.unit)}。
              </span>
              {current.basis}
              {latest.vintage === 'initial' && '（初步统计）'}
            </p>
            <div className="between meta">
              {latest.source && <Source url={latest.url}>{latest.source}</Source>}
              <a href={metricHref(current.id)}>查看完整序列</a>
            </div>
            {current.usage && (
              <small>
                <SourceText text={current.usage} />
              </small>
            )}
          </div>
        )}
        {(!current || series.length > 1) && (
          <div className="related-metrics">
            {current && <h3>{uniform ? uniform + ' 各项读数' : '各项最近读数'}</h3>}
            <ul role="list">
              {series.map((s) => {
                const last = s.points.at(-1)
                if (!last || !current)
                  return (
                    <li key={s.id}>
                      <a href={metricHref(s.id)}>
                        <span>
                          {s.name} <small>{s.basis}</small>
                        </span>
                        {!commonReason && <span className="meta">{s.reason ?? last?.reason}</span>}
                        <Icon name="chevron-right" />
                      </a>
                    </li>
                  )
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      className="link"
                      aria-pressed={s.id === current.id}
                      onClick={() => setChoice(s.id)}
                    >
                      <span>
                        {s.name}
                        {series.some((other) => other !== s && other.name === s.name) && (
                          <small>{s.basis}</small>
                        )}
                      </span>
                      <span>
                        {!uniform && <small>{last.period}</small>}
                        {last.reason ?? value(last.value, s.unit)}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
      </div>
    </section>
  )
}

function Flash({ flash }: { flash: NonNullable<Event['flash']> }) {
  const { content, verifiedAt, publishedAt, releasedAt, firstSeenAt } = flash
  const surveys = content.facts.some((f) => f.consensus)
  const revisions = content.facts.some((f) => f.before !== null || f.revision !== null)
  return (
    <section className="flash">
      <div className="between">
        <h2>事实快讯{flash.version > 1 && '　第 ' + flash.version + ' 版'}</h2>
        <Source url={content.url}>{content.source}原文</Source>
      </div>
      {content.impact && <p>{content.impact}</p>}
      {content.facts.length > 0 && (
        <>
          <Table
            title={revisions ? '公布值与前值修订' : '本次公布值'}
            headers={[
              '指标与口径',
              '报告期',
              '公布值',
              '前值',
              ...(surveys ? ['调查预期', '预期差'] : []),
              ...(revisions ? ['修订前', '修订幅度'] : []),
            ]}
          >
            {content.facts
              .slice()
              .sort((a, b) => b.period.localeCompare(a.period))
              .map((f) => (
                <tr key={f.observationId}>
                  <th scope="row">
                    <a href={metricHref(f.indicatorId)}>
                      {f.name} {f.scope}
                    </a>
                    <small>{f.basis}</small>
                  </th>
                  <td>{f.period}</td>
                  <td className="num">
                    <strong>{value(f.value, f.unit)}</strong>
                  </td>
                  <td className="num">{value(f.previous, f.unit)}</td>
                  {surveys && (
                    <>
                      <td className="num">
                        {f.consensus ? (
                          <>
                            {value(f.consensus.value, f.unit)}
                            <small>
                              <Source url={f.consensus.url}>{f.consensus.organization}</Source> 抓取{' '}
                              {time(f.consensus.capturedAt, true)}
                            </small>
                          </>
                        ) : (
                          '暂无可核验预期'
                        )}
                      </td>
                      <td className="num">
                        {f.consensus && f.surprise !== null ? value(f.surprise, f.deltaUnit, true) : '未计算'}
                      </td>
                    </>
                  )}
                  {revisions && (
                    <>
                      <td className="num">{value(f.before, f.unit)}</td>
                      <td className="num">{value(f.revision, f.deltaUnit, true)}</td>
                    </>
                  )}
                </tr>
              ))}
          </Table>
          {!surveys && <p className="meta">暂无可核验预期，未计算预期差。</p>}
        </>
      )}
      {!!content.missingIndicatorNames?.length && (
        <p className="warn">本次缺少{content.missingIndicatorNames.join('、')}。</p>
      )}
      {content.usage && (
        <small>
          <SourceText text={content.usage} />
        </small>
      )}
      <details>
        <summary>快讯发布于 {time(publishedAt, true)}</summary>
        <dl className="flash-times">
          <div>
            <dt>官方公布</dt>
            <dd>{releasedAt ? time(releasedAt, true) : '时刻未核实'}</dd>
          </div>
          <div>
            <dt>首次发现</dt>
            <dd>{firstSeenAt ? time(firstSeenAt, true) : '未记录'}</dd>
          </div>
          <div>
            <dt>核验完成</dt>
            <dd>{time(verifiedAt, true)}</dd>
          </div>
        </dl>
      </details>
    </section>
  )
}

function Commentary({ latest }: { latest: NonNullable<Event['analysis']> }) {
  const [reading] = useState(latest)
  const newer = reading.availableAt !== latest.availableAt || reading.version !== latest.version
  return (
    <section className="ruled">
      <h2>
        <a href={reportHref(reading)}>{reading.title}</a>
      </h2>
      {newer && (
        <p role="status" className="notice">
          点评已有更新。<a href={reportHref(latest)}>查看新版点评</a>
        </p>
      )}
      <Article item={reading} embedded />
    </section>
  )
}

export function EventPage() {
  const params = ['family', 'period'].map((k) => encodeURIComponent(search.get(k) ?? ''))
  const load = useRead<Event>('events/' + params.join('/'))
  const auto = useAutoRefresh(load.refresh)
  const data = load.response?.result
  useTitle(data ? data.name + ' ' + data.period : '事件详情')
  return (
    <>
      <div className="between breadcrumbs">
        <a href="/calendar">经济日历</a>
        <div className="actions">
          <Reload load={load} label="检查进度" />
          {auto}
        </div>
      </div>
      <h1 className="event-heading">
        {data ? (
          <>
            {data.name} <span>{data.period}</span>
          </>
        ) : (
          '事件详情'
        )}
      </h1>
      <Feedback load={load} what="事件" />
      {data && (
        <>
          <div className="event-progress">
            <p
              role="status"
              className={data.research?.overdue || data.status === 'source_conflict' ? 'warn' : undefined}
            >
              {data.flash && '已发快讯，'}
              {state(data.status)}
              {data.research?.round ? '（第 ' + data.research.round + ' 轮）' : ''}
              {data.research?.overdue &&
                (data.analysis ? '，成稿超过 30 分钟' : '。核验已超过 30 分钟，暂仅展示核实事实。')}
            </p>
            <Schedule data={data} />
          </div>
          {data.history.length > 0 && <History series={data.history} />}
          {data.flash && <Flash flash={data.flash} />}
          {data.timeline.length > 1 && (
            <details>
              <summary>历次快讯</summary>
              {data.timeline.slice(0, -1).map((f) => (
                <Flash key={f.version} flash={f} />
              ))}
            </details>
          )}
          {data.analysis && <Commentary key={data.flash?.version} latest={data.analysis} />}
        </>
      )}
    </>
  )
}

const reasons: Record<string, string> = {
  cli_timeout: '模型响应超时',
  cli_unavailable: '模型命令不可用',
  cli_error: '模型调用失败',
  draft_format: '稿件格式异常',
  auth: '认证失败',
  permission: '权限不足',
  rate_limited: '请求频率受限',
  daily_limited: '当日额度已用完',
  no_data: '来源暂无数据',
  no_evidence: '缺少可用证据',
  read_failed: '来源读取失败',
  no_verified_evidence: '缺少已核验证据',
  monitor_late: '监测心跳延迟',
  bulletin_late: '公告检查延迟',
  bulletin_unavailable: '公告读取失败',
  bulletin_gap: '公告监测有缺口',
  bulletin_paused: '部分公告来源已暂停',
  backup_failed: '备份失败',
  backup_due: '今日尚未备份',
  catch_up_limit: '已达补采上限',
  planner_late: '采集排期延迟',
  queue_late: '采集任务延迟',
  session_gap: '交易日数据有缺口',
  calendar_unverified: '部分交易日尚未核实',
  not_started: '尚未启动',
  replay: '回放库未连接常驻采集器',
  stale: '心跳已过期',
  stopped: '进程已停止',
  collection_failed: '采集失败',
  source_paused: '来源暂停',
  operator_paused: '手动暂停',
  incomplete_data: '部分数据缺失',
  network_backoff: '网络异常，等待重试',
  source_conflict: '来源冲突',
}
const issue = (code?: string | null) =>
  code
    ? Object.hasOwn(reasons, code)
      ? reasons[code]
      : /^[a-z][a-z0-9_]{1,48}$/.test(code)
        ? code
        : '原因待核查'
    : '无记录'
const providerNames = { wind: 'Wind Alice', etfirst: '南方基金 ETFirst', futu: '富途', fuyao: '同花顺 Fuyao' }

function Connections({ data }: { data: Tasks }) {
  const alerts = [...new Set([...data.alerts, ...data.warnings])].filter(
    (a) => a !== data.state && a !== 'not_started',
  )
  return (
    <div className="service-summary">
      <section>
        <h2>运行状态</h2>
        <dl className="connections">
          <div>
            <dt>常驻采集</dt>
            <dd>
              {state(data.state)}
              {data.heartbeat && <small>最近心跳 {time(data.heartbeat, true)}</small>}
            </dd>
          </div>
          <div>
            <dt>事件监测{replay && '（模拟）'}</dt>
            <dd>
              {data.through
                ? '已检查至 ' + time(data.through, true)
                : data.warnings.includes('not_started')
                  ? '尚未启动'
                  : '暂无运行记录'}
            </dd>
          </div>
          <div>
            <dt>最近成功采集</dt>
            <dd>{data.lastSuccess ? time(data.lastSuccess, true) : '无记录'}</dd>
          </div>
        </dl>
        {!!alerts.length && <p className="warn">{alerts.map(issue).join('，')}</p>}
      </section>
      <section>
        <h2>第三方渠道</h2>
        <Table title="各渠道最近核查记录" headers={['渠道', '结果', '核查时间', '最近成功']}>
          {data.channels.map((c) => (
            <tr key={c.provider}>
              <th scope="row">{providerNames[c.provider]}</th>
              <td className={c.outcome && c.outcome !== 'ok' ? 'warn' : undefined}>
                {!c.outcome ? '尚未核查' : reasons[c.outcome] ? issue(c.outcome) : state(c.outcome)}
              </td>
              <td>{c.at ? time(c.at, true) : '无记录'}</td>
              <td>{c.lastSuccess ? time(c.lastSuccess, true) : '无记录'}</td>
            </tr>
          ))}
        </Table>
      </section>
    </div>
  )
}

function Work({ data }: { data: Tasks }) {
  return (
    <>
      <section>
        <h2>研究任务</h2>
        {data.jobs.length ? (
          <Table title="最近研究进度" headers={['报告', '期次', '进度', '目标时间', '可读时间', '异常原因']}>
            {data.jobs.map((j) => (
              <tr key={j.jobKey}>
                <th scope="row">
                  {j.report.eventFamily ? (
                    <a href={eventHref({ family: j.report.eventFamily, period: j.report.period })}>
                      {j.report.eventFamily}
                    </a>
                  ) : j.publishedVersion || j.availableAt ? (
                    <a href={reportHref({ id: j.report.id, version: j.publishedVersion })}>
                      {names[j.report.kind]}
                    </a>
                  ) : (
                    names[j.report.kind]
                  )}
                </th>
                <td>{j.report.period}</td>
                <td>
                  {state(j.state)}
                  {j.overdue && <small className="warn">超过目标时间</small>}
                </td>
                <td>{time(j.targetAt)}</td>
                <td>{j.publishedAt || j.availableAt ? time(j.publishedAt ?? j.availableAt) : '未发布'}</td>
                <td className={j.errorCode ? 'warn' : undefined}>{j.errorCode && issue(j.errorCode)}</td>
              </tr>
            ))}
          </Table>
        ) : (
          <p className="meta">暂无研究任务。</p>
        )}
        {data.next.length > 0 && (
          <details open={!data.jobs.length}>
            <summary>下一次排期（北京时间）</summary>
            <Table title="出刊计划" headers={['报告', '期次', '数据截止', '目标出刊']}>
              {data.next.map((t) => (
                <tr key={t.report.kind}>
                  <th scope="row">{names[t.report.kind]}</th>
                  <td>{t.report.period}</td>
                  <td>{time(t.cutoff)}</td>
                  <td>{time(t.targetAt)}</td>
                </tr>
              ))}
            </Table>
          </details>
        )}
      </section>
      <section>
        <h2>采集任务</h2>
        {data.runs.length ? (
          <Table title="各来源最近进度" headers={['来源', '目标', '状态', '原因', '完成时间', '下次重试']}>
            {data.runs.map((r) => (
              <tr key={r.feed + r.target}>
                <th scope="row">{r.feed}</th>
                <td>{r.target}</td>
                <td>{r.state === 'ready' ? '等待执行' : state(r.state)}</td>
                <td>{r.issue && issue(r.issue)}</td>
                <td>{r.completedAt ? time(r.completedAt) : '未完成'}</td>
                <td>{r.retryAt ? time(r.retryAt) : '暂无安排'}</td>
              </tr>
            ))}
          </Table>
        ) : (
          <p className="meta">暂无常驻采集任务。</p>
        )}
      </section>
    </>
  )
}

export function Settings() {
  const load = useRead<Tasks>('tasks')
  return (
    <div className="task-monitor">
      <div className="between">
        <h1>设置与任务</h1>
        <Reload load={load} label="重新检查状态" />
      </div>
      <Feedback load={load} what="任务状态" />
      {load.response && (
        <>
          <div className="between meta service-check">
            <span role="status">
              {load.busy
                ? '正在检查…'
                : (load.error ? '上次成功读取 ' : '只读服务已响应 ') + time(load.response.asOf, true)}
            </span>
            <span>重新检查只读取记录，不会启动采集或调用模型。</span>
          </div>
          <Connections data={load.response.result} />
          <Work data={load.response.result} />
        </>
      )}
    </div>
  )
}
