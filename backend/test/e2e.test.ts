import { spawn, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createPublicClient, createWalletClient, defineChain, formatEther, formatUnits, http, parseAbi, parseEther, parseUnits, type Address, type Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { pool } from '../src/db/pool.js'
import type { Api } from '../src/types.js'
import { hire, inFuture, type Hired, type Person, roadmapInput, sendRoadmap, useServer } from './helpers.js'

// The real backend process against the real contracts on a local chain. See README.md for how to start one.

const rpcUrl = process.env['E2E_RPC_URL'] ?? 'http://127.0.0.1:8545'
const file = process.env['E2E_DEPLOYMENTS_FILE'] ?? '../contracts/deployments/31337.json'
const addresses = JSON.parse(readFileSync(file, 'utf8')) as Record<'SprintEscrow' | 'TestUSDC' | 'MockArbitrator', Address>
const PORT = '3999'

const chain = defineChain({ id: 31337, name: 'Local', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 }, rpcUrls: { default: { http: [rpcUrl] } } })
const client = createPublicClient({ chain, transport: http(), pollingInterval: 200 })
// The first account of the local chain. It holds only pretend money.
const deployer = (await createWalletClient({ chain, transport: http() }).getAddresses())[0]!
const rich = createWalletClient({ chain, transport: http(), account: deployer })

const terms = '(address user, address agent, uint8 hiringType, uint8 arbitrator, uint64 deadline, uint64 fundBy, uint32 reviewPeriod, bytes32 roadmapHash, uint256 nonce, uint256[] taskCosts)'
const abi = parseAbi([
  `function fundSprint(${terms} terms, bytes agentSignature) returns (uint256)`,
  'function submitTask(uint256 sprintId, uint256 taskIndex, bytes32 evidenceHash)',
  'function cancelTerms(uint256 nonce)', 'function quit(uint256 sprintId)', 'function approvePayment(uint256 sprintId)',
  'function raiseDispute(uint256 sprintId, uint256 userSplit, string evidenceUri) payable', 'function acceptSplit(uint256 sprintId)',
  'function replyToDispute(uint256 sprintId, uint256 agentSplit, string evidenceUri) payable returns (uint256)', 'function submitEvidence(uint256 sprintId, string evidenceUri)',
  'function mint(address to, uint256 amount)', 'function approve(address spender, uint256 amount) returns (bool)', 'function balanceOf(address) view returns (uint256)',
  'function giveRuling(uint256 disputeId, uint256 ruling)',
] as const)

let server: ChildProcess
let output = ''

async function mined(hash: Hex): Promise<void> {
  expect((await client.waitForTransactionReceipt({ hash })).status).toBe('success')
}
async function send(who: Person, address: Address, functionName: string, args: unknown[], value = 0n): Promise<void> {
  const wallet = createWalletClient({ chain, transport: http(), account: who.account })
  await mined(await wallet.writeContract({ address, abi, functionName, args, value } as unknown as Parameters<typeof wallet.writeContract>[0]))
}
// The tests share the deployer, so its transactions take turns.
let turn: Promise<unknown> = Promise.resolve()
function asDeployer(write: () => Promise<Hex>): Promise<void> {
  const mine = turn.then(async () => mined(await write()))
  turn = mine.catch(() => undefined)
  return mine
}
const giveMoney = (address: Address): Promise<void> => asDeployer(() => rich.sendTransaction({ to: address, value: parseEther('10') }))
const usdcOf = (who: Person): Promise<bigint> => client.readContract({ address: addresses.TestUSDC, abi, functionName: 'balanceOf', args: [who.address] })
/** Stakes are in the chain's own coin. Rounding leaves out gas, which is well below a hundredth of a coin here. */
const coinsOf = (who: Person): Promise<bigint> => client.getBalance({ address: who.address })
const rounded = (wei: bigint): number => Math.round(Number(formatEther(wei)) * 100) / 100 + 0 // turns -0 into 0

