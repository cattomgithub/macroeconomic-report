import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AxeBuilder } from '@axe-core/playwright'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { buildApi } from '../server/api.ts'
import { ecbSample } from '../server/collection/ecb.ts'
import { makeRelease } from '../server/collection/nbsParse.ts'
import { recordRelease } from '../server/data/store.ts'
import { openWriter } from '../server/db.ts'

let dir: string, base: string, app: ReturnType<typeof buildApi>
test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'macro-briefs-'))
  const file = join(dir, 'sample.sqlite')
  execFileSync(process.execPath, ['scripts/phase-6/seed.ts', file])
  // Synthetic test series in the temporary replay only. Leave May missing,
  // and include a zero and a negative observation for the comparison view.
  const db = openWriter(file, 'replay')
  try {
    for (const [i, n] of [-1, 0, 1, 2, null, 3, 4, 5].entries()) {
      if (n === null) continue
      const period = '2026-0' + (i + 1)
      const at = period + '-28T00:00:00.000Z'
      recordRelease(
        db,
        makeRelease('CN-CPI', period, 'https://example.org/test/' + period, at, at, {
          'cn.cpi.yoy': n,
          'cn.core_cpi.yoy': n + 0.5,
        }),
      )
    }
    // Nine observations exercise the longer line chart instead of the
    // short-series bar chart. Retain the three original observations last.
    for (const [i, day] of ['03-30', '03-31', '04-01', '04-02', '04-07', '04-08'].entries()) {
      const period = '2026-' + day
      recordRelease(db, {
        ...ecbSample[0],
        period,
        url: 'https://example.org/test/' + period,
        locator: '测试序列',
        observations: [
          { indicatorId: 'fx.eurusd', period, value: 1.1 + i / 100, previous: null, before: null },
        ],
      })
    }
  } finally {
    db.close()
  }
  app = buildApi(file)
  base = await app.listen({ host: '127.0.0.1', port: 0 })
})
test.afterAll(async () => {
  await app?.close()
  if (dir) rmSync(dir, { recursive: true, force: true })
})

test.beforeEach(async ({ page }) => {
  // Reproduce a collector with observations but no reviewed publication.
  // All series, briefs and source attributes still use the real API.
  await page.route('**/api/reader/home', async (route) => {
    const response = await route.fetch()
    const data = await response.json()
    Object.assign(data.result, { latest: null, reports: [], edition: null, lastDaily: null })
    await route.fulfill({ response, json: data })
  })
  await page.route('**/api/reader/{reports,views}', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), result: [] } })
  })
})

async function audit(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(
    violations.map((v) => [v.id, v.nodes.map((n) => [n.target, n.failureSummary])]),
    page.url(),
  ).toEqual([])
}

// Verify actual tab order, focus indication and the center of the hit target.
async function reach(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (let i = 0; i < 40; i++) {
    if (await target.evaluate((el) => document.activeElement === el)) break
    await page.keyboard.press('Tab')
  }
  await expect(target).toBeFocused()
  await expect(target).toBeInViewport()
  expect(
    await target.evaluate((el) => {
      const { x, y, width, height } = el.getBoundingClientRect()
      const hit = document.elementFromPoint(x + width / 2, y + height / 2)
      return el.contains(hit) && getComputedStyle(el.closest('label') ?? el).outlineStyle !== 'none'
    }),
  ).toBe(true)
}

async function activate(target: Locator, mobile: boolean) {
  if (mobile) return target.tap()
  const page = target.page()
  await reach(page, target)
  await page.keyboard.press('Enter')
}

async function spokenTable(page: Page, region: Locator) {
  const path = fileURLToPath(import.meta.resolve('@guidepup/virtual-screen-reader/browser.js'))
  const url = '/__brief_reader__.js'
  await page.route('**' + url, (r) => r.fulfill({ path, contentType: 'text/javascript' }), { times: 1 })
  return region.evaluate(async (container, url) => {
    const { virtual } = (await import(url)) as typeof import('@guidepup/virtual-screen-reader')
    await virtual.start({ container: container as HTMLElement })
    try {
      const start = virtual.activeNode
      for (let i = 0; i < 200; i++) {
        await virtual.next()
        if (!virtual.activeNode || start === virtual.activeNode) return [...(await virtual.spokenPhraseLog())]
      }
      throw Error('Reader did not reach the end of the table')
    } finally {
      await virtual.stop()
    }
  }, url)
}

