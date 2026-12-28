// Run from the authorized reading Mac. Fresh browser profiles, same-origin
// reads only, no login handling, report text, account names or screenshots.
import assert from 'node:assert/strict'
import { chromium, webkit, type APIResponse } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'

const [url, ...extra] = process.argv.slice(2)
const origin = URL.parse(url ?? '')
if (
  !origin ||
  extra.length ||
  origin.protocol !== 'https:' ||
  origin.username ||
  origin.password ||
  origin.pathname !== '/' ||
  origin.search ||
  origin.hash ||
  !/^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/.test(origin.hostname)
)
  throw Error('expected_private_serve_origin')

for (const [engine, width, height] of [
  [chromium, 1366, 900],
  [webkit, 390, 844],
  [webkit, 820, 1180],
] as const) {
  const browser = await engine.launch()
  try {
    const context = await browser.newContext({
      locale: 'zh-CN',
      timezoneId: 'Asia/Shanghai',
      viewport: { width, height },
      isMobile: engine === webkit,
      hasTouch: engine === webkit,
      reducedMotion: 'reduce',
    })
    await context.route('**/*', (route) =>
      new URL(route.request().url()).origin === origin.origin && route.request().method() === 'GET'
        ? route.continue()
        : route.abort(),
    )
    const page = await context.newPage()
    const failed = new Set<number>()
    const violations: { page: string; rules: string[] }[] = []
    let errors = 0
    page.on('pageerror', () => {
      errors++
    })
    page.on('response', (r) => {
      if (r.status() >= 400) failed.add(r.status())
    })
    const list: APIResponse = await context.request.get(origin.origin + '/api/reader/reports', { maxRedirects: 0 })
    assert.equal(list.status(), 200)
    assert.equal(list.headers()['cache-control'], 'no-store')
    const { dataset, result } = await list.json()
    assert.equal(dataset, 'live')
    const report = result[0]
    const pages = ['/', '/reports', '/calendar', '/data', '/review', '/settings']
    if (report) pages.splice(2, 0, '/read?id=' + encodeURIComponent(report.id))
    for (const path of pages) {
      const res = await page.goto(origin.origin + path, { waitUntil: 'networkidle', timeout: 45_000 })
      assert.equal(res?.status(), 200)
      assert.equal(res.headers()['x-report-dataset'], 'live')
      await page.locator('main h1').first().waitFor({ state: 'attached' })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'page_overflow')
      // The data form keeps an empty live region mounted for validation.
      const alerts = await page.getByRole('alert').allTextContents()
      assert.ok(alerts.every((s) => !s.trim()), 'unexpected_alert ' + path.split('?')[0])
      if (path.startsWith('/read?') && !report.version)
        assert.ok((await page.locator('main').innerText()).includes('保留意见'), 'missing_review_warning')
      const scan = await new AxeBuilder({ page }).analyze()
      if (scan.violations.length)
        violations.push({ page: path.split('?')[0], rules: scan.violations.map((r) => r.id) })
    }
    console.log(
      JSON.stringify({
        engine: engine.name(),
        version: browser.version(),
        width,
        pages: pages.length,
        errors,
        failed: [...failed],
        violations,
      }),
    )
    if (failed.size || errors || violations.length) process.exitCode = 1
    await context.close()
  } finally {
    await browser.close()
  }
}
