import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { test, expect, type Page, type Locator } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { buildApi } from '../server/api.ts'
import { openWriter } from '../server/db.ts'
import { initializeCatalog } from '../server/collection/catalog.ts'

const month = '/read?id=monthly-2026-04&version=1'
const jobs = '/event?family=US-NFP&period=2026-03'
const seed = 'scripts/phase-6/seed.ts'
let dir: string, base: string, empty: string
const servers: ReturnType<typeof buildApi>[] = []

// The simulator lives only in the isolated browser context. No test module
// or script endpoint is registered on the reader server.
async function screenReader(page: Page, selector = 'main') {
  const path = fileURLToPath(import.meta.resolve('@guidepup/virtual-screen-reader/browser.js'))
  const url = '/__test_reader__.js'
  await page.route('**' + url, (r) => r.fulfill({ path, contentType: 'text/javascript' }), { times: 1 })
  const reader = await page.evaluateHandle(
    async ({ selector, url }) => {
      const { virtual } = (await import(url)) as typeof import('@guidepup/virtual-screen-reader')
      const container = document.querySelector<HTMLElement>(selector)
      if (!container) throw Error('missing reader container')
      await virtual.start({ container })
      return virtual
    },
    { selector, url },
  )
  return {
    log: () => reader.evaluate((v) => v.spokenPhraseLog()),
    traverse: () =>
      reader.evaluate(async (v) => {
        const start = v.activeNode
        for (let n = 0; n < 2000; n++) {
          await v.next()
          if (!v.activeNode || v.activeNode === start) return v.spokenPhraseLog()
        }
        throw Error('virtual cursor did not reach the end')
      }),
    stop: async () => {
      await reader.evaluate((v) => v.stop())
      await reader.dispose()
    },
  }
}
async function serve(file: string) {
  const app = buildApi(file)
  servers.push(app)
  return app.listen({ port: 0, host: '127.0.0.1' })
}

test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'macro-site-'))
  const sample = join(dir, 'sample.sqlite'),
    blank = join(dir, 'empty.sqlite')
  execFileSync(process.execPath, [seed, sample])
  const db = openWriter(blank, 'replay')
  initializeCatalog(db)
  db.close()
  base = await serve(sample)
  empty = await serve(blank)
})
test.afterAll(async () => {
  await Promise.all(servers.map((a) => a.close()))
  if (dir) rmSync(dir, { recursive: true, force: true })
})

const errors = new WeakMap<Page, string[]>()
test.beforeEach(({ page }) => {
  errors.set(page, [])
  page.on('pageerror', (e) => errors.get(page)!.push(e.message))
})
test.afterEach(({ page }) => expect(errors.get(page)).toEqual([]))

async function fit(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    page.url(),
  ).toBeLessThanOrEqual(1)
}
async function audit(page: Page) {
  await fit(page)
  const report = await new AxeBuilder({ page }).analyze()
  expect(
    report.violations.map((v) => [v.id, v.nodes.map((n) => [n.target, n.failureSummary])]),
    page.url(),
  ).toEqual([])
}
async function ready(page: Page, route: string, url = base) {
  await page.goto(url + route)
  await expect(page.locator('main h1').first()).toBeAttached()
  await expect(page.locator('.loading')).toHaveCount(0)
  await expect(page.locator('main [role=alert]').filter({ hasText: /读取失败|无法连接/ })).toHaveCount(0)
}
async function tabTo(page: Page, target: Locator, count = 60) {
  for (let i = 0; i < count; i++) {
    if (await target.evaluate((e) => e === document.activeElement)) return
    await page.keyboard.press('Tab')
    const ok = await page.evaluate(() => {
      const el = document.activeElement!
      if (el === document.body) return false
      const r = el.getBoundingClientRect(),
        css = getComputedStyle(el)
      const x = Math.max(0, Math.min(innerWidth - 1, r.left + r.width / 2)),
        y = Math.max(0, Math.min(innerHeight - 1, r.top + r.height / 2))
      const hit = document.elementFromPoint(x, y)
      return css.outlineStyle !== 'none' && r.bottom > 0 && r.top < innerHeight && el.contains(hit)
        ? true
        : el.outerHTML.slice(0, 95)
    })
    expect(ok, 'Tab stop must be visible and unobscured').toBe(true)
  }
  throw Error('Unreachable by keyboard: ' + target)
}

