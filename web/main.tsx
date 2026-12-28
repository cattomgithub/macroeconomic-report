import './style.css'
import { createRoot } from 'react-dom/client'
import { Home, Archive, Review } from './library.tsx'
import { Calendar, EventPage, Settings } from './operations.tsx'
import { Reader } from './reader.tsx'
import { BriefReader } from './brief.tsx'
import { DataPage } from './data.tsx'
import { replay, search } from './shared.tsx'
import { Icon } from './icon.tsx'
import './library.css'
import './operations.css'
import './reader.css'
import './data.css'

const routes = {
  '/': ['首页', Home, '首页'],
  '/reports': ['研究报告', Archive, '报告'],
  '/calendar': ['经济日历', Calendar, '日历'],
  '/data': ['宏观数据', DataPage, '数据'],
  '/review': ['观点复盘', Review, '复盘'],
  '/settings': ['设置与任务', Settings],
  '/read': ['报告详情', search.has('brief') ? BriefReader : Reader],
  '/event': ['事件详情', EventPage],
} as const
const path = location.pathname as keyof typeof routes
const [title, Page] = routes[path]
document.title = title + ' | 全球宏观研究'
const active = path === '/read' ? '/reports' : path === '/event' ? '/calendar' : path

function Shell() {
  return (
    <>
      <a href="#content" className="skip" onClick={jump}>
        跳到正文
      </a>
      <header className="mast">
        <a className="brand" href="/">
          <Icon name="chart-candlestick" />
          全球宏观研究
        </a>
        <nav aria-label="主导航">
          <ul role="list">
            {Object.entries(routes).map(
              ([url, [name, , short]]) =>
                short && (
                  <li key={url}>
                    <a href={url} aria-current={active === url ? 'page' : undefined}>
                      <span className="long-name">{name}</span>
                      <span className="short-name">{short}</span>
                    </a>
                  </li>
                ),
            )}
          </ul>
        </nav>
        <div className="tools">
          <form action="/data" role="search" aria-label="快速查找指标" className="query mast-search">
            <label htmlFor="quick-search" className="sr-only">
              查找宏观指标
            </label>
            <input id="quick-search" name="q" type="search" placeholder="搜索指标" required />
            <button type="submit" className="link" aria-label="搜索指标">
              <Icon name="search" />
            </button>
          </form>
          {replay && <span className="replay">回放样稿</span>}
          <a
            href="/settings"
            className="settings"
            aria-label="设置与任务"
            aria-current={active === '/settings' ? 'page' : undefined}
          >
            <Icon name="settings" />
            <span>设置与任务</span>
          </a>
        </div>
      </header>
      <main className="wrap" id="content" tabIndex={-1}>
        <Page />
      </main>
      <footer className="wrap between">
        <span>{replay && '历史回放，使用模拟时钟。'}除注明外，均为北京时间。</span>
        <a href="#content" onClick={jump}>
          返回顶部
        </a>
      </footer>
    </>
  )
}

function jump(event: React.MouseEvent<HTMLAnchorElement>) {
  // Preserve a deep link into the full report while bypassing the navigation.
  event.preventDefault()
  const content = document.getElementById('content')
  content?.focus()
  content?.scrollIntoView()
}
createRoot(document.getElementById('root')!).render(<Shell />)
