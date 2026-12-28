import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { buildApi } from '../server/api.ts'
import { audit, fit, screenReader, tabTo } from './checks.ts'

let dir: string, base: string, updates: string
const servers: ReturnType<typeof buildApi>[] = []
const monthly = '/read?id=monthly-2026-04&version=2'
const quarterly = '/read?id=quarterly-2026-Q1'

async function serve(file: string) {
  const app = buildApi(file)
  servers.push(app)
  return app.listen({ port: 0, host: '127.0.0.1' })
}
test.beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'reader-revisions-'))
  const file = join(dir, 'monthly.sqlite')
  const seed = 'scripts/phase-6/seed.ts'
  execFileSync(process.execPath, [seed, file])
  execFileSync(process.execPath, [seed, file, 'update'])
  base = await serve(file)
  const quarter = join(dir, 'quarterly.sqlite')
  execFileSync(process.execPath, ['scripts/phase-7/seed.ts', quarter])
  updates = await serve(quarter)
})
test.afterAll(async () => {
  await Promise.all(servers.map((s) => s.close()))
  if (dir) rmSync(dir, { recursive: true, force: true })
})
const errors = new WeakMap<Page, string[]>()
test.beforeEach(({ page }) => {
  errors.set(page, [])
  page.on('pageerror', (e) => errors.get(page)!.push(e.message))
})
test.afterEach(({ page }) => expect(errors.get(page)).toEqual([]))

async function activate(target: Locator, touch: boolean) {
  await expect(target).toBeVisible()
  if (touch) return target.tap()
  await tabTo(target.page(), target)
  await target.page().keyboard.press('Enter')
}

async function enlarged(page: Page) {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 320, height: 740 })
  await audit(page)
  await page.addStyleTag({
    content:
      'html{font-size:200%} body *{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important} p{margin-block-end:2em!important}',
  })
  await audit(page)
  const tiny = await page.locator('main :is(a, button, summary, select):visible').evaluateAll((elements) =>
    elements
      .filter((e) => {
        const rect = e.getBoundingClientRect()
        return rect.width < 24 || rect.height < 24
      })
      .map((e) => e.textContent),
  )
  expect(tiny).toEqual([])
}

