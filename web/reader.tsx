import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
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
import { Icon } from './icon.tsx'
import { Revisions } from './revisions.tsx'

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
      <ol role="list">
        {item.versions.map((v) => (
          <li key={v.version}>
            <div className="between">
              {item.version === v.version ? (
                <strong aria-current="true">
                  正在阅读{v.version === 1 ? '首发版' : versionName(v.version)}
                </strong>
              ) : (
                <a href={reportHref({ id: item.id, version: v.version })}>
                  切换至{v.version === 1 ? '首发版' : versionName(v.version)}
                </a>
              )}
              <small>
                {v.version === 1 ? '首发' : '更新'}{' '}
                <time dateTime={v.publishedAt}>{time(v.publishedAt)}</time>， 数据截止{' '}
                <time dateTime={v.cutoff}>{time(v.cutoff)}</time>
              </small>
            </div>
            <strong>{v.title}</strong>
            <p>{v.changes}</p>
          </li>
        ))}
      </ol>
    </details>
  )
}

function partID(p: Pick<ReaderPart, 'position'>) {
  return 'part-' + p.position
}
const sourceHeading = '出处、日程与资料限制'
const isAttachment = (p: ReaderPart) => p.kind === 'chart' || p.heading === sourceHeading

// Prefer a break at a Chinese clause boundary. A phrase wider than the
// available measure still wraps normally when text is enlarged.
export function PhraseTitle({ title }: { title: string }) {
  return title.split(/(?<=[，：])/u).map((phrase, i) => (
    <span className="title-phrase" key={i}>
      {phrase}
    </span>
  ))
}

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
  const nav = useRef<HTMLElement>(null)
  const [current, setCurrent] = useState(() =>
    location.hash === '#full' && parts.length ? '#' + partID(parts[0]) : location.hash,
  )
  useEffect(() => {
    const directory = nav.current!
    if (CSS.supports('scroll-target-group: auto') && CSS.supports('selector(:target-current)')) {
      // Fragment navigation can finish before :target-current reflects the new
      // layout. Wait for the frame after layout before mirroring it in ARIA.
      let frame = 0
      function sync() {
        cancelAnimationFrame(frame)
        frame = requestAnimationFrame(() => {
          frame = requestAnimationFrame(() =>
            setCurrent(directory.querySelector<HTMLAnchorElement>('a:target-current')?.hash ?? ''),
          )
        })
      }
      const resize = new ResizeObserver(sync)
      resize.observe(directory)
      resize.observe(document.getElementById('full')!)
      document.addEventListener('scrollend', sync)
      return () => {
        resize.disconnect()
        cancelAnimationFrame(frame)
        document.removeEventListener('scrollend', sync)
      }
    }
    // Follow the chapter crossing the upper part of the viewport in older engines.
    const sections = document.querySelectorAll<HTMLElement>('#full .chapter')
    const observer = new IntersectionObserver(
      () => {
        const section = Array.from(sections).find((s) => s.getBoundingClientRect().bottom >= 32)
        setCurrent(section ? '#' + section.id : '')
      },
      { rootMargin: '-32px 0px 0px 0px' },
    )
    sections.forEach((s) => observer.observe(s))
    return () => observer.disconnect()
  }, [open])
  const links = (
    <ol>
      {parts.map((p) => (
        <li key={p.position}>
          <a
            href={'#' + partID(p)}
            aria-current={current === '#' + partID(p) ? 'location' : undefined}
            onClick={() => setOpen(false)}
          >
            {p.heading}
          </a>
        </li>
      ))}
    </ol>
  )
  return (
    <nav className="directory" aria-label="章节目录" ref={nav}>
      <div className="desktop-toc">
        <h2>章节目录</h2>
        {links}
      </div>
      <Collapsible.Root className="mobile-toc" open={open} onOpenChange={setOpen}>
        <Collapsible.Trigger className="link">
          {open ? '收起' : '展开'}章节目录 <Icon name="chevron-down" />
        </Collapsible.Trigger>
        <Collapsible.Content>{links}</Collapsible.Content>
      </Collapsible.Root>
      <a className="overview-link" href="#overview">
        返回速览
      </a>
    </nav>
  )
}

