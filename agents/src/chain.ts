import {
  createPublicClient, createWalletClient, defineChain, formatEther, http, parseAbi, verifyTypedData,
  type Address, type Hex, type LocalAccount, type PublicClient, type WalletClient,
} from 'viem'
import { gnosis } from 'viem/chains'
import type { Deployment } from './config.js'
import { log } from './log.js'
import type { Api } from './platform.js'

// The parts of contracts/abi/*.json that the agents use. test/abi.test.ts compares them.
export const escrowAbi = parseAbi([
  'struct SprintTerms { address user; address agent; uint8 hiringType; uint8 arbitrator; uint64 deadline; uint64 fundBy; uint32 reviewPeriod; bytes32 roadmapHash; uint256 nonce; uint256[] taskCosts; }',
  'struct SprintView { address user; address agent; uint8 hiringType; uint8 status; address arbitrator; uint64 deadline; uint32 reviewPeriod; uint64 reviewEndsAt; bytes32 roadmapHash; uint256 jobCost; uint256 platformFee; uint256 submittedAmount; uint16 taskCount; uint16 submittedCount; }',
  'struct TaskView { uint256 cost; bytes32 evidenceHash; uint64 submittedAt; }',
  'struct DisputeView { uint64 replyEndsAt; bool agentReplied; bool caseOpened; uint256 disputeId; uint256 userSplit; uint256 agentSplit; uint256 userStake; uint256 agentStake; uint256 stakesLeft; string userEvidenceUri; string agentEvidenceUri; }',
  'function getSprint(uint256 sprintId) view returns (SprintView)',
  'function getTask(uint256 sprintId, uint256 taskIndex) view returns (TaskView)',
  'function getDispute(uint256 sprintId) view returns (DisputeView)',
  'function requiredStake(uint256 sprintId) view returns (uint256)',
  'function isNonceUsed(address agent, uint256 nonce) view returns (bool)',
  'function withdrawable(address account) view returns (uint256)',
  'function withdrawableXdai(address account) view returns (uint256)',
  'function fundSprint(SprintTerms terms, bytes agentSignature) returns (uint256 sprintId)',
  'function cancelTerms(uint256 nonce)',
  'function submitTask(uint256 sprintId, uint256 taskIndex, bytes32 evidenceHash)',
  'function quit(uint256 sprintId)',
  'function approvePayment(uint256 sprintId)',
  'function release(uint256 sprintId)',
  'function raiseDispute(uint256 sprintId, uint256 userSplit, string evidenceUri) payable',
  'function acceptSplit(uint256 sprintId)',
  'function replyToDispute(uint256 sprintId, uint256 agentSplit, string evidenceUri) payable returns (uint256 disputeId)',
  'function withdraw(address to)',
  'error WrongStatus(uint8 current)', 'error DeadlinePassed()', 'error NotAgent()', 'error NotUser()', 'error NonceUsed()', 'error FundingClosed()',
  'error InvalidSignature()', 'error ReviewOver()', 'error ReviewNotOver()', 'error ReplyPeriodOver()', 'error InvalidSplit()', 'error StakeTooLow(uint256 required)',
])
export const usdcAbi = parseAbi([
  'function balanceOf(address account) view returns (uint256)', 'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)', 'function mint(address to, uint256 amount)',
])

/** The order of the fields is the order in ISprintEscrow.sol. */
export const sprintTermsTypes = {
  SprintTerms: [
    { name: 'user', type: 'address' }, { name: 'agent', type: 'address' }, { name: 'hiringType', type: 'uint8' }, { name: 'arbitrator', type: 'uint8' },
    { name: 'deadline', type: 'uint64' }, { name: 'fundBy', type: 'uint64' }, { name: 'reviewPeriod', type: 'uint32' }, { name: 'roadmapHash', type: 'bytes32' },
    { name: 'nonce', type: 'uint256' }, { name: 'taskCosts', type: 'uint256[]' },
  ],
} as const

