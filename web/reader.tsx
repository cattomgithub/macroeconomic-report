import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import * as Collapsible from '@radix-ui/react-collapsible'
import type { ReaderItem, ReaderReport, ReaderPart, readerUpdate } from '../server/reader/reports.ts'
import {
  encode,
  eventHref,
  Feedback,
  long,
  names,
  replay,
  reportHref,
  search,
  Source,
  SourceText,
  time,
  state,
  useAutoRefresh,
  useRead,
  useTitle,
  versionName,
} from './shared.tsx'
import { Evidence, FactSources, FactTable } from './evidence.tsx'

export function Notice({ item }: { item: ReaderItem }) {
  if (item.suspended) return <p className="notice">已有更正或来源冲突，分析暂停。此版仅作历史查阅。</p>
  if (!item.warning) return null
  return (
    <div className="notice">
      <strong>{item.warning}</strong>
      <p>第三次审阅意见</p>
      <p className="prose">{item.findings}</p>
    </div>
  )
}

function VersionLog({ item }: { item: ReaderReport }) {
  if (!item.versions.length) return null
  return (
    <details className="versions">
      <summary>版本记录（{item.versions.length}）</summary>
      <ol>
        {item.versions.map((v) => (
          <li key={v.version}>
            {item.version === v.version ? (
              <strong>{versionName(v.version)} · 当前阅读</strong>
            ) : (
              <a href={reportHref({ id: item.id, version: v.version })}>
                切换至{v.version === 1 ? '首发版' : versionName(v.version)}
              </a>
            )}
            <small>
              发布 {time(v.publishedAt)} · 截止 {time(v.cutoff)}
            </small>
            <p>
              {v.title}。{v.changes}
            </p>
          </li>
        ))}
      </ol>
    </details>
  )
}

function partID(p: Pick<ReaderPart, 'position'>) {
  return 'part-' + p.position
}
const isAttachment = (p: ReaderPart) => p.kind === 'chart' || p.heading === '出处、日程与资料限制'
export function lead(text: string) {
  const prose =
    text
      .split('\n')
      .filter((line) => line.trim() && !/^交易日 |^覆盖时间（UTC）/.test(line))
      .at(-1) ?? text
  if (prose.length < 165) return prose
  const end = prose.slice(95).search(/[。！？]/u)
  return end === -1 ? prose : prose.slice(0, 96 + end)
}

function Directory({ parts }: { parts: ReaderPart[] }) {
  const [open, setOpen] = useState(false)
  const links = (
    <ol>
      {parts.map((p) => (
        <li key={p.position}>
          <a href={'#' + partID(p)} onClick={() => setOpen(false)}>
            {p.heading}
          </a>
        </li>
      ))}
    </ol>
  )
  return (
    <nav className="directory" aria-label="章节目录">
      <div className="desktop-toc">
        <h2>章节目录</h2>
        {links}
      </div>
      <Collapsible.Root className="mobile-toc" open={open} onOpenChange={setOpen}>
        <Collapsible.Trigger>章节目录 · {open ? '收起' : '展开'}</Collapsible.Trigger>
        <Collapsible.Content>{links}</Collapsible.Content>
      </Collapsible.Root>
    </nav>
  )
}

function Conclusion({ part }: { part: ReaderPart }) {
  return (
    <li>
      <a href={'#' + partID(part)}>
        <strong>{part.heading}</strong>
        <span>{lead(part.text)}</span>
      </a>
    </li>
  )
}