function Conclusion({ part }: { part: ReaderPart }) {
  return (
    <li>
      <a href={'#' + partID(part)}>
        <strong>{part.heading}</strong>
        <span>{lead(part.text)}</span>
        <Icon name="chevron-right" />
      </a>
    </li>
  )
}

function Summary({ item, heading: Heading = 'h2' }: { item: ReaderReport; heading?: 'h2' | 'h3' }) {
  const fullLink = long(item)
  return (
    <section className="reader-brief">
      <div className="between">
        <Heading>核心速览</Heading>
        {fullLink && (
          <a href="#full" className="read-full">
            阅读全文 <Icon name="chevron-right" />
          </a>
        )}
      </div>
      {fullLink ? <p className="prose opening">{lead(item.summary)}</p> : <Passage text={item.summary} />}
      {(!item.version || item.version === 1) && (
        <p className="reader-change">
          <strong>本期变化</strong>
          {item.changes}
        </p>
      )}
    </section>
  )
}

function AllocationComparison({ item }: { item: ReaderReport }) {
  const previous = item.previous
  return (
    <section className="outlook">
      <h2 id="allocation-title">配置倾向</h2>
      <table aria-labelledby="allocation-title">
        <thead>
          <tr>
            <th scope="col">资产</th>
            <th scope="col">本期</th>
            {previous && <th scope="col">上期</th>}
          </tr>
        </thead>
        <tbody>
          {item.allocations.map((view) => {
            const old = previous?.allocations.find((a) => a.asset === view.asset)
            const stance = view.stance ?? '见原文'
            return (
              <tr key={view.position}>
                <th scope="row">
                  <a href={'#' + partID(view)} aria-label={view.asset + '，本期' + stance + '，查看依据'}>
                    {view.asset}
                  </a>
                </th>
                <td>
                  {old?.stance && view.stance && old.stance !== view.stance ? (
                    <strong>{stance}</strong>
                  ) : (
                    stance
                  )}
                </td>
                {previous && <td>{old?.stance ?? '无可比值'}</td>}
              </tr>
            )
          })}
        </tbody>
      </table>
      {previous && (
        <a className="prior-report" href={reportHref(previous)}>
          查阅上期报告（{previous.period}）
        </a>
      )}
    </section>
  )
}

function Overview({ item, parts }: { item: ReaderReport; parts: ReaderPart[] }) {
  const highlights = parts.filter((p) => !isAttachment(p) && p.kind === 'body')
  return (
    <div id="overview" className="reader-overview" tabIndex={-1}>
      <Summary item={item} />
      {item.allocations.length > 0 && <AllocationComparison item={item} />}
      <section className="reader-digest">
        {highlights.length > 0 && (
          <>
            <h2>主要判断与风险</h2>
            <ul className="conclusions" role="list">
              {highlights.map((p) => (
                <Conclusion key={p.position} part={p} />
              ))}
            </ul>
          </>
        )}
        <details>
          <summary>完整摘要与引用</summary>
          <Passage text={item.summary} />
          {item.parts
            .filter((p) => p.kind === 'summary' && p.evidence.length)
            .map((p) => (
              <FactTable key={p.position} facts={p.evidence} title="速览引用数据" />
            ))}
        </details>
      </section>
    </div>
  )
}

