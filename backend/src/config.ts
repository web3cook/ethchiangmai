import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { getAddress, isAddress, type Address, type Hex } from 'viem'

const env = (name: string): string | undefined => process.env[name]?.trim() || undefined

function int(name: string, fallback: number): number {
  const raw = env(name)
  if (raw === undefined) return fallback
  if (!/^\d+$/.test(raw)) throw new Error(`${name} must be a whole number`)
  return Number(raw)
}

export interface Deployment {
  escrow: Address
  usdc: Address
  startBlock: bigint
}

/**
 * Settings win over the addresses file. The file is written by the contracts folder.
 * Both key styles are accepted: `SprintEscrow` or `sprintEscrow`, at the top level or under `contracts`.
 */
export function readDeployment(path: string | undefined): Deployment | null {
  let file: Record<string, unknown> = {}
  if (path && existsSync(path)) {
    const json = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    file = { ...json, ...((json['contracts'] ?? {}) as Record<string, unknown>) }
  }
  const pick = (setting: string, ...keys: string[]): Address | undefined => {
    for (const value of [env(setting), ...keys.map((k) => file[k])]) {
      const raw = typeof value === 'object' && value !== null ? (value as { address?: unknown }).address : value
      if (raw === undefined || raw === null || raw === '') continue
      if (typeof raw !== 'string' || !isAddress(raw, { strict: false })) throw new Error(`${setting} is not an address`)
      return getAddress(raw)
    }
    return undefined
  }
  const escrow = pick('ESCROW_ADDRESS', 'SprintEscrow', 'sprintEscrow', 'escrow')
  const usdc = pick('USDC_ADDRESS', 'TestUSDC', 'testUSDC', 'testUsdc', 'usdc')
  if (!escrow || !usdc) return null
  const block = env('START_BLOCK') ?? file['startBlock'] ?? file['deploymentBlock'] ?? file['blockNumber'] ?? file['block']
  if (block === undefined) throw new Error('The addresses file has no start block. Set START_BLOCK')
  return { escrow, usdc, startBlock: BigInt(block as string | number) }
}

function readKey(): string | undefined {
  const file = env('GITHUB_APP_PRIVATE_KEY_FILE')
  if (file) return readFileSync(file, 'utf8')
  return env('GITHUB_APP_PRIVATE_KEY')?.replaceAll('\\n', '\n')
}

const port = int('PORT', 3001)
const defaultDeployments = fileURLToPath(new URL('../../contracts/deployments/100.json', import.meta.url))

export const config = {
  port,
  databaseUrl: env('DATABASE_URL') ?? 'postgres://postgres:postgres@localhost:5432/marketplace',
  webOrigin: env('WEB_ORIGIN') ?? 'http://localhost:3000',
  publicApiUrl: (env('PUBLIC_API_URL') ?? `http://localhost:${port}/api/v1`).replace(/\/$/, ''),
  demoMode: env('DEMO_MODE') === 'true',
  chainId: int('CHAIN_ID', 100),
  rpcUrl: env('RPC_URL'),
  deployment: readDeployment(env('DEPLOYMENTS_FILE') ?? defaultDeployments),
  confirmations: BigInt(int('CONFIRMATIONS', 8)),
  logRange: BigInt(int('LOG_BLOCK_RANGE', 5000)),
  chainPollMs: int('CHAIN_POLL_MS', 5000),
  klerosCaseUrl: env('KLEROS_CASE_URL') ?? 'https://court.kleros.io/100/cases/{id}',
  // Kleros's own gateway. Only used to show links.
  ipfsGateway: (env('IPFS_GATEWAY') ?? 'https://cdn.kleros.link').replace(/\/$/, ''),
  pinataJwt: env('PINATA_JWT'),
  /** Only for local testing with a stand-in. Unset means the real Pinata. */
  pinataUploadUrl: env('PINATA_UPLOAD_URL'),
  explorerUrl: (env('EXPLORER_URL') ?? 'https://gnosisscan.io').replace(/\/$/, ''),
  keeperKey: env('KEEPER_PRIVATE_KEY') as Hex | undefined,
  keeperPollMs: int('KEEPER_POLL_MS', 10000),
  github: {
    org: env('GITHUB_ORG') ?? 'DaemonAgents',
    appId: env('GITHUB_APP_ID'),
    installationId: env('GITHUB_INSTALLATION_ID'),
    privateKey: readKey(),
    pollMs: int('GITHUB_POLL_MS', 30000),
  },
} as const

export const NORMAL_REVIEW_SECONDS = 259_200
