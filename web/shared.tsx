import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import type { ReaderItem } from '../server/reader/reports.ts'
import { Icon } from './icon.tsx'

export const search = new URLSearchParams(location.search)
export const replay = document.documentElement.dataset.dataset === 'replay'
export const names = { daily: '日报', weekly: '周报', monthly: '月报', quarterly: '季报', event: '事件点评' }
export const long = (r: ReaderItem) => !['daily', 'event'].includes(r.kind)
export const reportHref = (r: { id: string; version: number | null }, hash = '') =>
  '/read?' + new URLSearchParams({ id: r.id, ...(r.version && { version: String(r.version) }) }) + hash
export const eventHref = (r: { family: string; period: string }) =>
  '/event?' + new URLSearchParams({ family: r.family, period: r.period })
export const metricHref = (id: string) => '/data?' + new URLSearchParams({ metric: id })
export const versionName = (v: number | null) => (v === null ? '附保留意见' : '第 ' + v + ' 版')
export const encode = encodeURIComponent
const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 12 })
const percentage = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 4 })
const clock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})
export function time(value?: string | null, seconds = false) {
  if (!value || !Number.isFinite(Date.parse(value))) return '时间待定'
  return clock.format(new Date(value)).slice(0, seconds ? 19 : 16)
}
export function value(n?: number | null, unit = '', sign = false) {
  if (n == null || !Number.isFinite(n)) return '暂无'
  const formatter = unit === '%' && Math.abs(n) >= 0.0001 ? percentage : number
  const num = n && Math.abs(n) < 1e-12 ? n.toString() : formatter.format(n)
  return (sign && n > 0 ? '+' : '') + num + (unit && unit !== '%' ? ' ' : '') + unit
}
export function state(code: string) {
  const states: Record<string, string> = {
    published: '已定稿',
    ready: '待出刊',
    reviewing: '审阅中',
    queued: '排队中',
    writing: '撰写中',
    revising: '返修中',
    with_reservations: '附保留意见',
    blocked: '核验未通过',
    revise: '待返修',
    superseded: '已更新',
    retryable: '等待后台重试',
    failed: '失败',
    scheduled: '待公布',
    rescheduled: '已改期',
    cancelled: '已取消',
    holiday: '假期调整',
    date_pending: '日期待定',
    time_pending: '时间待定',
    outside_collection_profile: '当前未监测',
    recorded: '已记录',
    source_conflict: '来源冲突，暂停分析',
    awaiting_original: '等待原文',
    not_started: '尚未启动',
    unavailable: '不可用',
    stopped: '已停止',
    stale: '心跳过期',
    running: '运行中',
    ok: '成功',
    partial: '部分缺失',
    empty: '无数据',
    pending: '待补充',
    backoff: '等待重试',
    paused: '已暂停',
    active: '执行中',
    ready_to_run: '等待执行',
    blocked_source: '来源已暂停',
  }
  return Object.hasOwn(states, code) ? states[code] : code
}

type Snapshot<T> = { result: T; asOf: string; dataset: 'replay' | 'live' }
type Load<T> = { url: string; response?: Snapshot<T>; error?: string; busy: boolean }
export function useRead<T>(url: string) {
  const [n, setN] = useState(0)
  const [load, set] = useState<Load<T>>({ url, busy: true })
  const refresh = useCallback(() => setN((i) => i + 1), [])
  useEffect(() => {
    const controller = new AbortController()
    let timeout = 0
    let signal = controller.signal
    if (typeof AbortSignal.any === 'function' && typeof AbortSignal.timeout === 'function') {
      signal = AbortSignal.any([signal, AbortSignal.timeout(20000)])
    } else {
      timeout = window.setTimeout(() => controller.abort(new DOMException('timeout', 'TimeoutError')), 20000)
    }
    let active = true
    set((old) => ({ url, busy: true, response: old.url === url ? old.response : undefined }))
    async function run() {
      let error = '无法连接阅读服务，请检查连接后重试。'
      try {
        const res = await fetch('/api/reader/' + url, { signal, cache: 'no-store' })
        if (!res.ok) {
          error =
            res.status === 404
              ? '此内容尚不可读，可能仍在审阅或已暂停展示。'
              : res.status === 400
                ? '查询条件无效，请检查日期或版本。'
                : res.status === 503
                  ? '当前资料库需要升级，暂时无法读取。'
                  : [401, 403].includes(res.status)
                    ? '当前没有阅读权限。'
                    : '读取失败，请稍后重试。'
          throw new Error()
        }
        error = '无法识别返回的内容，请重新读取。'
        const response = (await res.json()) as Snapshot<T>
        if (!response.result || response.dataset !== (replay ? 'replay' : 'live') || !response.asOf)
          throw new Error()
        if (active) set({ url, response, busy: false })
      } catch {
        if (signal.reason?.name === 'TimeoutError') error = '读取超时，请检查连接后重试。'
        if (active) set((old) => ({ ...old, busy: false, error }))
      } finally {
        window.clearTimeout(timeout)
      }
    }
    void run()
    return () => {
      active = false
      controller.abort()
      window.clearTimeout(timeout)
    }
  }, [url, n])
  return { ...(url === load.url ? load : ({ url, busy: true } as Load<T>)), refresh }
}

