import { createRoot } from 'react-dom/client'
import { Home, Archive, Review } from './library.tsx'
import { Calendar, EventPage, Settings } from './operations.tsx'
import { Reader } from './reader.tsx'
import { DataPage } from './data.tsx'
import { replay } from './shared.tsx'
import './style.css'

const routes = {
  '/': ['首页', Home],
  '/reports': ['研究报告', Archive],
  '/calendar': ['经济日历', Calendar],
  '/data': ['宏观数据', DataPage],
  '/review': ['观点复盘', Review],
  '/settings': ['设置与任务', Settings],
  '/read': ['报告详情', Reader],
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
        <div className="wrap mastrow">
          <a className="brand" href="/">
            <svg
              aria-hidden="true"
              width="34"
              height="34"
              viewBox="0 0 36 36"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.65"
            >
              <circle cx="18" cy="18" r="16" />
              <ellipse cx="18" cy="18" rx="8" ry="16" />
              <path d="M2 18h32M6 8q12 7 24 0M6 28q12-7 24 0M18 2v32" />
            </svg>
            全球宏观研究
          </a>
          <nav aria-label="主导航">
            <ul>
              {Object.entries(routes)
                .slice(0, 5)
                .map(([url, [name]]) => (
                  <li key={url}>
                    <a href={url} aria-current={active === url ? 'page' : undefined}>
                      {name}
                    </a>
                  </li>
                ))}
            </ul>
          </nav>
          <a href="/settings" className="settings" aria-current={active === '/settings' ? 'page' : undefined}>
            设置与任务
          </a>
        </div>
      </header>
      <main className="wrap" id="content" tabIndex={-1}>
        {replay && <p className="replay">历史回放 · 样稿与模拟时钟，仅供核验</p>}
        <Page />
      </main>
      <footer className="wrap between">
        <span>全球宏观研究 · 个人阅读</span>
        <span>除注明外，时间均为北京时间</span>
        <a href="#content" onClick={jump}>
          回到正文开头
        </a>
      </footer>
    </>
  )
}
function jump(event: React.MouseEvent<HTMLAnchorElement>) {
  // Preserve a deep link into the full report while bypassing the masthead.
  event.preventDefault()
  const content = document.getElementById('content')
  content?.focus()
  content?.scrollIntoView()
}
createRoot(document.getElementById('root')!).render(<Shell />)