async function until<T>(get: () => Promise<T>, done: (value: T) => boolean, seconds = 20): Promise<T> {
  const end = Date.now() + seconds * 1000
  for (;;) {
    const value = await get()
    if (done(value)) return value
    if (Date.now() > end) throw new Error(`Timed out. Last value: ${JSON.stringify(value)}\n${output.slice(-3000)}`)
    await new Promise((r) => setTimeout(r, 300))
  }
}

beforeAll(async () => {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
  const keeperKey = generatePrivateKey()
  await giveMoney(privateKeyToAccount(keeperKey).address)
  server = spawn('npx', ['tsx', 'src/index.ts'], {
    detached: true,
    env: {
      ...process.env, PORT, DEMO_MODE: 'true', CHAIN_ID: '31337', RPC_URL: rpcUrl, DEPLOYMENTS_FILE: file, KEEPER_PRIVATE_KEY: keeperKey, LOG_LEVEL: 'info',
      CONFIRMATIONS: '0', CHAIN_POLL_MS: '500', KEEPER_POLL_MS: '1000', PUBLIC_API_URL: `http://localhost:${PORT}/api/v1`,
    },
  })
  server.stdout!.on('data', (d) => { output += d })
  server.stderr!.on('data', (d) => { output += d })
  useServer(`http://localhost:${PORT}/api/v1`)
  await until(() => fetch(`http://localhost:${PORT}/api/v1/health`).then((r) => r.ok, () => false), Boolean)
})
afterAll(async () => {
  if (server.pid) process.kill(-server.pid, 'SIGTERM')
  await pool.end()
})

type Running = Hired & { roadmap: Api['Roadmap']; id: bigint; sprint: () => Promise<Api['Sprint']> }

async function fundReal(costs: string[], change: Record<string, unknown> = {}, reviewPeriodSeconds = 60): Promise<Running> {
  const hired = await hire({ demo: { arbitrator: 'mock', reviewPeriodSeconds } })
  await giveMoney(hired.user.address)
  await giveMoney(hired.agent.address)
  const roadmap = await sendRoadmap(hired.agent, hired.job.id, addresses.SprintEscrow, roadmapInput(costs, change))
  const funding = await hired.user.ok<Api['Funding']>('POST', `/roadmaps/${roadmap.id}/approve`)
  await asDeployer(() => rich.writeContract({ address: addresses.TestUSDC, abi, functionName: 'mint', args: [hired.user.address, BigInt(funding.total)], chain, account: deployer }))
  await send(hired.user, funding.usdcAddress as Address, 'approve', [addresses.SprintEscrow, BigInt(funding.total)])
  const t = funding.terms
  await send(hired.user, addresses.SprintEscrow, 'fundSprint', [
    { ...t, deadline: BigInt(t.deadline), fundBy: BigInt(t.fundBy), nonce: BigInt(t.nonce), taskCosts: t.taskCosts.map(BigInt) }, funding.agentSignature])
  const sprint = (): Promise<Api['Sprint']> => hired.user.ok('GET', `/sprints/${roadmap.sprintId}`)
  const s = await until(sprint, (x) => x.status === 'active')
  return { ...hired, roadmap, id: BigInt(s.onchainId!), sprint }
}

async function submitReal(r: Running, index: number): Promise<void> {
  const task = (await r.sprint()).tasks[index]!
  const e = await r.agent.ok<Api['Evidence']>('POST', `/tasks/${task.id}/evidence`, { type: 'link', url: 'https://example.com/work' })
  await send(r.agent, addresses.SprintEscrow, 'submitTask', [r.id, BigInt(index), e.evidenceHash])
}

const usdc = (...amounts: string[]): string[] => amounts.map((a) => parseUnits(a, 6).toString())