export function Feedback({
  load,
  what,
  focusTarget,
}: {
  load: ReturnType<typeof useRead>
  what: string
  focusTarget?: RefObject<HTMLElement | null>
}) {
  const retrying = useRef(false)
  useEffect(() => {
    if (retrying.current && !load.busy && !load.error && load.response) {
      const target = focusTarget?.current ?? document.getElementById('content')
      target?.focus()
      retrying.current = false
    }
  }, [load.busy, load.error, load.response, focusTarget])
  if (load.error || (retrying.current && load.busy))
    return (
      <div className="notice">
        <p role="alert">
          {load.error
            ? what + ' · ' + load.error + (load.response ? ' 仍显示上次读取的内容。' : '')
            : '正在重新读取…'}
        </p>
        <button
          type="button"
          aria-disabled={load.busy}
          onClick={() => {
            if (!load.busy) {
              retrying.current = true
              load.refresh()
            }
          }}
        >
          重新读取
        </button>
      </div>
    )
  return !load.response && load.busy ? (
    <p className="loading" role="status">
      正在读取{what}…
    </p>
  ) : null
}

export function useTitle(title: string) {
  useEffect(() => {
    document.title = title + ' | 全球宏观研究'
  }, [title])
}

export function Select({
  label,
  options,
  selected,
  onChange,
  empty = '全部',
}: {
  label: string
  options: string[] | Record<string, string>
  selected: string
  onChange: (x: string) => void
  empty?: string | null
}) {
  const id = useId()
  return (
    <div className="field select-field">
      <label htmlFor={id}>{label}</label>
      <select id={id} name={id} value={selected} onChange={(e) => onChange(e.target.value)}>
        {empty && <option value="">{empty}</option>}
        {(Array.isArray(options) ? options.map((x) => [x, x]) : Object.entries(options)).map(([k, t]) => (
          <option key={k} value={k}>
            {t}
          </option>
        ))}
      </select>
    </div>
  )
}

export function Keyword({
  label,
  query,
  onChange,
}: {
  label: string
  query: string
  onChange: (s: string) => void
}) {
  const id = useId()
  return (
    <div className="field grow">
      <label htmlFor={id}>{label}</label>
      <div className="query">
        <Icon name="search" />
        <input type="search" name="q" id={id} value={query} onChange={(e) => onChange(e.target.value)} />
      </div>
    </div>
  )
}

// Keep publisher attribution verbatim when it includes a full English notice.
export function SourceText({ text }: { text: string }) {
  const passages = text.split(
    /(© [0-9]+ Federal Reserve Bank of New York\.[^\n。]*?newyorkfed\.org\.|Source: Sveriges Riksbank)/g,
  )
  return (
    <>
      {passages.map((part, i) =>
        i % 2 ? (
          <span key={i} lang="en">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </>
  )
}

export function Source({ url, children }: { url?: string | null; children: ReactNode }) {
  let safe = false
  try {
    const link = new URL(url ?? '')
    safe = link.protocol === 'https:' && !link.username && !link.password
  } catch {
    /* An absent reference still needs an explicit label. */
  }
  return safe ? (
    <a href={url!} target="_blank" rel="noopener noreferrer">
      {children}
      <Icon name="external-link" />
      <span className="sr-only">（新标签页）</span>
    </a>
  ) : (
    <span>{children}（无可用链接）</span>
  )
}

// Only add a chart tab stop when keyboard scrolling is actually needed.
// Tables can also overflow vertically and keep their named region at all sizes.
export function ScrollArea({
  label,
  type,
  children,
}: {
  label: string
  type: 'sheet' | 'graph'
  children: ReactNode
}) {
  const hint = useId()
  const ref = useRef<HTMLDivElement>(null)
  const [wide, setWide] = useState(false)
  useLayoutEffect(() => {
    const area = ref.current!
    // The chart SVG is redrawn by a second ResizeObserver. Its previous
    // size can outlive the frame, so measure the layout box itself here.
    const check = () => {
      const width =
        type === 'graph' && area.firstElementChild ? area.firstElementChild.clientWidth : area.scrollWidth
      setWide(width > area.clientWidth + 1)
    }
    // Establish the scroll hint and accessible description before the first
    // paint, rather than changing the reader's region as it starts traversal.
    check()
    const observer = new ResizeObserver(check)
    observer.observe(area)
    if (area.firstElementChild) observer.observe(area.firstElementChild)
    return () => observer.disconnect()
  }, [type])
  const focusable = type === 'sheet' || wide
  return (
    <>
      {wide && (
        <small className="scroll-hint" id={hint}>
          可横向滚动查看完整{type === 'sheet' ? '表格' : '图表'}
        </small>
      )}
      <div
        className={type}
        ref={ref}
        role={focusable ? 'region' : undefined}
        tabIndex={focusable ? 0 : undefined}
        aria-label={focusable ? label : undefined}
        aria-describedby={wide ? hint : undefined}
        onFocus={(event) => {
          if (wide && event.target !== event.currentTarget && !event.target.closest('dialog')) {
            event.target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
          }
        }}
      >
        {children}
      </div>
    </>
  )
}

export function Table({
  title,
  headers,
  children,
}: {
  title: string
  headers: string[]
  children: ReactNode
}) {
  return (
    <ScrollArea label={title} type="sheet">
      <table>
        <caption>{title}</caption>
        <thead>
          <tr>
            {headers.map((h) => (
              <th scope="col" key={h}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </ScrollArea>
  )
}

export function useAutoRefresh(refresh: () => void) {
  const [auto, setAuto] = useState(true)
  useEffect(() => {
    if (!auto) return
    function check() {
      if (!document.hidden && !document.querySelector('dialog[open]')) refresh()
    }
    const timer = window.setInterval(check, 30000)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [auto, refresh])
  return (
    <button type="button" className="link" onClick={() => setAuto(!auto)}>
      {auto ? '暂停自动检查' : '恢复自动检查'}
    </button>
  )
}