test('complete pages, reflow, text spacing and 200% text', async ({ page }) => {
  for (const route of [
    '/',
    '/reports',
    month,
    month + '#part-1',
    '/calendar',
    jobs,
    '/data',
    '/data?view=markets',
    '/review',
    '/settings',
  ]) {
    await ready(page, route)
    if (route === '/data' || route === '/' || route.includes('#part'))
      await expect(page.locator('.plot svg').first()).toBeVisible()
    await expect(page.locator('main h1:visible')).toHaveCount(1)
    await audit(page)
    const viewport = page.viewportSize()!
    await page.setViewportSize({ width: 320, height: 720 })
    await fit(page)
    await page.setViewportSize(viewport)
    const style = await page.addStyleTag({
      content:
        'html{font-size:200%} body :is(p,a,li,td,th,label,button,select){line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important} p{margin-block-end:2em!important}',
    })
    await fit(page)
    await style.evaluate((e) => e.parentNode?.removeChild(e))
  }
})
test('all five formats and third review warnings', async ({ page }) => {
  for (const [id, layered] of [
    ['daily-2026-04-13', false],
    ['US-CPI-2026-03', false],
    ['weekly-2026-04-12', true],
    ['quarterly-2026-Q1', true],
    ['monthly-2026-04', true],
  ] as const) {
    await ready(page, '/read?id=' + id)
    await expect(page.locator('article')).toBeVisible()
    await expect(page.locator('#overview')).toHaveCount(layered ? 1 : 0)
    if (id.startsWith('quarterly')) {
      await expect(page.locator('article .notice')).toContainText('第三次审阅意见')
      await expect(page.locator('article .versions')).toHaveCount(0)
    }
    if (layered) await page.getByRole('link', { name: '阅读全文' }).click()
    await expect(page.locator('.chapter').first()).toBeVisible()
    await audit(page)
  }
})
test('filters, empty results, events, review and task checks', async ({ page }) => {
  await ready(page, '/reports')
  await page.getByLabel('报告类型').selectOption('monthly')
  await page.getByLabel('期次').selectOption('2026-04')
  await page.getByLabel('研究主题').selectOption('美国')
  await expect(page.locator('.report-list li')).toHaveCount(1)
  await audit(page)
  await page.getByLabel('搜索标题或摘要').fill('无此题名')
  await expect(page.getByRole('status')).toContainText('没有符合')
  await audit(page)
  await page.getByText('清除筛选').click()
  await expect(page.locator('.report-list li')).toHaveCount(6)
  await ready(page, '/calendar')
  await page.getByLabel('事件状态').selectOption('reviewing')
  await expect(page.locator('.events li')).toHaveCount(1)
  await audit(page)
  await page.getByRole('link', { name: /非农就业/ }).click()
  await expect(page.getByRole('status')).toContainText('超过 30 分钟')
  await expect(page.getByText('暂无可核验预期').first()).toBeVisible()
  await expect(page.locator('article')).toHaveCount(0)
  await ready(page, '/review')
  await page.getByLabel('资产类别').selectOption('债券')
  await expect(page.locator('.views').first()).toContainText('中性')
  await audit(page)
  await page
    .getByRole('link', { name: /上期债券/ })
    .first()
    .click()
  await expect(page.locator('#part-11')).toContainText('暂不判断')
  await expect(page).toHaveURL(/monthly-2026-03.*version=1#part-11/)
  await ready(page, '/settings')
  await expect(page.getByText('模型响应超时')).toBeVisible()
  const response = page.waitForResponse((r) => r.url().endsWith('/reader/tasks') && r.request().method() === 'GET')
  await page.getByRole('button', { name: '重新检查状态' }).click()
  expect((await response).status()).toBe(200)
})
test('touch or pointer from overview to same-version evidence, original and back', async ({ page, isMobile }) => {
  await ready(page, '/')
  if (isMobile) {
    await page.getByText('展开全部行情').tap()
    await expect(page.locator('.ticker li').last()).toBeVisible()
    await audit(page)
    await page.getByText('收起行情').tap()
  }
  const activate = async (l: Locator) => (isMobile ? l.tap() : l.click())
  await activate(page.getByRole('link', { name: '阅读速览' }))
  const link = page.getByRole('link', { name: /债券.*中性/ }).first()
  await link.scrollIntoViewIfNeeded()
  const y = await page.evaluate(() => scrollY)
  await activate(link)
  await expect(page).toHaveURL(/version=1#part-11/)
  const part = page.locator('#part-11')
  await expect(part).toBeFocused()
  await expect(part.locator('.plot svg')).toBeVisible()
  await activate(part.getByRole('button', { name: /查看数据表/ }))
  await expect(part.locator('table')).toBeVisible()
  await audit(page)
  const trigger = part.locator('.evidence').getByRole('button', { name: /来源与口径/ })
  await activate(trigger)
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await audit(page)
  const source = dialog.getByRole('link').first()
  const href = await source.getAttribute('href')
  expect(href).toMatch(/^https:\/\//)
  // Intercept only the cited site. Exercise navigation and return without a network dependency.
  await page
    .context()
    .route(href!, (route) => route.fulfill({ contentType: 'text/plain', body: 'offline reference' }))
  const popup = page.waitForEvent('popup')
  await activate(source)
  const original = await popup
  await original.waitForLoadState()
  expect(original.url()).toEqual(href)
  await original.close()
  await activate(dialog.getByRole('button', { name: '关闭' }))
  await expect(trigger).toBeFocused()
  await activate(part.getByRole('link', { name: '返回速览' }))
  await expect(link).toBeFocused()
  await expect.poll(() => page.evaluate(() => scrollY)).toBeCloseTo(y, -1)
  await activate(page.getByRole('link', { name: '阅读全文' }))
  if (isMobile) {
    await activate(page.getByRole('button', { name: /章节目录/ }))
    await audit(page)
  }
  await activate(page.getByRole('navigation', { name: '章节目录' }).getByRole('link', { name: '日本' }))
  await expect(page.locator('#part-5')).toBeFocused()
  await expect(page.locator('#part-5 .plot svg')).toBeVisible()
})

test('keyboard-only search, directory, data table, modal and focus return', async ({ page, isMobile }) => {
  if (isMobile) {
    // WebKit exposes text entry through the touch keyboard. Exercise it
    // without assuming a system setting for full external keyboard access.
    await ready(page, '/data')
    const input = page.getByLabel('搜索指标或口径')
    await input.tap()
    await page.keyboard.type('us.cpi.')
    await expect(page.getByLabel('指标', { exact: true })).toHaveValue('us.cpi.mom')
    await page.keyboard.type('yoy')
    await expect(page.locator('figcaption')).toContainText('同比')
    await page.getByRole('button', { name: /查看数据表/ }).tap()
    await page.getByRole('button', { name: /来源与口径/ }).tap()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: /来源与口径/ })).toBeFocused()
    return
  }
  await ready(page, '/reports')
  await tabTo(page, page.locator('.skip'))
  await page.keyboard.press('Enter')
  await tabTo(page, page.getByLabel('搜索标题或摘要'))
  await page.keyboard.type('2026-04')
  await expect(page.locator('.report-list li').first()).toContainText('月报')
  await tabTo(page, page.locator('.report-list a').first())
  await page.keyboard.press('Enter')
  await tabTo(page, page.getByRole('link', { name: '阅读全文' }))
  await page.keyboard.press('Enter')
  await tabTo(
    page,
    page.getByRole('navigation', { name: '章节目录' }).getByRole('link', { name: '全球主题与市场定价' }),
  )
  await page.keyboard.press('Enter')
  await expect(page.locator('#part-1')).toBeFocused()
  const chapter = page.locator('#part-1')
  const selection = chapter.getByLabel('图表指标')
  await tabTo(page, selection)
  await expect(selection).toBeFocused()
  await tabTo(page, chapter.getByRole('button', { name: /查看数据表/ }))
  await page.keyboard.press('Space')
  await tabTo(page, chapter.getByRole('region'))
  const trigger = chapter.locator('.evidence').getByRole('button', { name: /来源与口径/ })
  await tabTo(page, trigger)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog').getByRole('button', { name: '关闭' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('dialog').getByRole('link').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(chapter.getByRole('link', { name: /Treasury/ }).last()).toBeFocused()
  await ready(page, '/data')
  await tabTo(page, page.getByLabel('搜索指标或口径'))
  await page.keyboard.type('us.cpi.')
  const selector = page.getByLabel('指标', { exact: true })
  await expect(selector).toHaveValue('us.cpi.mom')
  await page.keyboard.type('yoy')
  await tabTo(page, selector)
  await expect(selector).toHaveValue('us.cpi.yoy')
  await tabTo(page, page.getByRole('button', { name: /查看数据表/ }))
  await page.keyboard.press('Enter')
  await tabTo(page, page.getByRole('region'))
  const tree = await page.locator('table').ariaSnapshot()
  expect(tree).toContain('columnheader "报告期"')
  expect(tree).toContain('rowheader')
  expect(tree).toContain('2026-03')
})