// Only group the template's leading source lines. The approved paragraphs,
// dates and release notes stay intact and in their original order.
function Passage({ text }: { text: string }) {
  const lines = text.split('\n').map((line, i) => {
    const note =
      /^(?:交易日 \d|覆盖时间（UTC）|\d{4}-.+?（(?:统计期|交易日)）|\S+ \d{4}-\S+ .+（(?:发布于 |发布时刻未核实|历史背景)[^）]*）。$)/.test(
        line,
      )
    return {
      note,
      text: line,
      content: (
        <p key={i} className={note ? 'meta' : 'prose'}>
          <SourceText text={line} />
        </p>
      ),
    }
  })
  const start = lines.findIndex((line) => !line.note)
  const collapse = start >= 3 && lines.slice(start).some(({ note, text }) => !note && text.trim())
  return (
    <div className="passage">
      {collapse && (
        <details>
          <summary>数据与时间记录</summary>
          {lines.slice(0, start).map((line) => line.content)}
        </details>
      )}
      {lines.slice(collapse ? start : 0).map((line) => line.content)}
    </div>
  )
}

// Only link exact source records from this edition's approved evidence.
// Never turn an arbitrary URL in the manuscript or schedule into a link.
function Bibliography({ part }: { part: ReaderPart }) {
  const citations = new Map<string, { source: string; url: string; usage: string; names: Set<string> }>()
  for (const { source, url, usage, name } of part.evidence) {
    if (!url?.startsWith('https://')) continue
    const record = [source, url, usage].filter(Boolean).join(' · ')
    const citation = citations.get(record) ?? { source, url, usage, names: new Set<string>() }
    citation.names.add(name)
    citations.set(record, citation)
  }
  const lines = part.text.split('\n')
  return (
    <div className="reader-references">
      {lines.map((line, index) => {
        const ref = citations.get(line)
        return (
          <p key={index}>
            {ref ? (
              <>
                <Source url={ref.url}>
                  {ref.source} · {[...ref.names].join('、')}
                </Source>
                {ref.usage && (
                  <small>
                    <SourceText text={ref.usage} />
                  </small>
                )}
              </>
            ) : (
              <SourceText text={line} />
            )}
          </p>
        )
      })}
      {lines.some((line) => citations.has(line)) && (
        <details>
          <summary>查看原版出处记录</summary>
          <p className="prose">
            <SourceText text={part.text} />
          </p>
        </details>
      )}
    </div>
  )
}