function Overview({ item, parts }: { item: ReaderReport; parts: ReaderPart[] }) {
  const highlights = parts.filter((p) => !isAttachment(p) && p.kind === 'body')
  return (
    <section id="overview" tabIndex={-1}>
      <h2>核心速览</h2>
      <p className="prose opening">{lead(item.summary)}</p>
      <p>
        <strong>本期变化　</strong>
        {item.changes}
      </p>
      <a className="primary" href="#full">
        阅读全文
      </a>
      <h2>主要判断与风险</h2>
      <ul className="conclusions">
        {highlights.map((p) => (
          <Conclusion key={p.position} part={p} />
        ))}
      </ul>
      {item.allocations.length > 0 && (
        <>
          <h2>配置倾向</h2>
          <ul className="conclusions">
            {item.allocations.map((v) => {
              const old = item.previous?.allocations.find((a) => a.asset === v.asset)
              return (
                <li key={v.position}>
                  <a href={'#' + partID(v)}>
                    <strong>{v.asset}</strong>
                    <span>
                      {old?.stance ? '上期' + old.stance + '，本期' : ''}
                      {v.stance ?? v.text}
                      {v.change && ' · ' + v.change}
                    </span>
                  </a>
                </li>
              )
            })}
          </ul>
        </>
      )}
      <details>
        <summary>完整摘要与引用</summary>
        <p className="prose">{item.summary}</p>
        {item.parts
          .filter((p) => p.kind === 'summary' && p.evidence.length)
          .map((p) => (
            <FactTable key={p.position} facts={p.evidence} title="速览引用数据" />
          ))}
      </details>
    </section>
  )
}

function Chapter({ part, charts, back }: { part: ReaderPart; charts: boolean; back: boolean }) {
  const [shown, setShown] = useState(charts)
  useEffect(() => {
    if (charts) setShown(true)
  }, [charts])
  const facts = part.evidence
  const attachment = isAttachment(part)
  return (
    <section className="chapter" id={partID(part)} tabIndex={-1}>
      <h2>{part.heading}</h2>
      {part.kind === 'chart' && facts.length ? (
        <>
          <FactTable facts={facts} title="本版数据附录" />
          <details>
            <summary>查看原版数据说明</summary>
            <p className="prose">{part.text}</p>
          </details>
        </>
      ) : (
        <p className="prose">
          <SourceText text={part.text} />
        </p>
      )}
      {facts.length > 0 && !attachment && (
        <div className="actions">
          <button
            className="link"
            type="button"
            aria-expanded={shown}
            aria-controls={'evidence-' + part.position}
            onClick={() => setShown(!shown)}
          >
            {shown ? '收起图表' : '查看图表'} · {part.heading}
          </button>
          <FactSources facts={facts} label={part.heading + '，共 ' + facts.length + ' 条引用'} />
        </div>
      )}
      {!attachment && (
        <div id={'evidence-' + part.position}>{shown && <Evidence facts={facts} label={part.heading} />}</div>
      )}
      {back && (
        <a className="return" href="#overview">
          返回速览
        </a>
      )}
    </section>
  )
}

export function Article({ item }: { item: ReaderReport }) {
  const layered = long(item)
  const [anchor, setAnchor] = useState(location.hash)
  const full = !layered || anchor === '#full' || anchor.startsWith('#part-')
  const previous = useRef<{ link: HTMLAnchorElement; top: number } | null>(null)
  const chapters = item.parts.filter((p) => p.kind !== 'summary')
  const show = chapters.some((p) => '#' + partID(p) === anchor)
  useEffect(() => {
    function changed() {
      if (location.hash !== '#updates') setAnchor(location.hash)
    }
    window.addEventListener('hashchange', changed)
    return () => window.removeEventListener('hashchange', changed)
  }, [])
  useLayoutEffect(() => {
    if (!anchor) return
    if (!full && previous.current) {
      const target = document
        .getElementById('overview')
        ?.querySelector<HTMLAnchorElement>('a[href="' + previous.current.link.hash + '"]')
      target?.focus()
      window.scrollTo({ top: previous.current.top })
      return
    }
    const target = document.getElementById(anchor.slice(1)) ?? document.getElementById(full ? 'full' : 'overview')
    // Native fragment navigation may already have focused this chapter.
    // Don't steal focus from a reader who has tabbed on to its controls.
    if (target?.contains(document.activeElement)) return
    target?.focus()
    target?.scrollIntoView({ block: 'start' })
  }, [anchor, full])
  return (
    <article
      className="article"
      onClickCapture={(e) => {
        const link = (e.target as Element).closest('a')
        if (!full && link?.hash && link.closest('#overview')) previous.current = { link, top: window.scrollY }
      }}
    >
      <Notice item={item} />
      <div className="byline">
        <span>数据截止 {time(item.cutoff)}</span>
        <span>
          {item.version === null ? '可读' : '发布'} {time(item.availableAt)}
        </span>
        <span>{versionName(item.version)}</span>
      </div>
      {!replay && (
        <p className="meta">
          撰稿 {item.author} · 审阅 {item.reviewer} · {time(item.reviewedAt)}
        </p>
      )}
      {item.original && (
        <p>
          <Source url={item.original.url}>
            {item.original.title} · {item.original.source}
          </Source>
        </p>
      )}
      <VersionLog item={item} />
      {layered && !full && <Overview item={item} parts={chapters} />}
      {full && (
        <div className={layered ? 'reading-layout' : ''} id="full" tabIndex={-1}>
          {layered && <Directory parts={chapters} />}
          <div className="text-column">
            {layered ? (
              <a href="#overview">返回速览</a>
            ) : (
              <>
                <h2>核心速览</h2>
                <p className="prose">{item.summary}</p>
                <p>
                  <strong>本期变化　</strong>
                  {item.changes}
                </p>
              </>
            )}
            {chapters.map((p, i) => (
              <Chapter
                key={p.position}
                part={p}
                charts={show ? '#' + partID(p) === anchor : i === 0}
                back={layered}
              />
            ))}
          </div>
        </div>
      )}
    </article>
  )
}

