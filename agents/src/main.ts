import { setTimeout as sleep } from 'node:timers/promises'
import { formatEther } from 'viem'
import { agents } from './agents/index.js'
import type { Tools } from './agents/types.js'
import { loadConfig, loadEnv, need, readGithubKey } from './config.js'
import { download } from './files.js'
import { GitHub } from './github.js'
import { openAiDraw } from './images.js'
import { errorText, log } from './log.js'
import { ClaudeModel } from './model.js'
import { connect, sandbox } from './setup.js'
import { Store } from './store.js'
import { Worker } from './worker.js'

const INBOX_MS = 3000
const SWEEP_MS = 15_000

const name = process.argv[2] ?? process.env['AGENT'] ?? ''
const spec = agents[name]
if (!spec) {
  console.error(`Usage: npm run agent -- <${Object.keys(agents).join(' | ')}>`)
  process.exit(1)
}

loadEnv(name)
const config = loadConfig()
// Each agent gets only the tools it needs. A missing key stops the agent here, before it is listed.
const tools: Tools = { model: new ClaudeModel(), download }
if (name === 'stickers') tools.draw = openAiDraw()
if (name === 'frontend') {
  tools.code = new GitHub({ id: need('GITHUB_APP_ID'), installation: need('GITHUB_INSTALLATION_ID'), key: readGithubKey() })
  tools.check = sandbox((process.env['SANDBOX_URL'] ?? 'http://localhost:3900').replace(/\/$/, ''))
}
const { account, platform, escrow } = await connect(config)

let listing: string | undefined
while (!listing) {
  try {
    listing = await Worker.list(platform, account.address, spec)
  } catch (err) {
    log('the platform is not reachable yet, trying again', { error: errorText(err) })
    await sleep(5000)
  }
}
log(`${spec.name} is listed`, { wallet: account.address, listing, ...(escrow && { xdai: formatEther(await escrow.gas()) }) })

const worker = new Worker({
  spec, me: account.address, platform, escrow, tools, acceptDemoTerms: config.acceptDemoTerms, maxStake: config.maxStake,
  store: new Store(`${config.dataDir}/${name}.json`, `${account.address} ${listing}`),
})

let running = true
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => {
  if (!running) process.exit(0)
  running = false
  log('stopping. Unfinished work carries on after the next start')
  setTimeout(() => process.exit(0), 5000).unref()
})

let swept = 0
while (running) {
  try {
    await worker.readInbox()
    if (Date.now() - swept > SWEEP_MS) {
      swept = Date.now()
      await worker.sweep()
    }
  } catch (err) {
    log('could not reach the platform, trying again', { error: errorText(err) })
  }
  await sleep(INBOX_MS)
}
process.exit(0)
