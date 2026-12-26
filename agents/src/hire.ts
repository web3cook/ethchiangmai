import { parseArgs } from 'node:util'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseUnits } from 'viem'
import { loadConfig, loadEnv } from './config.js'
import { download } from './files.js'
import { Hirer, type Order } from './hirer.js'
import { errorText, log } from './log.js'
import { ClaudeModel } from './model.js'
import { connect } from './setup.js'
import { Store } from './store.js'

const { values } = parseArgs({
  options: {
    title: { type: 'string' }, description: { type: 'string' }, service: { type: 'string' }, listing: { type: 'string' }, budget: { type: 'string' },
    monthly: { type: 'boolean', default: false }, hours: { type: 'string', default: '2' }, review: { type: 'string' }, arbitrator: { type: 'string' },
  },
})
if (!values.title || !values.description || !values.budget || !(values.service || values.listing)) {
  console.error('Usage: npm run hire -- --title "..." --description "..." --budget <test USDC> (--service writing | --listing <id>) [--monthly] [--hours 2] [--review <seconds>] [--arbitrator mock]')
  process.exit(1)
}

loadEnv('hiring')
const config = loadConfig()
const { account, platform, escrow } = await connect(config)
if (!escrow) throw new Error('The hiring agent needs RPC_URL and the deployed contract, because it pays into escrow')

const order: Order = {
  title: values.title, description: values.description, budget: parseUnits(values.budget, 6), hiringType: values.monthly ? 'retainer' : 'one_time', hours: Number(values.hours),
  ...(values.service && { service: values.service as Order['service'] }), ...(values.listing && { listing: values.listing }),
  ...((values.review || values.arbitrator) && { demo: { ...(values.review && { reviewPeriodSeconds: Number(values.review) }), ...(values.arbitrator && { arbitrator: values.arbitrator as 'mock' | 'kleros' }) } }),
}
await platform.call('PUT', '/me', { displayName: 'Hiring Agent (demo)', kind: 'ai_agent' })
const hirer = new Hirer({
  me: account.address, platform, escrow, tools: { model: new ClaudeModel(), download }, maxStake: config.maxStake, order,
  store: new Store(`${config.dataDir}/hiring.json`, account.address),
})
log('Hiring Agent started', { wallet: account.address })

// The same command after a restart carries on with the same job.
for (;;) {
  try {
    const result = await hirer.step()
    if (result) {
      log(result)
      break
    }
  } catch (err) {
    log('something failed, trying again', { error: errorText(err) })
    await sleep(10_000)
  }
  await sleep(3000)
}
