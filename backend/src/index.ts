import { purgeExpired } from './auth.js'
import { createApp } from './api/app.js'
import { ChainClient } from './chain/client.js'
import { runKeeper } from './chain/keeper.js'
import { ChainReader } from './chain/reader.js'
import { config } from './config.js'
import { migrate } from './db/migrate.js'
import { pool } from './db/pool.js'
import { refreshKlerosDisputes } from './disputes.js'
import { PinataClient } from './ipfs.js'
import { GitHubClient } from './github/client.js'
import { checkMerges, createOnGitHub, syncIssues } from './github/worker.js'
import { logger } from './logger.js'
import { sendDeadlineNotices } from './notices.js'
import { services } from './services.js'
import { deliverWebhooks } from './webhooks.js'

let stopping = false
const running = new Set<Promise<void>>()

/** Runs a job again and again, one run at a time. A failed run is logged and tried again. */
function every(ms: number, name: string, job: () => Promise<void>): void {
  const run = async (): Promise<void> => {
    await job().catch((err: unknown) => logger.error({ err, job: name }, 'background job failed, trying again later'))
  }
  const loop = (): void => {
    if (stopping) return
    const current = run()
    running.add(current)
    void current.then(() => {
      running.delete(current)
      setTimeout(loop, ms)
    })
  }
  loop()
}

await migrate()

const { appId, installationId, privateKey, org, pollMs } = config.github
if (appId && installationId && privateKey) {
  const github = new GitHubClient({ org, appId, installationId, privateKey })
  services.github = github
  every(3000, 'github create', () => createOnGitHub(github))
  every(pollMs, 'github check', async () => {
    await syncIssues(github)
    await checkMerges(github)
  })
} else {
  logger.warn('GitHub App is not set up. Repositories, issues and files are unavailable, and jobs say so')
}

if (config.pinataJwt) services.ipfs = new PinataClient(config.pinataJwt, config.pinataUploadUrl)
else logger.warn('PINATA_JWT is not set. Evidence for Kleros disputes cannot be published')
if (config.pinataUploadUrl) logger.warn('PINATA_UPLOAD_URL is set. Evidence goes to that address instead of Pinata, so real Kleros jurors may not be able to read it')

if (config.rpcUrl && config.deployment) {
  const chain = new ChainClient({ rpcUrl: config.rpcUrl, chainId: config.chainId, deployment: config.deployment, keeperKey: config.keeperKey })
  await chain.assertChain()
  services.chain = chain
  const reader = new ChainReader(chain, {
    source: `${config.chainId}:${chain.escrow}`, startBlock: config.deployment.startBlock, confirmations: config.confirmations, range: config.logRange,
  })
  every(config.chainPollMs, 'chain reader', () => reader.sync())
  every(15_000, 'kleros', refreshKlerosDisputes)
  if (chain.keeper) {
    logger.info({ keeper: chain.keeper }, 'keeper is on')
    every(config.keeperPollMs, 'keeper', () => runKeeper(chain))
  } else {
    logger.warn('KEEPER_PRIVATE_KEY is not set. Nobody ends sprints, releases payments or opens unanswered cases automatically')
  }
} else {
  logger.warn('RPC_URL or the deployed addresses are missing. Roadmaps cannot be signed or funded')
}

every(10_000, 'notices', sendDeadlineNotices)
every(3_600_000, 'cleanup', purgeExpired)
// Not one run at a time: a slow webhook must not delay the others.
const webhooks = setInterval(() => {
  deliverWebhooks().catch((err: unknown) => logger.error({ err }, 'webhook delivery failed'))
}, 1000)

const server = createApp().listen(config.port, () => logger.info({ port: config.port, demoMode: config.demoMode }, 'backend is running'))

async function stop(): Promise<void> {
  if (stopping) return
  stopping = true
  clearInterval(webhooks)
  server.close()
  await Promise.race([Promise.all(running), new Promise((done) => setTimeout(done, 8000))])
  await pool.end()
  process.exit(0)
}
process.on('SIGTERM', () => void stop())
process.on('SIGINT', () => void stop())