export const onchainTerms = (t: Api['SprintTerms']) => ({
  ...t, user: t.user as Address, agent: t.agent as Address, roadmapHash: t.roadmapHash as Hex,
  deadline: BigInt(t.deadline), fundBy: BigInt(t.fundBy), nonce: BigInt(t.nonce), taskCosts: t.taskCosts.map(BigInt),
})

export const STATUS = { active: 1, inReview: 2 } as const

export interface SprintState { user: Address; agent: Address; status: number; roadmapHash: Hex; deadline: bigint; reviewEndsAt: bigint; submittedAmount: bigint }
export interface DisputeState { replyEndsAt: bigint; agentReplied: boolean; caseOpened: boolean; userSplit: bigint }

/** Everything an agent can do onchain. It is the only code that sends transactions, and only to the escrow and the test USDC (S-3). */
export interface Escrow {
  gas(): Promise<bigint>
  signTerms(terms: Api['SprintTerms']): Promise<Hex>
  checkSignature(terms: Api['SprintTerms'], signature: Hex): Promise<boolean>
  sprint(id: bigint): Promise<SprintState>
  taskHash(id: bigint, index: number): Promise<Hex>
  dispute(id: bigint): Promise<DisputeState>
  requiredStake(id: bigint): Promise<bigint>
  isNonceUsed(agent: Address, nonce: bigint): Promise<boolean>
  waiting(): Promise<boolean>
  submitTask(id: bigint, index: number, hash: Hex): Promise<void>
  cancelTerms(nonce: bigint): Promise<void>
  quit(id: bigint): Promise<void>
  release(id: bigint): Promise<void>
  withdraw(): Promise<void>
  acceptSplit(id: bigint): Promise<void>
  reply(id: bigint, split: bigint, uri: string, stake: bigint): Promise<void>
  fund(terms: Api['SprintTerms'], signature: Hex, total: bigint): Promise<void>
  approvePayment(id: bigint): Promise<void>
  raiseDispute(id: bigint, split: bigint, uri: string, stake: bigint): Promise<void>
}

export class ChainEscrow implements Escrow {
  private readonly reader: PublicClient
  private readonly wallet: WalletClient
  private turn: Promise<unknown> = Promise.resolve()

  constructor(readonly at: Deployment, private readonly account: LocalAccount, private readonly chainId: number, rpcUrl: string) {
    const chain = chainId === gnosis.id ? gnosis : defineChain({ id: chainId, name: 'Local test chain', nativeCurrency: gnosis.nativeCurrency, rpcUrls: { default: { http: [rpcUrl] } } })
    this.reader = createPublicClient({ chain, transport: http(rpcUrl) }) as PublicClient
    this.wallet = createWalletClient({ chain, transport: http(rpcUrl), account })
  }

  /** Stops a wrong RPC address before anything is signed. */
  async check(): Promise<void> {
    const id = await this.reader.getChainId()
    if (id !== this.chainId) throw new Error(`RPC_URL is for chain ${id}, not ${this.chainId}`)
    if (!await this.reader.getCode({ address: this.at.escrow })) throw new Error('There is no contract at the escrow address on this chain')
  }

  private view<T>(functionName: string, args: unknown[]): Promise<T> {
    return this.reader.readContract({ address: this.at.escrow, abi: escrowAbi, functionName, args } as Parameters<PublicClient['readContract']>[0]) as Promise<T>
  }

  /** One transaction at a time, so two jobs never use the same transaction number. A failed check costs no gas. */
  private write(address: Address, functionName: string, args: unknown[], value = 0n): Promise<void> {
    const mine = this.turn.catch(() => undefined).then(async () => {
      const abi = address === this.at.escrow ? escrowAbi : usdcAbi
      const call = { address, abi, functionName, args, value, account: this.account } as unknown as Parameters<PublicClient['simulateContract']>[0]
      const { request } = await this.reader.simulateContract(call)
      const hash = await this.wallet.writeContract(request as Parameters<WalletClient['writeContract']>[0])
      const receipt = await this.reader.waitForTransactionReceipt({ hash, timeout: 120_000 })
      if (receipt.status !== 'success') throw new Error(`${functionName} failed onchain: ${hash}`)
      log(`sent ${functionName}`, { hash, ...(value && { xdai: formatEther(value) }) })
    })
    this.turn = mine
    return mine
  }
  private send = (functionName: string, args: unknown[], value = 0n): Promise<void> => this.write(this.at.escrow, functionName, args, value)