test('historical cutoff, fallback dates, invalid input, missing scope and revisions', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, 'Temporal', { value: undefined, configurable: true })
  })
  await ready(page, '/data?metric=jp.gdp.annualized')
  await expect(page.locator('figcaption')).toContainText('1.8%')
  await page.getByLabel('历史截点（北京时间）').fill('2026-05-20T06:00')
  await page.getByRole('button', { name: '按截点查看' }).click()
  await expect(page.locator('figcaption')).toContainText('2.1%')
  await audit(page)
  await page.getByText('查看最新修订').click()
  await expect(page.locator('figcaption')).toContainText('1.8%')
  await page.getByRole('button', { name: /查看数据表/ }).click()
  await expect(page.getByRole('rowheader').first()).toContainText('2026-Q1')
  await page
    .getByRole('button', { name: /来源与口径/ })
    .first()
    .click()
  await expect(page.getByRole('dialog')).toContainText('2.1%')
  await audit(page)
  await page.getByRole('button', { name: '关闭' }).click()
  await page.getByLabel('历史截点（北京时间）').fill('2099-01-10T08:00')
  await page.getByText('按截点查看').click()
  await expect(page.locator('#date-error')).toContainText('有效北京时间')
  await audit(page)
  await page.getByText('查看最新修订').click()
  await page.getByLabel('经济体').selectOption('中国')
  await page.getByLabel('维度').selectOption('增长景气')
  await expect(page.locator('.ruled h2')).toContainText('中国')
  await page.getByLabel('搜索指标或口径').fill('不存在')
  await expect(page.getByText('没有符合条件的指标', { exact: false })).toBeVisible()
  await audit(page)
  await ready(page, '/data?metric=ea.wages')
  const scopes = page.getByLabel('统计范围与口径')
  await scopes.selectOption('1')
  await expect(page.locator('figcaption')).toContainText(await scopes.locator('option:checked').innerText())
  await ready(page, '/data?view=markets')
  await expect(page.locator('tbody')).toContainText('暂无网页展示授权')
  await expect(page.locator('tbody')).toContainText('数据已过期')
})

