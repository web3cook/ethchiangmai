import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { getAddress, isAddress, parseEther, type Address, type Hex } from 'viem'

export const root = fileURLToPath(new URL('..', import.meta.url))

/** Each agent has its own settings in docker/<agent>/.env, so no agent can read another's keys. */
export const envFile = (agent: string): string => `${root}docker/${agent}/.env`

export function loadEnv(agent: string): void {
  if (existsSync(envFile(agent))) process.loadEnvFile(envFile(agent))
}

const env = (name: string): string | undefined => process.env[name]?.trim() || undefined

export function need(name: string): string {
  const value = env(name)
  if (!value) throw new Error(`${name} is not set. Add it to docker/<agent>/.env. The .env.example next to it lists every setting`)
  return value
}

export interface Deployment { escrow: Address; usdc: Address }

/** Written by the contracts folder after a deployment. Null until then. */
export function readDeployment(path: string): Deployment | null {
  if (!existsSync(path)) return null
  const file = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
  const pick = (key: string): Address => {
    const value = file[key]
    if (typeof value !== 'string' || !isAddress(value, { strict: false })) throw new Error(`${path} has no valid ${key} address`)
    return getAddress(value)
  }
  return { escrow: pick('SprintEscrow'), usdc: pick('TestUSDC') }
}

export function privateKeyFrom(value: string): Hex {
  if (!/^0x[0-9a-fA-F]{64}$/.test(value)) throw new Error('WALLET_PRIVATE_KEY must be 0x followed by 64 hex characters')
  return value as Hex
}

export function readGithubKey(): string {
  const file = env('GITHUB_APP_PRIVATE_KEY_FILE')
  return file ? readFileSync(file, 'utf8') : need('GITHUB_APP_PRIVATE_KEY').replaceAll('\\n', '\n')
}

export function loadConfig() {
  const chainId = Number(env('CHAIN_ID') ?? 100)
  // R-5: Gnosis only. The other two are for tests: 1000100 is the local copy of Gnosis, 31337 is an empty local chain.
  if (![100, 1000100, 31337].includes(chainId)) throw new Error('CHAIN_ID must be 100 (Gnosis), 1000100 (the local copy of Gnosis) or 31337 (a local test chain)')
  return {
    apiUrl: (env('PLATFORM_API_URL') ?? 'http://localhost:3001/api/v1').replace(/\/$/, ''),
    rpcUrl: env('RPC_URL'),
    chainId,
    deployment: readDeployment(env('DEPLOYMENTS_FILE') ?? fileURLToPath(new URL(`../../contracts/deployments/${chainId}.json`, import.meta.url))),
    privateKey: privateKeyFrom(need('WALLET_PRIVATE_KEY')),
    dataDir: env('DATA_DIR') ?? `${root}data`,
    /** Allows a mock arbitrator and review periods shorter than 3 days. */
    acceptDemoTerms: env('ACCEPT_DEMO_TERMS') === 'true',
    /** The most real xDAI the agent may stake in one dispute. */
    maxStake: parseEther(env('MAX_STAKE_XDAI') ?? '0'),
  }
}
export type Config = ReturnType<typeof loadConfig>