test('market history follows the selected quote at the same cutoff, including failure and retry', async ({
  page,
  isMobile,
}) => {
  const response = page.waitForResponse('**/api/reader/home')
  await page.goto(base + '/')
  const { asOf } = await (await response).json()
  const market = page.getByRole('region', { name: '市场概览' })
  const usd = market.getByRole('button', { name: /查看.*10 年期美债.*走势/ })
  const fx = market.getByRole('button', { name: /查看.*EUR\/USD.*走势/ })
  await expect(usd).toHaveAttribute('aria-pressed', 'true')
  const chart = market.getByRole('figure')
  await expect(chart.locator('svg text').first()).toBeVisible()
  await page.route('**/api/reader/series/fx.eurusd*', (r) => r.fulfill({ status: 500 }), { times: 1 })
  await activate(fx, isMobile)
  await expect(fx).toHaveAttribute('aria-pressed', 'true')
  await expect(usd).toHaveAttribute('aria-pressed', 'false')
  await expect(market.getByRole('alert')).toContainText('读取失败')
  await audit(page)
  const retried = page.waitForResponse('**/api/reader/series/fx.eurusd*')
  await activate(market.getByRole('button', { name: '重新读取' }), isMobile)
  expect(new URL((await retried).url()).searchParams.get('asOf')).toBe(asOf)
  await expect(chart.locator('svg text').first()).toBeVisible()
  const cursor = chart.getByRole('slider', { name: /EUR\/USD/ })
  await expect(cursor).toHaveAttribute('aria-valuetext', /2026-04-13.*1.1684/)
  if (isMobile) {
    const rect = await cursor.boundingBox()
    await page.touchscreen.tap(rect!.x + rect!.width / 2, rect!.y + rect!.height / 2)
  } else {
    await page.keyboard.press('Tab')
    for (let i = 0; i < 24 && !(await cursor.evaluate((el) => document.activeElement === el)); i++)
      await page.keyboard.press('Tab')
    await expect(cursor).toBeFocused()
    await expect(cursor.locator('..')).toHaveCSS('outline-style', 'solid')
    await page.keyboard.press('ArrowLeft')
  }
  await expect(cursor).not.toHaveAttribute('aria-valuetext', /2026-04-13/)
  await audit(page)
  await cursor.press('End')
  await expect(cursor).toHaveAttribute('aria-valuetext', /2026-04-13.*1.1684/)
  await activate(chart.getByRole('button', { name: /查看数据表.*EUR\/USD/ }), isMobile)
  const table = chart.getByRole('table')
  await expect(table.getByRole('row', { name: /2026-04-13/ })).toContainText('1.1684')
  await expect(table.getByRole('rowheader')).toHaveCount(9)
  await audit(page)
})

test('no published edition: change market, topic and time range, read both series and open the brief', async ({
  page,
  isMobile,
}) => {
  const choose = (target: Locator) => activate(target, isMobile)
  await page.goto(base + '/')
  const market = page.getByRole('region', { name: '市场概览' })
  const fx = market.getByRole('button', { name: '外汇' })
  await choose(fx)
  await expect(fx).toHaveAttribute('aria-pressed', 'true')
  await expect(market.getByRole('link', { name: /EUR\/USD/ })).toBeVisible()
  await expect(market.getByRole('link', { name: /美债/ })).toHaveCount(0)
  const article = page.getByRole('article').filter({ has: page.getByRole('group', { name: '切换简报' }) })
  await expect(article.getByRole('heading', { name: /美债/ })).toBeVisible()
  const cpi = article.getByRole('group', { name: '切换简报' }).getByRole('button', { name: '中国 CPI' })
  await choose(cpi)
  await expect(cpi).toHaveAttribute('aria-pressed', 'true')
  const figure = article.getByRole('figure')
  await expect(figure.locator('svg text').first()).toBeVisible()
  await expect(figure.getByRole('status')).toContainText('部分报告期缺值')
  const six = figure.getByRole('radio', { name: '6个月' })
  if (isMobile) await six.tap()
  else {
    await reach(page, figure.getByRole('radio', { name: '全部' }))
    await page.keyboard.press('ArrowLeft')
  }
  await expect(six).toBeChecked()
  await expect(figure.getByRole('status')).toContainText('2026-03 至 2026-08')
  await audit(page)
  await choose(figure.getByRole('button', { name: /查看数据表/ }))
  const table = figure.getByRole('table', { name: /中国居民消费价格/ })
  await expect(table.getByRole('rowheader')).toHaveCount(6)
  await expect(table.getByRole('row', { name: /2026-05/ }).getByRole('cell')).toHaveText(['暂无', '暂无'])
  const phrases = await spokenTable(page, figure.getByRole('region', { name: /中国居民消费价格/ }))
  expect(
    phrases.filter((p) => p.startsWith('columnheader,')),
    phrases.join(' | '),
  ).toEqual(['columnheader, 报告期', 'columnheader, CPI', 'columnheader, 核心 CPI'])
  const i = phrases.indexOf('rowheader, 2026-08')
  expect(i).toBeGreaterThan(0)
  expect(phrases.slice(i + 1, i + 3)).toEqual(['cell, 5%', 'cell, 5.5%'])
  await audit(page)
  await choose(article.getByRole('link', { name: '查看简报' }))
  await expect(page).toHaveURL(/\/read\?brief=prices$/)
  await expect(page.getByRole('heading', { level: 1 })).toContainText(/CPI.*5%/)
  const changes = page.getByRole('table', { name: /中国居民消费价格变动/ })
  await expect(changes.getByRole('link', { name: '核心 CPI' })).toHaveAttribute(
    'href',
    '/data?metric=cn.core_cpi.yoy',
  )
  await expect(changes.getByRole('row').nth(1)).toContainText('+1 个百分点')
  await expect(page.getByRole('link', { name: /国家统计局/ })).toHaveAttribute(
    'href',
    'https://example.org/test/2026-08',
  )
  await audit(page)
})