test('empty database, errors, safe retry, slow reads, abort and chart fallback', async ({ page }) => {
  for (const route of ['/', '/reports', '/review', '/settings', '/data', '/calendar']) {
    await ready(page, route, empty)
    await audit(page)
  }
  for (const route of ['/', '/reports', month, '/calendar', jobs, '/review', '/settings', '/data']) {
    await page.route('**/api/reader/**', (r) => r.fulfill({ status: 500, json: { error: 'secret details' } }))
    await page.goto(base + route)
    await expect(page.getByRole('alert').first()).toContainText('读取失败')
    await expect(page.locator('body')).not.toContainText('secret details')
    await audit(page)
    await page.unroute('**/api/reader/**')
    await page.getByRole('button', { name: '重新读取' }).click()
    await expect(page.getByRole('button', { name: '重新读取' })).toHaveCount(0)
    await expect(page.locator('#content')).toBeFocused()
  }
  await page.route('**/reader/series/us.cpi.mom', async (r) => {
    await new Promise((resolve) => setTimeout(resolve, 750))
    await r.fulfill({ status: 500 }).catch(() => {})
  })
  await page.goto(base + '/data')
  await expect(page.locator('.loading')).toContainText('指标序列')
  await expect(page.getByText('暂无可读报告。')).toHaveCount(0)
  const input = page.getByLabel('指标', { exact: true })
  await input.selectOption('jp.gdp.annualized')
  await input.selectOption('us.cpi.mom')
  await input.selectOption('us.cpi.yoy')
  await expect(page.locator('figcaption')).toContainText('同比')
  await page.waitForTimeout(800)
  await expect(page.locator('figcaption')).toContainText('同比')
  await page.route('**/assets/plot-*.js', (r) => r.abort())
  await page.goto(base + '/')
  await expect(page.locator('.chart table')).toBeVisible()
  await audit(page)
})

test('keep current version and switch atomically, flash becomes article at same URL', async ({ page, context }) => {
  const file = join(dir, 'changes.sqlite')
  execFileSync(process.execPath, [seed, file])
  const host = await serve(file)
  await ready(page, month, host)
  const progress = await context.newPage()
  await ready(progress, jobs, host)
  await expect(progress.locator('article')).toHaveCount(0)
  const original = await page.locator('h1').first().innerText()
  await expect(page.locator('#overview')).toContainText('加入日本增长初值')
  const issueReader = await screenReader(page)
  const eventReader = await screenReader(progress)
  execFileSync(process.execPath, [seed, file, 'update'])
  await page.getByRole('button', { name: '检查更新' }).click()
  const change = page.getByRole('link', { name: '切换至第 2 版' })
  await expect(change).toBeVisible()
  await expect.poll(issueReader.log).toContainEqual(expect.stringMatching(/polite: .*有更新.*第 2 版/))
  await issueReader.stop()
  await expect(page.locator('h1').first()).toHaveText(original)
  await page.getByRole('link', { name: '阅读全文' }).click()
  await expect(page.locator('#part-15 table')).toContainText('2.1%')
  await audit(page)
  await change.click()
  await expect(page.locator('h1').first()).toContainText('日本增长下修')
  await page.getByRole('link', { name: '阅读全文' }).click()
  await expect(page.locator('#part-15 table')).toContainText('1.8%')
  await page.getByText('版本记录', { exact: false }).first().click()
  await audit(page)
  await page.getByText('切换至首发版').click()
  await expect(page.locator('h1').first()).toHaveText(original)
  await progress.getByRole('button', { name: '检查进度' }).click()
  await expect(progress.locator('article')).toContainText('美国非农就业重回净增加')
  await expect.poll(eventReader.log).toContainEqual(expect.stringMatching(/polite: .*已定稿/))
  await eventReader.stop()
  await expect(progress).toHaveURL(host + jobs)
  await audit(progress)
  await progress.close()
})

