import { createServer } from 'node:http'
import { chromium, type Browser } from 'playwright-core'
import { checkSite } from './check.js'
import type { CheckRequest } from './protocol.js'

// Opens pages that an agent wrote. It holds no keys and has no way to the platform, so a bad page can do no harm here.

const MAX_BODY = 40_000_000
const LIMIT_MS = 60_000
const port = Number(process.env['SANDBOX_PORT'] ?? 3900)

async function run(request: CheckRequest): Promise<unknown> {
  let browser: Browser | undefined
  let timer: NodeJS.Timeout | undefined
  try {
    // The container is the wall around the page. Chromium's own one needs rights that the container does not give.
    browser = await chromium.launch({ headless: true, executablePath: process.env['CHROMIUM_PATH'] || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'] })
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('The page took longer than a minute')), LIMIT_MS) })
    return await Promise.race([checkSite(browser, request), late])
  } finally {
    clearTimeout(timer)
    await browser?.close().catch(() => undefined)
  }
}

let turn: Promise<unknown> = Promise.resolve()

createServer((req, res) => {
  const answer = (status: number, body: unknown): void => { res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body)) }
  if (req.method === 'GET' && req.url === '/health') return answer(200, { ok: true })
  if (req.method !== 'POST' || req.url !== '/check') return answer(404, { error: 'Not found' })
  const parts: Buffer[] = []
  let size = 0
  req.on('data', (part: Buffer) => {
    size += part.length
    if (size > MAX_BODY) {
      answer(413, { error: 'Too large' })
      req.destroy()
    } else parts.push(part)
  })
  req.on('end', () => {
    turn = turn.then(async () => {
      try {
        answer(200, await run(JSON.parse(Buffer.concat(parts).toString()) as CheckRequest))
      } catch (err) {
        answer(500, { error: err instanceof Error ? err.message.split('\n')[0] : 'Failed' })
      }
    })
  })
}).listen(port, process.env['SANDBOX_HOST'] ?? '127.0.0.1', () => console.log(`Sandbox is listening on port ${port}`))
