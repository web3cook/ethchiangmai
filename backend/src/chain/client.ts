import {
  createPublicClient, createWalletClient, defineChain, http, parseEventLogs,
  type Address, type ContractEventArgsFromTopics, type ContractEventName, type Hex, type Log,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { gnosis } from 'viem/chains'
import type { Deployment } from '../config.js'
import type { KeeperCall } from './keeper.js'
import { escrowAbi, klerosLiquidAbi } from './abi.js'

type EscrowEvent = { [N in ContractEventName<typeof escrowAbi>]: { name: N; args: Required<ContractEventArgsFromTopics<typeof escrowAbi, N>> } }[ContractEventName<typeof escrowAbi>]
export type ChainEvent = EscrowEvent & { txHash: Hex; logIndex: number; at: Date }

export interface SprintFacts { arbitrator: 'kleros' | 'mock' | 'unknown'; deadline: bigint; reviewPeriod: number }
export interface DisputeCosts { fee: bigint; stake: bigint }
export interface KlerosState { stage: 'evidence' | 'commit' | 'vote' | 'appeal' | 'execution'; currentRuling: number | null }

export interface ChainPort {
  escrow: Address
  usdc: Address
  disputeCosts(onchainId: bigint): Promise<DisputeCosts>
  isNonceUsed(agent: Address, nonce: bigint): Promise<boolean>
  sprintFacts(onchainId: bigint): Promise<SprintFacts>
  klerosState(core: Address, disputeId: bigint): Promise<KlerosState>
}

const STAGES = ['evidence', 'commit', 'vote', 'appeal', 'execution'] as const

export class ChainClient implements ChainPort {
  readonly escrow: Address
  readonly usdc: Address
  readonly keeper: Address | null
  private readonly client
  private readonly wallet
  private arbitrators: Promise<[Address, Address]> | undefined

  constructor(private readonly opts: { rpcUrl: string; chainId: number; deployment: Deployment; keeperKey: Hex | undefined }) {
    this.escrow = opts.deployment.escrow
    this.usdc = opts.deployment.usdc
    const chain = opts.chainId === gnosis.id
      ? gnosis
      : defineChain({ id: opts.chainId, name: 'Local chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [opts.rpcUrl] } } })
    const transport = http(opts.rpcUrl, { timeout: 15_000 })
    this.client = createPublicClient({ chain, transport })
    const account = opts.keeperKey ? privateKeyToAccount(opts.keeperKey) : null
    this.wallet = account ? createWalletClient({ chain, transport, account }) : null
    this.keeper = account?.address ?? null
  }

  /** Stops the server from reading the wrong network. */
  async assertChain(): Promise<void> {
    const id = await this.client.getChainId()
    if (id !== this.opts.chainId) throw new Error(`RPC_URL is for chain ${id}, but CHAIN_ID is ${this.opts.chainId}`)
  }

  blockNumber(): Promise<bigint> {
    return this.client.getBlockNumber({ cacheTime: 0 })
  }

  async events(fromBlock: bigint, toBlock: bigint): Promise<ChainEvent[]> {
    const logs = await this.client.getLogs({ address: this.escrow, fromBlock, toBlock })
    const parsed = parseEventLogs({ abi: escrowAbi, logs: logs as Log[] }).sort((a, b) => Number(a.blockNumber! - b.blockNumber!) || a.logIndex! - b.logIndex!)
    const times = new Map<bigint, Date>()
    const events: ChainEvent[] = []
    for (const log of parsed) {
      const block = log.blockNumber!
      if (!times.has(block)) times.set(block, new Date(Number((await this.client.getBlock({ blockNumber: block })).timestamp) * 1000))
      events.push({ name: log.eventName, args: log.args, txHash: log.transactionHash!, logIndex: log.logIndex!, at: times.get(block)! } as ChainEvent)
    }
    return events
  }

  async disputeCosts(onchainId: bigint): Promise<DisputeCosts> {
    const [fee, stake] = await Promise.all([
      this.client.readContract({ address: this.escrow, abi: escrowAbi, functionName: 'arbitrationCost', args: [onchainId] }),
      this.client.readContract({ address: this.escrow, abi: escrowAbi, functionName: 'requiredStake', args: [onchainId] }),
    ])
    return { fee, stake }
  }

  isNonceUsed(agent: Address, nonce: bigint): Promise<boolean> {
    return this.client.readContract({ address: this.escrow, abi: escrowAbi, functionName: 'isNonceUsed', args: [agent, nonce] })
  }

  async sprintFacts(onchainId: bigint): Promise<SprintFacts> {
    this.arbitrators ??= Promise.all([
      this.client.readContract({ address: this.escrow, abi: escrowAbi, functionName: 'klerosArbitrator' }),
      this.client.readContract({ address: this.escrow, abi: escrowAbi, functionName: 'mockArbitrator' }),
    ])
    this.arbitrators.catch(() => { this.arbitrators = undefined })
    const [kleros, mock] = await this.arbitrators
    const s = await this.client.readContract({ address: this.escrow, abi: escrowAbi, functionName: 'getSprint', args: [onchainId] })
    return { arbitrator: s.arbitrator === mock ? 'mock' : s.arbitrator === kleros ? 'kleros' : 'unknown', deadline: s.deadline, reviewPeriod: s.reviewPeriod }
  }

  async klerosState(core: Address, disputeId: bigint): Promise<KlerosState> {
    const [, , , period] = await this.client.readContract({ address: core, abi: klerosLiquidAbi, functionName: 'disputes', args: [disputeId] })
    const stage = STAGES[period]
    if (!stage) throw new Error(`Unknown Kleros period ${period}`)
    if (stage === 'evidence' || stage === 'commit') return { stage, currentRuling: null }
    // Kleros answers 0 for a tie, which includes the time before anyone has voted. That is not a ruling yet.
    const ruling = await this.client.readContract({ address: core, abi: klerosLiquidAbi, functionName: 'currentRuling', args: [disputeId] })
    return { stage, currentRuling: ruling === 0n ? null : Number(ruling) }
  }

  /** Simulated first, so a call that is not due yet costs nothing. */
  async settle(call: KeeperCall, onchainId: bigint): Promise<Hex> {
    if (!this.wallet) throw new Error('No keeper wallet')
    const { request } = await this.client.simulateContract({ address: this.escrow, abi: escrowAbi, functionName: call, args: [onchainId], account: this.wallet.account })
    const hash = await this.wallet.writeContract(request)
    const receipt = await this.client.waitForTransactionReceipt({ hash, timeout: 60_000 })
    if (receipt.status !== 'success') throw new Error(`${call} was reverted in ${hash}`)
    return hash
  }
}
