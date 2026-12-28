import { useState } from 'react'
import type { calendar, eventPage, operations } from '../server/reader/desk.ts'
import {
  eventHref,
  Feedback,
  Keyword,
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
import { Article } from './reader.tsx'

type Rows = ReturnType<typeof calendar>
type Event = NonNullable<ReturnType<typeof eventPage>>

function calendarTime(r: Rows[number]) {
  if (r.time) return time(r.time)
  return r.date ? r.date + '（' + r.zone + '，时间待定）' : '日期待定'
}
export function EventList({ rows, brief = false }: { rows: Rows; brief?: boolean }) {
  return (
    <ul className={brief ? 'events compact' : 'events'}>
      {rows.map((r) => (
        <li key={r.family + r.period}>
          <a href={eventHref(r)}>
            <span className="meta">
              {calendarTime(r)}
              {r.level && ' · ' + r.level + ' 级'}
            </span>
            <strong>
              {r.name} <span className="meta">{r.period}</span>
            </strong>
            <span className={r.overdue ? 'warn' : 'meta'}>
              {r.flash && '快讯 · '}
              {r.status === 'rescheduled' && '改期 · '}
              {state(r.state)}
              {r.overdue && ' · 延迟'}
            </span>
          </a>
        </li>
      ))}
    </ul>
  )
}

export function Calendar() {
  const load = useRead<Rows>('calendar')
  const [view, setView] = useState(search.get('view') ?? '')
  const [query, setQuery] = useState('')
  const [level, setLevel] = useState('')
  const rows = (load.response?.result ?? []).filter((r) => {
    const matches =
      view === 'flash'
        ? r.flash
        : view === 'upcoming'
          ? !r.flash && ['scheduled', 'date_pending', 'time_pending'].includes(r.state)
          : view === 'progress'
            ? ['queued', 'writing', 'reviewing', 'revising', 'ready', 'retryable'].includes(r.state)
            : view === 'delayed'
              ? r.overdue
              : !view || view === r.state
    return (
      matches &&
      (!level || r.level === level) &&
      [r.name, r.family, r.period, calendarTime(r)].join(' ').toLowerCase().includes(query.trim().toLowerCase())
    )
  })
  return (
    <>
      <div className="between">
        <h1>经济日历</h1>
        <button type="button" onClick={load.refresh}>
          更新日历
        </button>
      </div>
      <search aria-label="筛选事件" className="filters">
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
        <Keyword label="搜索事件、日期或报告期" query={query} onChange={setQuery} />
        <button
          type="button"
          onClick={() => {
            setView('')
            setLevel('')
            setQuery('')
          }}
        >
          清除筛选
        </button>
      </search>
      <Feedback load={load} what="经济日历" />
      {load.response && (
        <>
          <p className="meta" role="status">
            {rows.length
              ? '共 ' + rows.length + ' 条 · 快讯按核验发布时间倒序，其他事件列计划时间。'
              : '暂无符合条件的事件。'}
          </p>
          <EventList rows={rows} />
        </>
      )}
    </>
  )
}

function Flash({ flash }: { flash: NonNullable<Event['flash']> }) {
  const { content, verifiedAt, publishedAt, releasedAt, firstSeenAt } = flash
  return (
    <section className="ruled">
      <h2>事实快讯 · 第 {flash.version} 次发布</h2>
      <div className="meta">
        公布 {releasedAt ? time(releasedAt, true) : '时刻未核实'} · 发现{' '}
        {firstSeenAt ? time(firstSeenAt, true) : '未记录'}
      </div>
      <div className="meta">
        核验 {time(verifiedAt, true)} · 快讯发布 {time(publishedAt, true)}
      </div>
      {content.impact && <p>{content.impact}</p>}
      {content.facts.length > 0 && (
        <>
          <Table
            title="公布值与前值修订"
            headers={['指标与口径', '报告期', '公布值', '调查预期', '预期差', '前值', '修订前', '修订幅度']}
          >
            {content.facts.map((f) => (
              <tr key={f.observationId}>
                <th scope="row">
                  {f.name} {f.scope}
                  <small>{f.basis}</small>
                </th>
                <td>{f.period}</td>
                <td className="num">{value(f.value, f.unit)}</td>
                <td className="num">
                  {f.consensus ? (
                    <>
                      {value(f.consensus.value, f.unit)}
                      <small>
                        <Source url={f.consensus.url}>{f.consensus.organization}</Source> · 抓取{' '}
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
                <td className="num">{value(f.previous, f.unit)}</td>
                <td className="num">{value(f.before, f.unit)}</td>
                <td className="num">{value(f.revision, f.deltaUnit, true)}</td>
              </tr>
            ))}
          </Table>
          {!!content.missingIndicators?.length && (
            <p className="warn">部分缺失 · {content.missingIndicators.join('、')}</p>
          )}
        </>
      )}
      <p>
        <Source url={content.url}>{content.source}原文</Source>
      </p>
      {content.usage && (
        <small>
          <SourceText text={content.usage} />
        </small>
      )}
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
      <Article item={reading} />
    </section>
  )
}

export function EventPage() {
  const params = ['family', 'period'].map((k) => encodeURIComponent(search.get(k) ?? ''))
  const load = useRead<Event>('events/' + params.join('/'))
  const auto = useAutoRefresh(load.refresh)
  const data = load.response?.result
  const { calendar: plan, flash, status, analysis, research } = data ?? {}
  useTitle(data ? data.name + ' · ' + data.period : '事件详情')
  return (
    <>
      <div className="between breadcrumbs">
        <a href="/calendar">经济日历</a>
        <div className="actions">
          <button type="button" className="link" onClick={load.refresh}>
            检查进度
          </button>
          {auto}
        </div>
      </div>
      <h1>{data ? data.name + ' · ' + data.period : '事件详情'}</h1>
      <Feedback load={load} what="事件" />
      {data && (
        <>
          <p role="status" className={research?.overdue ? 'warn' : 'meta'}>
            {flash && '已发快讯 · '}
            {state(status!)}
            {research?.round && ' · 第 ' + research.round + ' 轮'}
            {research?.overdue && (analysis ? ' · 成稿超过 30 分钟' : ' · 核验已超过 30 分钟，暂仅展示核实事实。')}
          </p>
          {plan && (
            <p>
              原定日程　
              {plan.plannedAt
                ? time(plan.plannedAt)
                : plan.date
                  ? plan.date + '（' + plan.zone + '，时间待定）'
                  : '日期待定'}
              {' · '}
              {state(plan.status)}　<Source url={plan.source}>日程来源</Source> {plan.attribution}
            </p>
          )}
          {flash && <Flash flash={flash} />}
          {data.timeline.length > 1 && (
            <details>
              <summary>更正与历次快讯</summary>
              {data.timeline.slice(0, -1).map((f) => (
                <Flash key={f.version} flash={f} />
              ))}
            </details>
          )}
          {analysis && <Commentary key={flash?.version} latest={analysis} />}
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

export function Settings() {
  const load = useRead<ReturnType<typeof operations>>('tasks')
  const data = load.response?.result
  return (
    <>
      <div className="between">
        <h1>设置与任务</h1>
        <button
          type="button"
          aria-disabled={load.busy}
          onClick={() => {
            if (!load.busy) load.refresh()
          }}
        >
          重新检查状态
        </button>
      </div>
      <Feedback load={load} what="任务状态" />
      {data && (
        <>
          <p role="status">
            {load.busy
              ? '正在检查…'
              : (load.error ? '上次成功读取 ' : '只读服务已响应 · ') + time(load.response!.asOf, true)}
          </p>
          <p className="meta">仅重新读取本地记录。采集和研究由后台按重试策略处理，网页不会调用模型。</p>
          <section className="ruled">
            <h2>后台连接</h2>
            <p>
              采集器 · {state(data.state)}　{data.heartbeat && '心跳 ' + time(data.heartbeat, true)}　最近成功采集{' '}
              {data.lastSuccess ? time(data.lastSuccess, true) : '无记录'}
            </p>
            <p>
              事件监测 · {data.through ? '已检查至 ' + time(data.through, true) : '暂无运行记录'}{' '}
              {replay && '（模拟）'}
            </p>
            {!!(data.alerts.length + data.warnings.length) && (
              <p className="warn">{[...new Set([...data.alerts, ...data.warnings])].map(issue).join(' · ')}</p>
            )}
            <Table title="第三方渠道 · 最近一次记录" headers={['渠道', '核查结果', '检查时间', '最后成功']}>
              {data.channels.map((c) => (
                <tr key={c.provider}>
                  <th scope="row">{providerNames[c.provider]}</th>
                  <td>{!c.outcome ? '尚未核查' : reasons[c.outcome] ? issue(c.outcome) : state(c.outcome)}</td>
                  <td>{c.at ? time(c.at) : '无记录'}</td>
                  <td>{c.lastSuccess ? time(c.lastSuccess) : '无记录'}</td>
                </tr>
              ))}
            </Table>
          </section>
          <section className="ruled">
            <h2>研究任务</h2>
            <details>
              <summary>下一次排期（北京时间）</summary>
              <ul>
                {data.next.map((t) => (
                  <li key={t.report.kind}>
                    {names[t.report.kind]} · 截止 {time(t.cutoff)} · 目标出刊 {time(t.targetAt)}
                  </li>
                ))}
              </ul>
            </details>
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
                    <td>{issue(j.errorCode)}</td>
                  </tr>
                ))}
              </Table>
            ) : (
              <p>暂无研究任务。</p>
            )}
          </section>
          <section className="ruled">
            <h2>采集任务</h2>
            {data.runs.length ? (
              <Table title="各来源最近进度" headers={['来源', '目标', '状态', '原因', '完成时间', '下次重试']}>
                {data.runs.map((r) => (
                  <tr key={r.feed + r.target}>
                    <th scope="row">{r.feed}</th>
                    <td>{r.target}</td>
                    <td>{r.state === 'ready' ? '等待执行' : state(r.state)}</td>
                    <td>{issue(r.issue)}</td>
                    <td>{r.completedAt ? time(r.completedAt) : '未完成'}</td>
                    <td>{r.retryAt ? time(r.retryAt) : '暂无安排'}</td>
                  </tr>
                ))}
              </Table>
            ) : (
              <p>暂无可展示的常驻采集任务。</p>
            )}
          </section>
        </>
      )}
    </>
  )
}