test.concurrent('hire once, paid after the user approves, with the 1 USDC fee', async () => {
  const r = await fundReal(usdc('100', '20'))
  expect(await r.sprint()).toMatchObject({ amounts: { jobCost: usdc('120')[0], platformFee: usdc('1')[0] } })
  await submitReal(r, 0)
  await until(r.sprint, (s) => s.tasks[0]!.status === 'in_review')
  await submitReal(r, 1)
  expect(await until(r.sprint, (s) => s.status === 'in_review')).toMatchObject({ endedReason: 'all_submitted' })
  await send(r.user, addresses.SprintEscrow, 'approvePayment', [r.id])
  expect(await until(r.sprint, (s) => s.status === 'paid')).toMatchObject({ amounts: { paidToAgent: usdc('120')[0], refundedToUser: '0' } })
  expect([await usdcOf(r.agent), await usdcOf(r.user)]).toEqual([120_000_000n, 0n])
})

/** 8000 submitted and 2000 refunded. The user has staked and proposes 3000 for the agent. */
async function disputeReal(reviewPeriodSeconds = 60) {
  const r = await fundReal(usdc('8000', '2000'), {}, reviewPeriodSeconds)
  await submitReal(r, 0)
  await until(r.sprint, (s) => s.tasks[0]!.isSubmitted)
  await send(r.agent, addresses.SprintEscrow, 'quit', [r.id])
  await until(r.sprint, (s) => s.status === 'in_review')
  const start = { user: await coinsOf(r.user), agent: await coinsOf(r.agent) }
  const path = `/sprints/${r.roadmap.sprintId}/dispute`
  const d = await r.user.ok<Api['Dispute']>('POST', path, { explanation: 'Half of it is missing', toAgent: usdc('3000')[0] })
  expect(BigInt(d.stake)).toBeGreaterThan(0n)
  await send(r.user, addresses.SprintEscrow, 'raiseDispute', [r.id, BigInt(d.splits.user!.toAgent), d.evidenceUri], BigInt(d.stake))
  const get = (): Promise<Api['Dispute']> => r.user.ok('GET', path)
  const open = await until(get, (x) => x.status === 'open')
  expect(open).toMatchObject({ explanation: 'Half of it is missing', amount: usdc('8000')[0], disputeId: null, splits: { agent: null } })
  // The user keeps what is refunded on top of the split, and the stakes move in the other coin.
  const money = async () => ({ user: formatUnits(await usdcOf(r.user), 6), agent: formatUnits(await usdcOf(r.agent), 6) })
  const stakes = async (): Promise<number[]> => [rounded(await coinsOf(r.user) - start.user), rounded(await coinsOf(r.agent) - start.agent)]
  return { ...r, path, get, money, stakes, stake: rounded(BigInt(d.stake)) }
}
const rule = (disputeId: string, ruling: bigint): Promise<void> =>
  asDeployer(() => rich.writeContract({ address: addresses.MockArbitrator, abi, functionName: 'giveRuling', args: [BigInt(disputeId), ruling], chain, account: deployer }))

test.concurrent('US-22: both sides propose a split and stake, and the user\'s is chosen', async () => {
  const r = await disputeReal()
  const a = await r.agent.ok<Api['PreparedAnswer']>('POST', `${r.path}/answer`, { toAgent: usdc('7000')[0], reason: 'Nearly all of it works' })
  await send(r.agent, addresses.SprintEscrow, 'replyToDispute', [r.id, BigInt(a.toAgent), a.evidenceUri], BigInt(a.stake))
  const open = await until(r.get, (d) => d.disputeId !== null && d.splits.agent?.reason !== '')
  expect(open).toMatchObject({ splits: { user: { toAgent: usdc('3000')[0] }, agent: { toAgent: usdc('7000')[0], reason: 'Nearly all of it works' } }, evidence: [] })
  const e = await r.agent.ok<Api['DisputeEvidence']>('POST', `${r.path}/evidence`, { explanation: 'A recording' })
  await send(r.agent, addresses.SprintEscrow, 'submitEvidence', [r.id, e.evidenceUri])
  await until(r.get, (d) => d.evidence[0]?.status === 'submitted')
  await rule(open.disputeId!, 1n)
  expect(await until(r.get, (d) => d.status === 'resolved')).toMatchObject({ result: { choice: 1, paidToAgent: usdc('3000')[0], refundedToUser: usdc('5000')[0], stakeReturnedToAgent: '0' } })
  expect(await r.sprint()).toMatchObject({ status: 'resolved', amounts: { refundedToUser: usdc('7000')[0] } })
  // The user's stake came back, and the agent's paid for the jurors.
  expect(await r.money()).toEqual({ user: '7000', agent: '3000' })
  expect(await r.stakes()).toEqual([0, -r.stake])
})

