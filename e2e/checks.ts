import { fileURLToPath } from 'node:url'
import { expect, type Page, type Locator } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'

// The simulator lives only in the isolated browser context. No test module
// or script endpoint is registered on the reader server.
export async function screenReader(page: Page, selector = 'main') {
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

export async function fit(page: Page) {
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    page.url(),
  ).toBeLessThanOrEqual(1)
}
export async function audit(page: Page) {
  await fit(page)
  const report = await new AxeBuilder({ page }).analyze()
  expect(
    report.violations.map((v) => [v.id, v.nodes.map((n) => [n.target, n.failureSummary])]),
    page.url(),
  ).toEqual([])
}

export async function tabTo(page: Page, target: Locator, count = 60) {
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