test('compare published citations with keyboard and touch, recover in place and restore the original section', async ({
  page,
  isMobile,
}) => {
  await page.goto(base + monthly)
  const comparison = page.locator('.revision')
  await expect(comparison).toContainText('日本实际增长折年率下修')
  const request = '**/reader/reports/monthly-2026-04?version=1&asOf=*'
  await page.route(request, (r) => r.fulfill({ status: 500, json: { error: 'private message' } }), {
    times: 1,
  })
  await activate(comparison.locator('summary').first(), isMobile)
  await expect(comparison.getByRole('alert')).toContainText('读取失败')
  await expect(page.locator('body')).not.toContainText('private message')
  await expect(page.locator('#overview')).toContainText('日本增长折年率下修')
  await audit(page)
  await activate(comparison.getByRole('button', { name: '重新读取' }), isMobile)
  await expect(comparison.locator('.version-result')).toBeFocused()
  const table = comparison.getByRole('table', { name: '引用数据变化' })
  const row = table.getByRole('row').filter({ hasText: '2.1%' })
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('2026-Q1')
  await expect(row).toContainText('1.8%')
  await expect(row.getByRole('link').first()).toHaveAttribute('href', /^https:\/\//)
  const speech = []
  for (const name of ['配置倾向对照', '引用数据变化']) {
    const reader = await screenReader(page, '.version-result .sheet[aria-label="' + name + '"]')
    speech.push(...(await reader.traverse()))
    await reader.stop()
  }
  const log = speech.join(' ')
  for (const text of ['配置倾向对照', '首发版', '第 2 版', '报告期', '2.1%', '1.8%', '新标签页'])
    expect(log).toContain(text)
  const chapter = comparison
    .locator('.version-section')
    .filter({ has: page.locator('summary', { hasText: /^日本/ }) })
  await activate(chapter.locator('summary'), isMobile)
  await expect(chapter.locator('.version-passages')).toContainText('增长折年率下修')
  await audit(page)
  await enlarged(page)
  const original = chapter.getByRole('link', { name: /查看首发版原文/ })
  await activate(original, isMobile)
  await expect(page).toHaveURL(/monthly-2026-04&version=1#part-5/)
  await expect(page.locator('#part-5')).toBeFocused()
  await expect(page.locator('#part-5')).toContainText('日本实际产出环比增加')
  await expect(page.locator('.revision')).toHaveCount(0)
  await fit(page)
})

test('a failed revision names affected sections and keeps all approved material intact', async ({ page }) => {
  await page.route('**/reader/updates/monthly-2026-04', async (r) => {
    const res = await r.fetch()
    const data = await res.json()
    data.result.progress = { state: 'failed', overdue: true, headings: ['日本', '跨资产验证'] }
    await r.fulfill({ response: res, json: data })
  })
  await page.goto(base + monthly)
  await expect(page.locator('#updates')).toContainText('新版失败')
  await expect(page.locator('#updates')).toContainText('日本、跨资产验证待复核')
  await expect(page.locator('#overview')).toContainText('日本增长折年率下修')
  await page.getByRole('link', { name: '阅读全文' }).click()
  await expect(page.locator('#part-15 table')).toContainText('1.8%')
  await audit(page)
  await page.route('**/reader/reports/monthly-2026-04?version=1&asOf=*', async (r) => {
    const res = await r.fetch()
    const data = await res.json()
    data.result.version = 2
    await r.fulfill({ response: res, json: data })
  })
  await page.locator('.revision summary').first().click()
  await expect(page.getByRole('alert')).toContainText('版本不符')
  await expect(page.locator('.version-result table')).toHaveCount(0)
  await audit(page)
})

test('archive separates contemporaneous evidence from unverified outcomes and links to the selected edition', async ({
  page,
  isMobile,
}) => {
  await page.goto(base + '/review')
  const asset = page.getByLabel('资产类别')
  await expect(asset).toBeVisible()
  if (!isMobile) await tabTo(page, asset)
  // Headless macOS does not expose the native picker to the page's key events.
  await asset.selectOption('债券')
  await page.getByLabel('报告类型').selectOption('monthly')
  const versions = page.getByLabel('版本范围')
  const reader = await screenReader(page)
  await versions.selectOption('all')
  await expect(page.locator('.review-edition')).toHaveCount(3)
  await expect.poll(reader.log).toContainEqual(expect.stringMatching(/polite: .*2 期，3 份记录/))
  await reader.stop()
  const item = page.locator('.review-edition').first()
  await expect(item).toContainText('第 2 版')
  for (const text of [
    '支持证据',
    '反方证据',
    '失效条件',
    '后续宏观验证',
    '资产实际表现',
    '尚无验证记录',
    '暂无可核验数据',
  ]) {
    await expect(item.getByText(text, { exact: true })).toBeVisible()
  }
  await expect(item.getByRole('link', { name: /查看债券本期证据/ })).toHaveAttribute(
    'href',
    /version=2#part-11/,
  )
  await expect(page.locator('.review-edition').last()).toContainText('暂不判断')
  await audit(page)
  await versions.selectOption('first')
  await expect(page.locator('.review-edition')).toHaveCount(2)
  await enlarged(page)
  const link = item.getByRole('link', { name: /查看债券原文与引用/ })
  if (isMobile) await link.tap()
  else await link.click()
  await expect(page).toHaveURL(/monthly-2026-04&version=1#part-11/)
  await expect(page.locator('#part-11')).toBeFocused()
})

test('quarterly GDP supplement, full revision and original comparison use three independent editions', async ({
  page,
  isMobile,
}) => {
  await page.goto(updates + quarterly)
  const summary = page.locator('.revision > details > summary')
  await expect(page.locator('.revision > p')).toHaveText(/^核心判断改变。增长下修/)
  await activate(summary, isMobile)
  const result = page.locator('.version-result')
  const note = result.getByRole('status').filter({ hasText: '对照' })
  await expect(note).toContainText('第 2 版与第 3 版对照')
  await expect(page.locator('.revision')).toContainText('全文重新研究')
  const facts = result.getByRole('table', { name: '引用数据变化' })
  await expect(facts.getByRole('rowheader')).toHaveCount(2)
  await expect(facts).toContainText('2.1%')
  await expect(facts).toContainText('1.8%')
  await expect(facts.getByRole('link').last()).toHaveAttribute('href', /^https:\/\/www.esri.cao.go.jp\//)
  const previous = page.getByRole('button', { name: '与上一版对照' })
  const first = page.getByRole('button', { name: '与首发版对照' })
  await activate(first, isMobile)
  await expect(first).toHaveAttribute('aria-pressed', 'true')
  await expect(note).toContainText('首发版与第 3 版对照')
  await expect(facts).toContainText('新增引用')
  await expect(facts).toContainText('未引用')
  await expect(facts).not.toContainText('2.1%')
  await expect(facts).toContainText('1.8%')
  await audit(page)

  // Overlapping requests must not overwrite a later choice of baseline.
  await page.route(
    '**/reader/reports/quarterly-2026-Q1?version=2&asOf=*',
    async (r) => {
      await new Promise((resolve) => setTimeout(resolve, 450))
      await r.fulfill({ status: 500 }).catch(() => {})
    },
    { times: 1 },
  )
  const delayed = page.waitForRequest('**/reader/reports/quarterly-2026-Q1?version=2&asOf=*')
  if (!isMobile) await page.keyboard.press('Shift+Tab')
  await activate(previous, isMobile)
  await delayed
  await activate(first, isMobile)
  await expect(note).toContainText('首发版与第 3 版对照')
  await page.waitForTimeout(500)
  await expect(result.getByRole('alert')).toHaveCount(0)
  await expect(facts).not.toContainText('2.1%')
  await expect(page).toHaveURL(/version=3$/)
  await page.locator('.versions > summary').click()
  await expect(page.locator('.versions li')).toHaveCount(3)
  await expect(page.locator('.versions li').first()).toContainText('2026-04-30 09:00')
  await expect(page.locator('.versions li').last()).toContainText('2026-06-08 07:54')
  await enlarged(page)
  await page.locator('.versions').getByRole('link', { name: '切换至第 2 版' }).click()
  await expect(page.locator('.revision > p')).toHaveText(/^核心判断不变。补入日本/)
  await summary.click()
  await expect(page.locator('.revision')).toContainText('局部修订')
  await expect(page.locator('.revision')).toContainText('核心速览、日本、跨资产验证')
  await expect(facts).toContainText('2.1%')
  await expect(facts).not.toContainText('1.8%')
  await expect(page.locator('.version-section summary').filter({ hasText: '美国' })).toHaveCount(0)
  await audit(page)
})

test('archive dates the later macro check, excludes future evidence at the earlier cutoff and shows pending work', async ({
  page,
  browserName,
}) => {
  await page.goto(updates + '/review')
  if (browserName === 'chromium') {
    // Exercise the browser's native type-ahead. Playwright keyboard.type
    // inserts non-US characters as text, bypassing a select's key events.
    const session = await page.context().newCDPSession(page)
    const pick = async (label: string, key: string, expected: string) => {
      const field = page.getByLabel(label, { exact: true })
      await expect(field).toBeVisible()
      await tabTo(page, field)
      await session.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key })
      await session.send('Input.dispatchKeyEvent', { type: 'char', key, text: key, unmodifiedText: key })
      await session.send('Input.dispatchKeyEvent', { type: 'keyUp', key })
      await expect(field).toHaveValue(expected)
      await expect(field).toBeFocused()
    }
    await pick('资产类别', '债', '债券')
    await pick('报告类型', '季', 'quarterly')
    await pick('版本范围', '全', 'all')
    await session.detach()
  } else {
    await page.getByLabel('资产类别').selectOption('债券')
    await page.getByLabel('版本范围').selectOption('all')
  }
  const rows = page.locator('.review-edition')
  await expect(rows).toHaveCount(3)
  const second = rows.nth(1)
  await expect(second.locator('.outcomes')).toContainText('下修令持续扩张的解释减弱')
  await expect(second.locator('.outcomes')).toContainText('暂无可核验数据')
  await expect(second.locator('.assessment')).toContainText('2026-06-08 07:54')
  await expect(second.getByRole('link', { name: /债券验证依据/ })).toHaveAttribute(
    'href',
    /^https:\/\/www.esri.cao.go.jp\//,
  )
  await expect(rows.last().locator('.outcomes')).not.toContainText('下修')
  await audit(page)
  // Run the server's real cutoff reader against the replay, including the
  // period after the new observation was detected but before approval.
  await page.route('**/api/reader/**', async (r) => {
    const url = new URL(r.request().url())
    url.searchParams.set('asOf', '2026-05-18T23:52:00.000Z')
    const response = await r.fetch({ url: url.href })
    await r.fulfill({ response })
  })
  await page.reload()
  await page.getByLabel('资产类别').selectOption('债券')
  await page.getByLabel('版本范围').selectOption('all')
  await expect(rows).toHaveCount(1)
  await expect(rows).not.toContainText('下修')
  await rows.getByRole('link', { name: /查看债券原文与引用/ }).click()
  await expect(page.locator('#updates')).toContainText('核心速览、日本、跨资产验证待复核')
  await expect(page.locator('#part-5')).toContainText('尚待公布')
  await expect(page.locator('#part-15 table')).not.toContainText('日本实际 GDP')
  await expect(page.locator('.versions li')).toHaveCount(1)
  await audit(page)
})
