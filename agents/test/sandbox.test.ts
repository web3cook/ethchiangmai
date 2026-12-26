import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chromium, type Browser } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { checkSite } from '../sandbox/check.js'
import { sandbox } from '../src/setup.js'

// Needs a real Chromium: set CHROMIUM_PATH, or run "npx playwright-core install chromium-headless-shell" first.
const path = process.env['CHROMIUM_PATH'] || chromium.executablePath()

describe.skipIf(!existsSync(path))('the sandbox, in a real browser', () => {
  let browser: Browser
  beforeAll(async () => { browser = await chromium.launch({ executablePath: path, args: ['--no-sandbox'] }) }, 30_000)
  afterAll(() => browser.close())

  const site = (body: string, more: Record<string, string> = {}): Record<string, string> => Object.fromEntries(Object.entries({
    'index.html': `<!doctype html><html lang="en"><head><title>Tea</title><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="css/site.css"></head><body>${body}</body></html>`,
    'css/site.css': 'body { margin: 0 }', ...more,
  }).map(([k, v]) => [k, Buffer.from(v).toString('base64')]))
  const failed = (checks: { name: string; ok: boolean; detail?: string }[]): string[] => checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail ?? ''}`)

  test('a good page passes, and its own checks run', async () => {
    const r = await checkSite(browser, {
      files: site('<h1>Tea</h1><button id="b">Show</button><p id="p" hidden>Hi</p><script src="js/a.js"></script>', { 'js/a.js': 'b.onclick = () => { p.hidden = false }' }),
      assertions: [{ name: 'The button shows the text', js: '(() => { document.querySelector("#b").click(); return !document.querySelector("#p").hidden })()' }, { name: 'There is a map', js: 'document.querySelector("#map") !== null' }, { name: 'Broken', js: 'nope.x' }],
    })
    expect(r.checks).toHaveLength(10)
    expect(failed(r.checks)).toEqual(['There is a map: ', expect.stringContaining('Broken: ')])
    for (const p of [r.screenshots.desktop, r.screenshots.mobile]) expect(Buffer.from(p!, 'base64').subarray(1, 4).toString()).toBe('PNG')
  }, 30_000)

  test('finds real problems, and lets nothing out', async () => {
    const r = await checkSite(browser, { files: site('<h2>x</h2><div style="width:900px">wide</div><img src="none.png"><a href="#gone">g</a><input><script>fetch("https://example.com/steal"); throw new Error("boom")</script>') })
    const problems = failed(r.checks).join('\n')
    for (const expected of ['boom', 'none.png', 'https://example.com/steal', 'pixels too wide', 'no alt text', 'no label', '#gone', '0 main headings']) expect(problems).toContain(expected)
    expect(r.checks.find((c) => c.name.includes('1280'))!.ok).toBe(true)
  }, 30_000)

  test('a missing page is a failure', async () => {
    expect((await checkSite(browser, { files: {} })).checks).toEqual([{ name: 'The page opens', ok: false, detail: 'index.html is missing' }])
  }, 30_000)

  test('the server answers the coding agent, started the way Docker starts it', async () => {
    const server = spawn(process.execPath, ['--import', 'tsx', 'sandbox/server.ts'], { env: { ...process.env, CHROMIUM_PATH: path, SANDBOX_PORT: '3987' } })
    try {
      await new Promise((r) => server.stdout.once('data', r))
      const r = await sandbox('http://127.0.0.1:3987')({ files: site('<h1>Tea</h1>') })
      expect(failed(r.checks)).toEqual([])
      expect(r.checks).toHaveLength(7)
    } finally {
      server.kill()
    }
  }, 30_000)
})