test('dark appearance, 320px, landscape, keyboard-sized targets and dialog fallback', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'no-preference' })
  await page.setViewportSize({ width: 320, height: 680 })
  for (const route of ['/', '/reports', '/calendar', jobs, '/data', '/review', '/settings', month + '#part-1']) {
    await ready(page, route)
    if (route.includes('part-1')) await expect(page.locator('.chapter .plot svg').first()).toBeVisible()
    await audit(page)
    const tiny = await page.locator('main :is(a,button,select,input,summary):visible').evaluateAll((nodes) =>
      nodes
        .filter((e) => {
          const r = e.getBoundingClientRect()
          return r.width < 24 || r.height < 24
        })
        .map((e) => e.textContent?.slice(0, 25)),
    )
    expect(tiny).toEqual([])
  }
  await page.setViewportSize({ width: 850, height: 390 })
  await fit(page)
  await page
    .locator('#part-1 .evidence')
    .getByRole('button', { name: /来源与口径/ })
    .click()
  await audit(page)
  await page.keyboard.press('Escape')
  await page.addInitScript(() => {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: undefined })
    Object.defineProperty(AbortSignal, 'any', { configurable: true, value: undefined })
  })
  await ready(page, '/')
  const fallback = page.locator('.evidence details')
  await fallback.locator('summary').click()
  await expect(fallback.getByRole('link').first()).toHaveAttribute('href', /^https:/)
  await audit(page)
})

test('hold and resume checks, zero and missing observations, 20-row pagination', async ({ page }) => {
  let calls = 0
  await page.route('**/reader/updates/*', async (r) => {
    calls++
    await r.continue()
  })
  await ready(page, month)
  await expect.poll(() => calls).toBeGreaterThan(0)
  await page.getByText('暂停自动检查').click()
  const last = calls
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await page.waitForTimeout(100)
  expect(calls).toBe(last)
  await page.getByText('恢复自动检查').click()
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect.poll(() => calls).toBeGreaterThan(last)
  await page.route('**/reader/series/us.ust.10y', async (r) => {
    const res = await r.fetch()
    const body = await res.json()
    const row = body.result.points[0]
    body.result.points = Array.from({ length: 25 }, (_, i) => ({
      ...row,
      period: '2026-04-' + String(i + 1).padStart(2, '0'),
      value: i === 8 ? null : i - 12,
      reason: i === 8 ? '模拟缺值' : null,
    }))
    await r.fulfill({ json: body })
  })
  await ready(page, '/data?metric=us.ust.10y')
  await expect(page.locator('figcaption')).toContainText('部分报告期缺值')
  await page.getByRole('button', { name: /查看数据表/ }).click()
  await expect(page.locator('tbody tr')).toHaveCount(20)
  await expect(page.getByRole('cell', { name: '0%', exact: true })).toHaveCount(1)
  await expect(page.getByText('模拟缺值')).toBeVisible()
  await page.getByText('下一页').click()
  await expect(page.locator('tbody tr')).toHaveCount(5)
  await expect(page.getByRole('cell', { name: '-12%', exact: true })).toHaveCount(1)
  await audit(page)
  await page.getByText('上一页').click()
  await expect(page.locator('tbody tr')).toHaveCount(20)
})

test('phone-sized chapter table, dark mode focus and rapid navigation', async ({ page, isMobile }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' })
  await ready(page, month + '#part-11')
  const part = page.locator('#part-11')
  const button = part.getByRole('button', { name: /查看数据表/ })
  if (isMobile) await button.tap()
  else {
    await tabTo(page, button)
    await page.keyboard.press('Enter')
  }
  const table = part.locator('.sheet')
  await expect(table).toBeVisible()
  await fit(page)
  if (!isMobile) {
    await tabTo(page, table)
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => table.evaluate((e) => e.scrollLeft)).toBeGreaterThan(0)
    await page.keyboard.press('Tab')
    await expect(part.getByRole('link', { name: /Treasury/ }).first()).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(table).toBeFocused()
  }
  await audit(page)
  await part.getByRole('link', { name: '返回速览' }).click()
  await expect(page.locator('#overview')).toBeVisible()
  await page
    .getByRole('link', { name: /债券.*中性/ })
    .first()
    .click()
  await expect(part).toBeFocused()
  await page.goBack()
  await expect(page.locator('#overview')).toBeVisible()
  await page.goForward()
  await expect(part).toBeFocused()
  await page.reload()
  await expect(part.locator('.plot svg')).toBeVisible()
  await fit(page)
})

test('virtual reader reads report headers, cells, units and primary source', async ({ page }) => {
  await ready(page, month + '#part-1')
  await page
    .locator('#part-1')
    .getByRole('button', { name: /查看数据表/ })
    .click()
  const sheet = page.locator('#part-1 .sheet')
  await expect(sheet.getByRole('columnheader')).toHaveCount(5)
  if (await sheet.evaluate((el) => el.scrollWidth > el.clientWidth + 1)) {
    await expect(sheet).toHaveAccessibleDescription(/横向滚动/)
  }
  const reader = await screenReader(page, '#part-1 .sheet')
  const phrases = await reader.traverse()
  expect(phrases.filter((p) => p.startsWith('columnheader,'))).toEqual([
    'columnheader, 指标与口径',
    'columnheader, 报告期',
    'columnheader, 数值',
    'columnheader, 前值',
    'columnheader, 数据来源',
  ])
  for (const [date, n] of [
    ['2026-04-10', '3.81%'],
    ['2026-04-13', '3.78%'],
  ]) {
    const pos = phrases.indexOf('cell, ' + date)
    expect(pos).toBeGreaterThan(0)
    expect(phrases[pos + 1]).toBe('cell, ' + n)
    expect(phrases.slice(0, pos)).toContainEqual(
      expect.stringMatching(/^rowheader, 美国 2 年期美债 .*名义平价收益率/),
    )
    expect(phrases).toContainEqual(
      expect.stringMatching(new RegExp('^row, .*2 年期美债.*' + date + ' ' + n + '.*Treasury')),
    )
  }
  expect(phrases).toContainEqual(expect.stringMatching(/^link, .*Treasury.*新标签页/))
  await reader.stop()
})

