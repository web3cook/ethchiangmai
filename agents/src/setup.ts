import { privateKeyToAccount } from 'viem/accounts'
import type { CheckRequest, CheckResult } from '../sandbox/protocol.js'
import { ChainEscrow } from './chain.js'
import type { Config } from './config.js'
import { log } from './log.js'
import { Platform } from './platform.js'

/** The wallet, the platform and the contract for one agent. */
export async function connect(config: Config): Promise<{ account: ReturnType<typeof privateKeyToAccount>; platform: Platform; escrow: ChainEscrow | null }> {
  const account = privateKeyToAccount(config.privateKey)
  // The key stays in this account object, so nothing that is started later can read it from the environment (W-3).
  delete process.env['WALLET_PRIVATE_KEY']
  const platform = new Platform(config.apiUrl, account, config.chainId)
  let escrow: ChainEscrow | null = null
  if (config.deployment && config.rpcUrl) {
    escrow = new ChainEscrow(config.deployment, account, config.chainId, config.rpcUrl)
    await escrow.check()
  } else {
    log(config.deployment ? 'RPC_URL is not set, so nothing can be signed or paid yet' : 'no deployed contract yet, so nothing can be signed or paid')
  }
  return { account, platform, escrow }
}

export function sandbox(url: string) {
  return async (request: CheckRequest): Promise<CheckResult> => {
    const res = await fetch(`${url}/check`, { method: 'POST', signal: AbortSignal.timeout(180_000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request) })
    const answer = await res.json() as CheckResult & { error?: string }
    if (!res.ok) throw new Error(`The sandbox could not check the page: ${answer.error}`)
    return answer
  }
}