function ReadingCopy({ item }: { item: ReaderReport }) {
  const latest = useRead<NonNullable<ReturnType<typeof readerUpdate>>>('updates/' + encode(item.id))
  const auto = useAutoRefresh(latest.refresh)
  const { latest: next, suspended, progress } = latest.response?.result ?? {}
  const newer =
    next &&
    next.availableAt >= item.availableAt &&
    (next.version !== item.version || next.availableAt !== item.availableAt)
  return (
    <>
      <div className="updates">
        <div role="status" id="updates" tabIndex={-1}>
          {suspended && <p className="notice">已有更正或来源冲突，原分析已暂停。请先核对事实快讯。</p>}
          {progress && !suspended && (
            <p className="notice">
              新版{state(progress.state)}
              {progress.overdue && '，已过目标时间'}。下方仍为原稿，相关判断待复核。
            </p>
          )}
          {newer && (
            <p className="notice">
              有更新 · {next.warning ?? versionName(next.version)}。{!next.warning && next.changes}　
              <a href={reportHref(next)}>切换至{versionName(next.version)}</a>
            </p>
          )}
          {latest.error && <p className="notice">无法确认最新版本。{latest.error}</p>}
        </div>
        <div className="actions meta">
          <button
            className="link"
            type="button"
            aria-disabled={latest.busy}
            onClick={() => {
              if (!latest.busy) latest.refresh()
            }}
          >
            检查更新
          </button>
          {auto}
          {next && !newer && !latest.error && <span>已检查 {time(latest.response!.asOf, true)}</span>}
        </div>
      </div>
      {(!suspended || item.suspended) && <Article item={item} />}
      {newer && <a href="#updates">有新版可读，查看更新说明</a>}
    </>
  )
}

export function Reader() {
  const id = search.get('id') ?? ''
  const version = search.get('version')
  const load = useRead<ReaderReport>('reports/' + encode(id) + (version ? '?version=' + encode(version) : ''))
  const item = load.response?.result
  useTitle(item ? item.title + ' · ' + versionName(item.version) : '报告详情')
  useEffect(() => {
    if (item?.version && !version) window.history.replaceState(null, '', reportHref(item, location.hash))
  }, [item, version])
  return (
    <>
      <div className="between breadcrumbs">
        <a href="/reports">研究报告</a>
        {item && (
          <span>
            {names[item.kind]} · {item.period}
          </span>
        )}
      </div>
      <Feedback load={load} what="报告" />
      {item ? (
        <>
          <h1>{item.title}</h1>
          {item.eventFamily && (
            <a href={eventHref({ family: item.eventFamily, period: item.period })}>查看事件与事实快讯</a>
          )}
          <ReadingCopy item={item} />
        </>
      ) : (
        <h1>报告详情</h1>
      )}
    </>
  )
}