test('virtual reader announces date validation, empty filters, network failure and recovery', async ({ page }) => {
  await ready(page, '/data')
  await expect(page.locator('figcaption')).toBeVisible()
  const dataReader = await screenReader(page)
  await page.getByLabel('历史截点（北京时间）').fill('2099-04-10T00:00')
  await page.getByText('按截点查看').click()
  await expect.poll(dataReader.log).toContainEqual(expect.stringMatching(/^assertive: .*有效北京时间/))
  await page.getByLabel('搜索指标或口径').fill('无匹配项')
  await expect.poll(dataReader.log).toContainEqual(expect.stringMatching(/^polite: .*没有符合条件的指标/))
  await dataReader.stop()
  await ready(page, '/settings')
  const taskReader = await screenReader(page)
  await page.route('**/api/reader/tasks', (r) => r.fulfill({ status: 500, json: { error: 'read_failed' } }), {
    times: 1,
  })
  await page.getByText('重新检查状态').click()
  await expect.poll(taskReader.log).toContainEqual(expect.stringMatching(/^assertive: .*读取失败/))
  await page.getByText('重新读取', { exact: true }).click()
  await expect.poll(taskReader.log).toContainEqual(expect.stringMatching(/^polite: .*只读服务已响应/))
  await taskReader.stop()
})

test('narrow navigation keeps the same reading order and active section across routes', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 })
  const header = page.getByRole('banner')
  const navigation = header.getByRole('navigation', { name: '主导航' })
  const sections = ['/', '/reports', '/calendar', '/data', '/review']
  const titles = new Set<string>()
  for (const route of [...sections, '/settings', month, jobs]) {
    await ready(page, route)
    await expect(page.getByRole('main')).toHaveCount(1)
    await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
    await expect(page.getByRole('contentinfo')).toHaveCount(1)
    const title = await page.title()
    expect(title).toBeTruthy()
    expect(titles.has(title), route).toBe(false)
    titles.add(title)
    const active = route === month ? '/reports' : route === jobs ? '/calendar' : route
    await expect(header.locator('[aria-current="page"]')).toHaveAttribute('href', active)
    const links = navigation.getByRole('link')
    expect(await links.evaluateAll((items) => items.map((a) => a.getAttribute('href')))).toEqual(sections)
    const inaccessible = await header.getByRole('link').evaluateAll((items) =>
      items
        .filter((el) => {
          const rect = el.getBoundingClientRect()
          const center = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
          return rect.width < 24 || rect.height < 24 || !el.contains(center)
        })
        .map((el) => el.getAttribute('href')),
    )
    expect(inaccessible, route).toEqual([])
    await fit(page)
  }
})

test('enlarged text and spacing preserve chart selection, source lookup and return', async ({
  page,
  isMobile,
}) => {
  await ready(page, month + '#part-1')
  const chapter = page.locator('#part-1')
  await expect(chapter.locator('.plot svg')).toBeVisible()
  const root = page.locator('html')
  const before = await root.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
  await page.addStyleTag({
    content: `
      html { font-size: 200% !important }
      body * { line-height: 1.5 !important; letter-spacing: .12em !important; word-spacing: .16em !important }
      p { margin-block-end: 2em !important }
    `,
  })
  await expect(root).toHaveCSS('font-size', before * 2 + 'px')
  const select = chapter.getByLabel('图表指标')
  const target = await select.locator('option').last().innerText()
  await expect(chapter.locator('figcaption')).not.toContainText(target)
  if (!isMobile) await tabTo(page, select)
  // Use Playwright's native-picker API here. The keyboard-only workflow above
  // switches series using the search field.
  await select.selectOption({ label: target })
  await expect(chapter.locator('figcaption')).toContainText(target)
  const activate = async (control: Locator) => {
    if (isMobile) return control.tap()
    await tabTo(page, control)
    await page.keyboard.press('Enter')
  }
  await activate(chapter.getByRole('button', { name: /查看数据表/ }))
  await expect(chapter.getByRole('table')).toBeVisible()
  await audit(page)
  const source = chapter.locator('.evidence').getByRole('button', { name: /来源与口径/ })
  if (!isMobile) {
    await tabTo(page, chapter.getByRole('region'))
    await page.keyboard.press('Tab')
    const first = chapter.getByRole('table').getByRole('link').first()
    await expect(first).toBeFocused()
    await expect(first).toBeInViewport({ ratio: 0.99 })
  }
  await activate(source)
  const dialog = page.getByRole('dialog', { name: '来源与口径' })
  await expect(dialog).toContainText(target)
  await expect(dialog.getByRole('link').first()).toHaveAccessibleName(/新标签页/)
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await audit(page)
  await page.keyboard.press('Escape')
  await expect(source).toBeFocused()
  await activate(chapter.getByRole('link', { name: '返回速览' }))
  await expect(page.locator('#overview')).toBeFocused()
  await fit(page)
})