test('filter briefs, switch between reports and briefs, compare 1, 3 and 6 prior periods', async ({
  page,
  isMobile,
}) => {
  await page.goto(base + '/reports')
  const directory = page.getByRole('navigation', { name: '报告目录' })
  await expect(directory.getByRole('link', { name: '数据简报' })).toHaveAttribute('aria-current', 'page')
  await page.getByRole('combobox', { name: '经济体' }).selectOption('日本')
  const search = page.getByRole('searchbox', { name: /搜索标题/ })
  await search.fill('财务省')
  await expect(page.getByRole('status')).toContainText('共 1 份')
  await expect(page.getByRole('link', { name: /日债/ })).toHaveAttribute('href', '/read?brief=japan')
  await audit(page)
  await search.fill('中国')
  await expect(page.getByRole('status')).toContainText('没有符合')
  await page.getByRole('button', { name: '清除筛选' }).click()
  await expect(page.getByRole('status')).toContainText('共 3 份')
  await directory.getByRole('link', { name: '研究报告' }).click()
  await expect(page.getByRole('link', { name: '浏览数据简报' })).toBeVisible()
  await page.goto(base + '/review')
  const row = page.getByRole('listitem').filter({ has: page.getByRole('link', { name: '中国居民消费价格' }) })
  await expect(row).toContainText('2026-07 至 2026-08')
  const spans = page.getByRole('group', { name: '比较期数' })
  for (const n of [3, 6]) {
    const button = spans.getByRole('button', { name: n + ' 期前' })
    if (isMobile) await button.tap()
    else {
      await reach(page, button)
      await page.keyboard.press('Space')
    }
    await expect(button).toHaveAttribute('aria-pressed', 'true')
    await expect(row).toContainText(n === 3 ? '缺少前值' : '+5 个百分点')
    await expect(row).toContainText(n === 3 ? '2026-05 至 2026-08' : '2026-02 至 2026-08')
  }
  await audit(page)
  await page.setViewportSize({ width: 320, height: 720 })
  await page.addStyleTag({ content: 'html{font-size:200%}' })
  await audit(page)
})

test('failed, retried and missing briefs, with a table fallback for chart loading errors', async ({
  page,
}) => {
  const path = '**/api/reader/briefs'
  await page.route(path, (r) => r.fulfill({ status: 500, json: { error: 'private-message' } }), { times: 1 })
  await page.goto(base + '/read?brief=treasury')
  await expect(page.getByRole('alert')).toContainText('读取失败')
  await expect(page.getByRole('main')).not.toContainText('private-message')
  await audit(page)
  await page.route('**/assets/plot-*.js', (r) => r.abort())
  await page.getByRole('button', { name: '重新读取' }).click()
  await expect(page.getByRole('main')).toBeFocused()
  await expect(page.getByRole('figure').getByRole('table')).toBeVisible()
  await expect(page.getByText(/无法载入图表/)).toBeVisible()
  await audit(page)
  await page.route(path, (r) =>
    r.fulfill({ json: { dataset: 'replay', asOf: new Date().toISOString(), result: [] } }),
  )
  await page.reload()
  await expect(page.getByText(/暂无可比记录/)).toBeVisible()
  await expect(page.getByRole('table')).toHaveCount(0)
  await audit(page)
})