function Chapter({
  part,
  charts,
  back,
  heading: Heading,
}: {
  part: ReaderPart
  charts: boolean
  back: boolean
  heading: 'h2' | 'h3'
}) {
  const [shown, setShown] = useState(charts)
  useEffect(() => {
    if (charts) setShown(true)
  }, [charts])
  const facts = part.evidence
  const attachment = isAttachment(part)
  return (
    <section className="chapter" id={partID(part)} tabIndex={-1}>
      <Heading>{part.heading}</Heading>
      {part.kind === 'chart' && facts.length ? (
        <>
          <FactTable facts={facts} title="本版数据附录" />
          <details>
            <summary>查看原版数据说明</summary>
            <p className="prose">{part.text}</p>
          </details>
        </>
      ) : part.heading === sourceHeading ? (
        <Bibliography part={part} />
      ) : (
        <Passage text={part.text} />
      )}
      {facts.length > 0 && !attachment && (
        <div className="actions chapter-actions">
          <button
            className="link"
            type="button"
            aria-label={(shown ? '收起图表' : '查看图表') + ' · ' + part.heading}
            aria-expanded={shown}
            aria-controls={'evidence-' + part.position}
            onClick={() => setShown(!shown)}
          >
            {shown ? '收起图表' : '查看图表'}
          </button>
          <div className="chapter-citations">
            <small>本章 {facts.length} 条引用</small>
            <FactSources facts={facts} label={part.heading + '，共 ' + facts.length + ' 条引用'} />
          </div>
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

export function Article({
  item,
  controls,
  embedded = false,
}: {
  item: ReaderReport
  controls?: ReactNode
  embedded?: boolean
}) {
  const layered = long(item)
  const heading = embedded ? 'h3' : 'h2'
  const [anchor, setAnchor] = useState(location.hash)
  const full = !layered || anchor === '#full' || anchor.startsWith('#part-')
  const previous = useRef<{ hash: string; top: number } | null>(null)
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
    if (!full && previous.current) {
      const target = document
        .getElementById('overview')
        ?.querySelector<HTMLAnchorElement>('a[href="' + previous.current.hash + '"]')
      window.scrollTo({ top: previous.current.top })
      // If the viewport changed since the jump, allow focus to reveal the link.
      target?.focus()
      return
    }
    if (!anchor) return
    const target =
      document.getElementById(anchor.slice(1)) ?? document.getElementById(full ? 'full' : 'overview')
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
        if (!full && link?.hash && link.closest('#overview'))
          previous.current = { hash: link.hash, top: window.scrollY }
      }}
    >
      <Notice item={item} />
      <div className="reader-tools">
        <div className="reader-publication byline">
          <span>
            {item.version === null ? '可读' : item.version === 1 ? '首发' : '更新'}{' '}
            <time dateTime={item.availableAt}>{time(item.availableAt)}</time>
          </span>
          <span>
            数据截止 <time dateTime={item.cutoff}>{time(item.cutoff)}</time>
          </span>
          <strong>{versionName(item.version)}</strong>
          <VersionLog item={item} />
        </div>
        {controls}
      </div>
      {item.version && item.version > 1 && <Revisions item={item} heading={heading} />}
      {!replay && (
        <p className="meta reviewer">
          撰稿 {item.author}　审阅 {item.reviewer}　{time(item.reviewedAt)}
        </p>
      )}
      {item.original && (
        <p>
          <Source url={item.original.url}>
            {item.original.title} · {item.original.source}
          </Source>
        </p>
      )}
      {layered && !full && <Overview item={item} parts={chapters} />}
      {full && (
        <div className={layered ? 'reading-layout' : ''} id="full" tabIndex={-1}>
          {layered && <Directory parts={chapters} />}
          <div className="text-column">
            {!layered && <Summary item={item} heading={heading} />}
            {chapters.map((p, i) => (
              <Chapter
                key={p.position}
                part={p}
                heading={heading}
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
  const controls = (
    <div className="actions meta reader-sync">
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
      {next && !newer && !latest.error && (
        <time dateTime={latest.response!.asOf}>已检查 {time(latest.response!.asOf, true).slice(11)}</time>
      )}
    </div>
  )
  return (
    <>
      <div className="updates meta">
        <div role="status" id="updates" tabIndex={-1}>
          {suspended && <p className="notice">已有更正或来源冲突，原分析已暂停。请先核对事实快讯。</p>}
          {progress && !suspended && (
            <p className="notice">
              新版{state(progress.state)}
              {progress.overdue && '，已过目标时间'}。下方保留{versionName(item.version)}，
              {progress.headings?.length ? progress.headings.join('、') : '相关判断'}待复核。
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
      </div>
      {!suspended || item.suspended ? <Article item={item} controls={controls} /> : controls}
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
    <div className="reader-page">
      <nav className="reader-path meta" aria-label="报告位置">
        <ol role="list">
          <li>
            <a href="/reports?view=reports">研究报告</a>
          </li>
          {item && (
            <li>
              <Icon name="chevron-right" />
              <a href={reportHref(item)} aria-current="page">
                {item.period} {names[item.kind]}
              </a>
            </li>
          )}
        </ol>
      </nav>
      <Feedback load={load} what="报告" />
      {item ? (
        <>
          <h1 className="issue-title">
            <PhraseTitle title={item.title} />
          </h1>
          {item.eventFamily && (
            <a href={eventHref({ family: item.eventFamily, period: item.period })}>查看事件与事实快讯</a>
          )}
          <ReadingCopy item={item} />
        </>
      ) : (
        <h1>报告详情</h1>
      )}
    </div>
  )
}