test('failed date fallback announces the error and preserves the current series', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, 'Temporal', { configurable: true, value: undefined })
  })
  await page.route('**/assets/temporal-polyfill-*.js', (route) => route.abort())
  await ready(page, '/data?metric=jp.gdp.annualized')
  await expect(page.locator('figcaption')).toContainText('1.8%')
  const reader = await screenReader(page)
  const input = page.getByLabel('历史截点（北京时间）')
  await input.fill('2026-05-20T06:00')
  await page.getByRole('button', { name: '按截点查看' }).click()
  await expect(input).toBeFocused()
  await expect(input).toHaveAttribute('aria-invalid', 'true')
  await expect(input).toHaveAccessibleDescription(/日期组件读取失败/)
  await expect(input).toHaveValue(/^2026-05-20T06:00/)
  await expect.poll(reader.log).toContainEqual(expect.stringMatching(/^assertive: .*日期组件读取失败/))
  await reader.stop()
  await expect(page.locator('figcaption')).toContainText('1.8%')
  await audit(page)
  await page.getByRole('button', { name: '查看最新修订' }).click()
  await expect(input).toHaveValue('')
  await expect(input).toHaveAttribute('aria-invalid', 'false')
  await expect(page.locator('figcaption')).toContainText('1.8%')
})

test('cross-asset filters distinguish stale and restricted data and announce empty results', async ({
  page,
}) => {
  await ready(page, '/data?view=markets')
  const filters = page.getByRole('search', { name: '筛选跨资产指标' })
  const status = filters.getByLabel('数据状态')
  const search = filters.getByLabel('搜索指标或口径')
  const table = page.getByRole('table', { name: '跨资产观察' })
  const bond = page.locator('a[href="/data?metric=us.ust.10y"]')
  await expect(table).toBeVisible()
  const all = await table.getByRole('rowheader').count()
  await status.selectOption('missing')
  await expect(table).toContainText('暂无网页展示授权')
  // A derived metric may be both stale and missing one of its inputs.
  await expect(bond).toHaveCount(0)
  await filters.getByLabel('维度').selectOption('利率与信用')
  await status.selectOption('stale')
  await search.fill('us.ust.10y')
  const row = table.getByRole('row').filter({ has: bond })
  await expect(row).toContainText('4.3%')
  await expect(row).toContainText('数据已过期')
  await audit(page)
  const reader = await screenReader(page)
  await search.fill('无匹配项')
  await expect.poll(reader.log).toContainEqual(expect.stringMatching(/^polite: .*没有符合条件的指标/))
  await reader.stop()
  await expect(table).toHaveCount(0)
  await audit(page)
  await filters.getByRole('button', { name: '清除筛选' }).click()
  await expect(table.getByRole('rowheader')).toHaveCount(all)
  await expect(status).toHaveValue('')
  await expect(search).toHaveValue('')
  await bond.click()
  await expect(page.getByLabel('指标', { exact: true })).toHaveValue('us.ust.10y')
  await expect(page.locator('figcaption')).toContainText('4.3%')
})

test('chapter location follows in-page navigation with and without native scroll tracking', async ({
  page,
}) => {
  // A permanently visible directory can show the location on desktop and wide tablets.
  await page.setViewportSize({ width: 1180, height: 780 })
  const toc = page.getByRole('navigation', { name: '章节目录' })
  for (const fallback of [false, true]) {
    if (fallback) {
      // Changing just #full would keep the original document and skip the init script.
      await page.goto('about:blank')
      await page.addInitScript(() => {
        const supports = CSS.supports.bind(CSS)
        CSS.supports = (property: string, value?: string) =>
          !property.includes('scroll-target-group') &&
          (value === undefined ? supports(property) : supports(property, value))
      })
    }
    await ready(page, month + '#full')
    if (fallback) expect(await page.evaluate(() => CSS.supports('scroll-target-group: auto'))).toBe(false)
    for (const [name, id] of [
      ['日本', 'part-5'],
      ['全球主题与市场定价', 'part-1'],
    ]) {
      const link = toc.getByRole('link', { name })
      await link.click()
      await expect(page.locator('#' + id)).toBeFocused()
      await expect(link).toHaveAttribute('aria-current', 'location')
      await expect(toc.locator('a[aria-current="location"]:visible')).toHaveCount(1)
      await fit(page)
    }
  }
})

