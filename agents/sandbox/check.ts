import { extname, posix } from 'node:path'
import type { Browser, Page } from 'playwright-core'
import type { Check, CheckRequest, CheckResult } from './protocol.js'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.woff2': 'font/woff2',
}
const SITE = 'http://site.test/'
const FONTS = ['fonts.googleapis.com', 'fonts.gstatic.com']

/** Opens the page in a real browser. The page gets only its own files, and nothing it asks for elsewhere is answered. */
export async function checkSite(browser: Browser, request: CheckRequest): Promise<CheckResult> {
  const context = await browser.newContext({ serviceWorkers: 'block', reducedMotion: 'reduce', acceptDownloads: false })
  const errors: string[] = []
  const missing = new Set<string>()
  const outside = new Set<string>()
  const checks: Check[] = []
  const add = (name: string, problems: string[]): void => { checks.push({ name, ok: !problems.length, ...(problems.length && { detail: problems.slice(0, 5).join('; ').slice(0, 500) }) }) }
  try {
    // tsx wraps functions in a helper called __name, which does not exist in the page that they are sent to.
    await context.addInitScript({ content: 'globalThis.__name = (f) => f' })
    await context.routeWebSocket('**/*', (ws) => ws.close())
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (FONTS.includes(url.host)) return route.continue().catch(() => undefined)
      if (`${url.origin}/` !== SITE) {
        outside.add(url.href.slice(0, 100))
        return route.abort()
      }
      let path = posix.normalize(decodeURIComponent(url.pathname)).replace(/^\/+/, '')
      if (path === '' || path === '.' || path.endsWith('/')) path = posix.join(path, 'index.html')
      const content = Object.hasOwn(request.files, path) ? request.files[path] : undefined
      if (content === undefined) {
        if (path !== 'favicon.ico') missing.add(path)
        return route.fulfill({ status: 404, body: 'Not found' })
      }
      return route.fulfill({ body: Buffer.from(content, 'base64'), contentType: TYPES[extname(path).toLowerCase()] ?? 'text/plain' })
    })
    const page = await context.newPage()
    page.setDefaultTimeout(10_000)
    page.on('dialog', (d) => { void d.dismiss() })
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()) })

    await page.setViewportSize({ width: 1280, height: 800 })
    const opened = await page.goto(SITE, { waitUntil: 'load', timeout: 15_000 }).then((r) => r?.ok() ? [] : ['index.html is missing'], (e: Error) => [e.message.split('\n')[0]!])
    add('The page opens', opened)
    if (opened.length) return { checks, screenshots: {} }
    await page.waitForTimeout(500)

    const desktopWide = await overflow(page)
    const basics = await page.evaluate(() => {
      const name = (el: Element): string => el.outerHTML.slice(0, 80)
      const problems: string[] = []
      if (!document.title.trim()) problems.push('no title')
      if (!document.documentElement.lang) problems.push('no page language')
      if (!document.querySelector('meta[name=viewport]')) problems.push('no viewport setting')
      if (document.querySelectorAll('h1').length !== 1) problems.push(`${document.querySelectorAll('h1').length} main headings instead of 1`)
      for (const img of document.querySelectorAll('img:not([alt])')) problems.push(`no alt text: ${name(img)}`)
      for (const el of document.querySelectorAll<HTMLInputElement>('input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea')) {
        if (!el.labels?.length && !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby')) problems.push(`no label: ${name(el)}`)
      }
      for (const el of document.querySelectorAll('button, a[href]')) {
        if (!el.textContent?.trim() && !el.getAttribute('aria-label') && !el.querySelector('img[alt]:not([alt=""]), svg[aria-label], svg title')) problems.push(`no name: ${name(el)}`)
      }
      for (const a of document.querySelectorAll('a[href^="#"]')) {
        const id = a.getAttribute('href')!.slice(1)
        if (id && !document.getElementById(id)) problems.push(`link goes nowhere: #${id}`)
      }
      return problems
    })
    const desktop = (await page.screenshot({ fullPage: true, clip: { x: 0, y: 0, width: 1280, height: Math.min(4000, await height(page)) } })).toString('base64')

    // Runs before the phone view, so a check that clicks something sees the page as a visitor does.
    const own: Check[] = []
    for (const a of (request.assertions ?? []).slice(0, 12)) {
      const result = await page.evaluate(`Promise.race([Promise.resolve((${a.js})).then(Boolean), new Promise((r) => setTimeout(() => r(false), 5000))])`)
        .then((ok) => ({ ok: ok === true }), (e: Error) => ({ ok: false, detail: e.message.split('\n')[0]!.slice(0, 300) }))
      own.push({ name: a.name.slice(0, 200), ...result })
    }

    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload({ waitUntil: 'load', timeout: 15_000 })
    await page.waitForTimeout(300)
    const mobileWide = await overflow(page)
    const mobile = (await page.screenshot({ fullPage: true, clip: { x: 0, y: 0, width: 390, height: Math.min(4000, await height(page)) } })).toString('base64')

    add('No errors in the browser console', errors)
    add('Every file the page uses is there', [...missing])
    add('Nothing is loaded from other websites, apart from Google Fonts', [...outside])
    add('Nothing is cut off sideways at 1280 pixels wide', desktopWide)
    add('Nothing is cut off sideways at 390 pixels wide', mobileWide)
    add('Titles, labels, alt text and links are in place', basics)
    return { checks: [...checks, ...own], screenshots: { desktop, mobile } }
  } finally {
    await context.close()
  }
}

const height = (page: Page): Promise<number> => page.evaluate(() => Math.max(1, document.documentElement.scrollHeight))
const overflow = (page: Page): Promise<string[]> => page.evaluate(() => {
  const extra = document.documentElement.scrollWidth - document.documentElement.clientWidth
  return extra > 1 ? [`the page is ${extra} pixels too wide`] : []
})