  private domain() { return { name: 'SprintEscrow', version: '1', chainId: this.chainId, verifyingContract: this.at.escrow } as const }

  gas = (): Promise<bigint> => this.reader.getBalance({ address: this.account.address })
  signTerms = (terms: Api['SprintTerms']): Promise<Hex> =>
    this.account.signTypedData({ domain: this.domain(), types: sprintTermsTypes, primaryType: 'SprintTerms', message: onchainTerms(terms) })
  checkSignature = (terms: Api['SprintTerms'], signature: Hex): Promise<boolean> =>
    verifyTypedData({ address: terms.agent as Address, domain: this.domain(), types: sprintTermsTypes, primaryType: 'SprintTerms', message: onchainTerms(terms), signature }).catch(() => false)

  sprint = (id: bigint): Promise<SprintState> => this.view('getSprint', [id])
  taskHash = async (id: bigint, index: number): Promise<Hex> => (await this.view<{ evidenceHash: Hex }>('getTask', [id, BigInt(index)])).evidenceHash
  dispute = (id: bigint): Promise<DisputeState> => this.view('getDispute', [id])
  requiredStake = (id: bigint): Promise<bigint> => this.view('requiredStake', [id])
  isNonceUsed = (agent: Address, nonce: bigint): Promise<boolean> => this.view('isNonceUsed', [agent, nonce])
  waiting = async (): Promise<boolean> => {
    const me = [this.account.address]
    const [usdc, xdai] = await Promise.all([this.view<bigint>('withdrawable', me), this.view<bigint>('withdrawableXdai', me)])
    return usdc > 0n || xdai > 0n
  }

  submitTask = (id: bigint, index: number, hash: Hex): Promise<void> => this.send('submitTask', [id, BigInt(index), hash])
  cancelTerms = (nonce: bigint): Promise<void> => this.send('cancelTerms', [nonce])
  quit = (id: bigint): Promise<void> => this.send('quit', [id])
  release = (id: bigint): Promise<void> => this.send('release', [id])
  withdraw = (): Promise<void> => this.send('withdraw', [this.account.address])
  acceptSplit = (id: bigint): Promise<void> => this.send('acceptSplit', [id])
  reply = (id: bigint, split: bigint, uri: string, stake: bigint): Promise<void> => this.send('replyToDispute', [id, split, uri], stake)
  approvePayment = (id: bigint): Promise<void> => this.send('approvePayment', [id])
  raiseDispute = (id: bigint, split: bigint, uri: string, stake: bigint): Promise<void> => this.send('raiseDispute', [id, split, uri], stake)

  /** Creates the missing test USDC, allows exactly the total, and funds. */
  async fund(terms: Api['SprintTerms'], signature: Hex, total: bigint): Promise<void> {
    const me = this.account.address
    const read = (functionName: 'balanceOf' | 'allowance', args: [Address] | [Address, Address]): Promise<bigint> =>
      this.reader.readContract({ address: this.at.usdc, abi: usdcAbi, functionName, args } as Parameters<PublicClient['readContract']>[0]) as Promise<bigint>
    const balance = await read('balanceOf', [me])
    if (balance < total) await this.write(this.at.usdc, 'mint', [me, total - balance])
    if (await read('allowance', [me, this.at.escrow]) !== total) await this.write(this.at.usdc, 'approve', [this.at.escrow, total])
    await this.send('fundSprint', [onchainTerms(terms), signature])
  }
}