test('home yield comparison exposes the same two dates and three series in speech and the table', async ({
  page,
}) => {
  await ready(page, '/')
  const figure = page.getByRole('article').getByRole('figure')
  await expect(figure.locator('.plot svg')).toBeVisible()
  const labels = (await figure.locator('.plot svg text').allTextContents()).map((s) => s.replace(/%$/, ''))
  const reader = await screenReader(page, 'article figcaption')
  const speech = (await reader.traverse()).join(' ')
  await reader.stop()
  const toggle = figure.getByRole('button', { name: /查看数据表/ })
  await toggle.click()
  const table = figure.getByRole('table')
  await expect(table.getByRole('rowheader')).toHaveCount(6)
  for (const [name, before, after] of [
    ['2 年期美债', '3.81%', '3.78%'],
    ['10 年期美债', '4.31%', '4.3%'],
    ['10 年期 TIPS', '1.95%', '1.92%'],
  ]) {
    expect(speech).toContain(name)
    for (const [date, rate] of [
      ['2026-04-10', before],
      ['2026-04-13', after],
    ]) {
      expect(labels).toContain(rate.slice(0, -1))
      expect(speech).toContain(date)
      expect(speech).toContain(rate)
      const row = table.getByRole('row').filter({ hasText: name }).filter({ hasText: date })
      await expect(row.getByRole('cell', { name: rate, exact: true })).toBeVisible()
      await expect(row.getByRole('link')).toHaveAccessibleName(/Treasury.*新标签页/)
    }
  }
  await audit(page)
  await figure.getByRole('button', { name: /查看图表/ }).click()
  await expect(figure.locator('.plot svg')).toBeVisible()
  await expect(toggle).toBeVisible()
})

test('replay uses a text headline and enlarged charts scroll locally', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize({ width: 320, height: 720 })
  await ready(page, '/')
  await expect(page.getByRole('banner')).toContainText('回放样稿')
  await expect(page.locator('.cover img')).toHaveCount(0)
  await expect(page.locator('.cover h2')).toContainText('美债利率回落')
  await expect(page.locator('.ticker')).toContainText('数据已过期')
  await expect(page.locator('.plot svg')).toBeVisible()
  await page.addStyleTag({
    content:
      'html{font-size:200%} body *{line-height:1.5 !important;letter-spacing:.12em !important; word-spacing:.16em !important} p{margin-block-end:2em !important}',
  })
  const chart = page.getByRole('region', { name: '美国国债收益率对比' })
  await expect(chart).toHaveAccessibleDescription(/横向滚动/)
  if (!isMobile) {
    await chart.focus()
    await page.keyboard.press('ArrowRight')
    await expect.poll(() => chart.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0)
  }
  await audit(page)
  await page.getByRole('button', { name: /查看数据表/ }).click()
  await expect(page.getByRole('region', { name: /图表数据/ })).toHaveAccessibleDescription(/横向滚动/)
  await audit(page)
  await page.getByRole('link', { name: '阅读速览' }).click()
  await expect(page.locator('#overview')).toBeVisible()
  await audit(page)
})

test('event details distinguish a released flash from its scheduled date and identify gaps', async ({
  page,
}) => {
  await ready(page, jobs)
  await expect(page.locator('main')).not.toContainText('待公布')
  await expect(page.locator('main')).toContainText('劳动参与率')
  await expect(page.locator('main')).not.toContainText('us.participation')
  await expect(page.getByRole('status')).toContainText('已发快讯')
  await audit(page)
  await ready(page, '/calendar?view=upcoming')
  await expect(page.getByRole('heading', { name: '事实快讯' })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: '即将公布' })).toBeVisible()
  await expect(page.locator('.events a').first()).toContainText(/待公布|日期待定|时间待定/)
  await audit(page)
})

test('home expands all available observations and links to the selected series', async ({ page, isMobile }) => {
  const snapshot = page.waitForResponse((r) => r.url().endsWith('/reader/home'))
  await ready(page, '/')
  const data = await (await snapshot).json()
  const total = data.result.markets.filter((q: { value: number | null }) => q.value !== null).length
  const quotes = page.locator('.ticker li:visible')
  await expect(quotes).toHaveCount(isMobile ? 2 : 4)
  const expand = page.getByRole('button', { name: '展开全部行情' })
  await expand.click()
  await expect(quotes).toHaveCount(total)
  await expect(page.getByRole('button', { name: '收起行情' })).toHaveAttribute('aria-expanded', 'true')
  await audit(page)
  const first = quotes.first().getByRole('link')
  await first.click()
  await expect(page.getByLabel('指标', { exact: true })).toHaveValue('us.ust.10y')
  await expect(page.locator('.data-unit')).toContainText('数据已过期')
  await expect(page.locator('.data-unit a')).toHaveAttribute('href', /^https:\/\//)
  await audit(page)
})