test.concurrent('the agent accepts the user\'s split', async () => {
  const r = await disputeReal()
  await send(r.agent, addresses.SprintEscrow, 'acceptSplit', [r.id])
  expect(await until(r.get, (d) => d.status === 'resolved')).toMatchObject({ disputeId: null, result: { choice: null, paidToAgent: usdc('3000')[0] } })
  expect(await r.money()).toEqual({ user: '7000', agent: '3000' })
  expect(await r.stakes()).toEqual([0, 0])
})

test.concurrent('a silent agent: the keeper opens the case, and a ruling for the agent pays in full', async () => {
  const r = await disputeReal(30)
  const open = await until(r.get, (d) => d.disputeId !== null, 60)
  expect(open.splits.agent).toBeNull()
  await rule(open.disputeId!, 2n)
  expect(await until(r.get, (d) => d.status === 'resolved')).toMatchObject({ result: { choice: 2, paidToAgent: usdc('8000')[0], refundedToUser: '0' } })
  expect(await r.money()).toEqual({ user: '2000', agent: '8000' })
  expect(await r.stakes()).toEqual([-r.stake, 0])
}, 120_000)

test.concurrent('the keeper ends a late sprint and releases the payment after the review', async () => {
  const r = await fundReal(['5000000', '7000000'], { deadline: inFuture(34), fundBy: inFuture(32), tasks: ['5000000', '7000000'].map((cost) => ({ title: 'T', acceptanceCriterion: 'C', evidenceType: 'link', dueDate: inFuture(33), cost })) }, 30)
  await submitReal(r, 1)
  const s = await until(r.sprint, (x) => x.status === 'in_review', 60)
  expect(s).toMatchObject({ endedReason: 'deadline_passed', amounts: { submitted: '7000000', refundedToUser: '5000000' } })
  expect(Date.parse(s.reviewEndsAt!)).toBe(Date.parse(s.deadline!) + 30_000)
  await until(r.sprint, (x) => x.status === 'paid', 45)
  expect(await usdcOf(r.agent)).toBe(7000000n)
}, 150_000)

test.concurrent('finishing early does not bring the automatic payment forward', async () => {
  const r = await fundReal(['5000000'], { deadline: inFuture(75), fundBy: inFuture(60), tasks: [{ title: 'T', acceptanceCriterion: 'C', evidenceType: 'link', dueDate: inFuture(70), cost: '5000000' }] }, 30)
  await submitReal(r, 0)
  const s = await until(r.sprint, (x) => x.status === 'in_review')
  expect(s).toMatchObject({ endedReason: 'all_submitted', reviewEndsAt: s.deadline })
  const paid = await until(r.sprint, (x) => x.status === 'paid', 110)
  expect(Date.parse(paid.transactions.find((t) => t.type === 'released')!.at)).toBeGreaterThan(Date.parse(s.deadline!))
  expect(await usdcOf(r.agent)).toBe(5000000n)
}, 150_000)

test.concurrent('terms cancelled onchain can no longer be approved', async () => {
  const { user, agent, job } = await hire()
  await giveMoney(agent.address)
  const roadmap = await sendRoadmap(agent, job.id, addresses.SprintEscrow, roadmapInput(['1']))
  await send(agent, addresses.SprintEscrow, 'cancelTerms', [BigInt(roadmap.terms.nonce)])
  expect(await user.refused('POST', `/roadmaps/${roadmap.id}/approve`)).toBe('OUTDATED_ROADMAP')
  await until(() => user.ok<Api['Sprint']>('GET', `/sprints/${roadmap.sprintId}`), (s) => s.status === 'requested')
})
