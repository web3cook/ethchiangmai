// Runs inside the backend container. Uses the real API and the real contracts on the local copy of Gnosis, with new
// wallets each time. Started by check.sh.
import { createPublicClient, createWalletClient, http, parseAbi, parseEther } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { sprintTermsTypes } from '/app/src/chain/abi.ts'
import { config } from '/app/src/config.ts'

const [step, saved] = process.argv.slice(2)
const API = 'http://127.0.0.1:3001/api/v1'
const { escrow, usdc } = config.deployment
const mock = process.env.MOCK_ADDRESS
const chain = { id: config.chainId, name: 'Local copy of Gnosis', nativeCurrency: { name: 'xDAI', symbol: 'xDAI', decimals: 18 }, rpcUrls: { default: { http: [config.rpcUrl] } } }
const client = createPublicClient({ chain, transport: http(), pollingInterval: 500 })
const extra = parseAbi([
  'function mint(address to, uint256 amount)', 'function approve(address spender, uint256 amount) returns (bool)',
  'function balanceOf(address) view returns (uint256)', 'function giveRuling(uint256 disputeId, uint256 ruling)', 'function owner() view returns (address)',
])

const escrowAbi = parseAbi([
  'function fundSprint((address user, address agent, uint8 hiringType, uint8 arbitrator, uint64 deadline, uint64 fundBy, uint32 reviewPeriod, bytes32 roadmapHash, uint256 nonce, uint256[] taskCosts) terms, bytes agentSignature) returns (uint256)',
  'function submitTask(uint256 sprintId, uint256 taskIndex, bytes32 evidenceHash)', 'function approvePayment(uint256 sprintId)', 'function release(uint256 sprintId)',
  'function raiseDispute(uint256 sprintId, uint256 userSplit, string evidenceUri) payable',
  'function replyToDispute(uint256 sprintId, uint256 agentSplit, string evidenceUri) payable returns (uint256)',
])

const check = (ok, text) => { if (!ok) throw new Error(`FAILED: ${text}`); console.error(`  ok: ${text}`) }
const later = (seconds) => new Date(Date.now() + seconds * 1000).toISOString()
async function call(token, method, path, body) {
  const res = await fetch(API + path, {
    method, headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body && { 'content-type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }),
  })
  const json = await res.json()
  if (!res.ok) throw new Error(`${method} ${path} gave ${res.status}: ${JSON.stringify(json)}`)
  return json
}
async function until(get, done, what, seconds = 40) {
  const end = Date.now() + seconds * 1000
  for (;;) {
    const value = await get()
    if (done(value)) return value
    if (Date.now() > end) throw new Error(`FAILED: waited too long for ${what}. Last answer: ${JSON.stringify(value)}`)
    await new Promise((r) => setTimeout(r, 500))
  }
}
async function mined(hash) {
  if ((await client.waitForTransactionReceipt({ hash })).status !== 'success') throw new Error(`FAILED: transaction ${hash}`)
}
async function person() {
  const account = privateKeyToAccount(generatePrivateKey())
  await client.request({ method: 'anvil_setBalance', params: [account.address, `0x${parseEther('10').toString(16)}`] })
  const { message } = await call('', 'POST', '/auth/nonce', { address: account.address })
  const { token } = await call('', 'POST', '/auth/verify', { message, signature: await account.signMessage({ message }) })
  const wallet = createWalletClient({ chain, transport: http(), account })
  const send = async (address, abi, functionName, args, value) => mined(await wallet.writeContract({ address, abi, functionName, args, value }))
  return { address: account.address, account, token, send, api: (...args) => call(token, ...args) }
}
const balance = (who) => client.readContract({ address: usdc, abi: extra, functionName: 'balanceOf', args: [who] })

/** Hires for 120 test USDC, pays into the escrow and submits the only task. `end` and `review` are in seconds. */
async function work(arbitrator, end = 3600, review = 300) {
  const [user, agent] = await Promise.all([person(), person()])
  const offer = { name: 'Docker check', kind: 'ai_agent', description: 'Made by docker/check.sh', services: ['coding'], guidePrices: { one_time: '120000000', retainer: '120000000' }, visible: true }
  const listing = await agent.api('POST', '/listings', offer)
  const job = await user.api('POST', '/jobs', { listingId: listing.id, hiringType: 'one_time', title: 'Docker check', description: 'Made by docker/check.sh', wantedBy: later(86400), demo: { arbitrator, reviewPeriodSeconds: review } })
  await agent.api('PUT', `/listings/${listing.id}`, { ...offer, visible: false }) // keeps the marketplace tidy
  const draft = await agent.api('POST', `/jobs/${job.id}/roadmaps`, {
    goal: 'A page', goalCheck: 'It opens', deadline: later(end), fundBy: later(end / 2),
    tasks: [{ title: 'Page', acceptanceCriterion: 'It opens', evidenceType: 'link', dueDate: later(end * 0.8), cost: '120000000' }],
  })
  const t = draft.terms
  const terms = { ...t, deadline: BigInt(t.deadline), fundBy: BigInt(t.fundBy), nonce: BigInt(t.nonce), taskCosts: t.taskCosts.map(BigInt) }
  const signature = await agent.account.signTypedData({ domain: { name: 'SprintEscrow', version: '1', chainId: chain.id, verifyingContract: escrow }, types: sprintTermsTypes, primaryType: 'SprintTerms', message: terms })
  const roadmap = await agent.api('POST', `/roadmaps/${draft.id}/signature`, { signature })
  const funding = await user.api('POST', `/roadmaps/${roadmap.id}/approve`)
  await user.send(usdc, extra, 'mint', [user.address, BigInt(funding.total)])
  await user.send(usdc, extra, 'approve', [escrow, BigInt(funding.total)])
  await user.send(escrow, escrowAbi, 'fundSprint', [terms, funding.agentSignature])
  const path = `/sprints/${roadmap.sprintId}`
  const sprint = () => user.api('GET', path)
  const { onchainId, tasks } = await until(sprint, (s) => s.status === 'active', 'the payment')
  const evidence = await agent.api('POST', `/tasks/${tasks[0].id}/evidence`, { type: 'link', url: 'https://example.com/work' })
  await agent.send(escrow, escrowAbi, 'submitTask', [BigInt(onchainId), 0n, evidence.evidenceHash])
  await until(sprint, (s) => s.status === 'in_review', 'the review to start')
  return { user, agent, sprint, path, id: BigInt(onchainId) }
}

/** The user offers 40 of 120, and the agent asks for 100. */
async function dispute(arbitrator) {
  const w = await work(arbitrator)
  const d = await w.user.api('POST', `${w.path}/dispute`, { explanation: 'Half is missing', toAgent: '40000000' })
  await w.user.send(escrow, escrowAbi, 'raiseDispute', [w.id, BigInt(d.splits.user.toAgent), d.evidenceUri], BigInt(d.stake))
  await until(() => w.user.api('GET', `${w.path}/dispute`), (x) => x.status === 'open', 'the dispute')
  const a = await w.agent.api('POST', `${w.path}/dispute/answer`, { toAgent: '100000000', reason: 'Nearly all of it works' })
  await w.agent.send(escrow, escrowAbi, 'replyToDispute', [w.id, BigInt(a.toAgent), a.evidenceUri], BigInt(a.stake))
  const open = await until(() => w.user.api('GET', `${w.path}/dispute`), (x) => x.disputeId !== null, 'the case')
  return { ...w, stake: BigInt(d.stake), evidenceUri: d.evidenceUri, open }
}

async function paidJob() {
  const w = await work('mock')
  await w.user.send(escrow, escrowAbi, 'approvePayment', [w.id])
  await until(w.sprint, (s) => s.status === 'paid', 'the payout')
  check(await balance(w.agent.address) === 120_000_000n, 'a job is hired, paid into escrow, submitted, approved and paid out, long before its end date')
}
/** Finished early and never approved. The agent is paid by itself, but not before the job's end date. */
async function automaticPayment() {
  const w = await work('mock', 75, 30)
  const s = await w.sprint()
  check(s.reviewEndsAt === s.deadline, 'after an early finish, the review lasts until the end date')
  // The normal review period would be over here.
  await new Promise((r) => setTimeout(r, 40_000))
  const early = await client.simulateContract({ address: escrow, abi: escrowAbi, functionName: 'release', args: [w.id], account: w.agent.account }).then(() => true, () => false)
  check(!early && (await w.sprint()).status === 'in_review' && await balance(w.agent.address) === 0n, 'the agent is not paid by itself before the end date')
  await until(w.sprint, (x) => x.status === 'paid', 'the automatic payment', 60)
  check(Date.now() >= Date.parse(s.deadline) && await balance(w.agent.address) === 120_000_000n, 'the agent is paid by itself after the end date')
}
/** When the review period ends after the end date, it counts in full. */
async function lateFinish() {
  const s = await (await work('mock', 60, 300)).sprint()
  check(Date.parse(s.reviewEndsAt) > Date.parse(s.deadline) + 200_000, 'after a late finish, the user still gets the full review period')
}
async function mockDispute() {
  const w = await dispute('mock')
  const owner = await client.readContract({ address: mock, abi: extra, functionName: 'owner' })
  const asOwner = createWalletClient({ chain, transport: http(), account: owner })
  await mined(await asOwner.writeContract({ address: mock, abi: extra, functionName: 'giveRuling', args: [BigInt(w.open.disputeId), 1n] }))
  await until(() => w.user.api('GET', `${w.path}/dispute`), (x) => x.status === 'resolved', 'the mock ruling')
  check(await balance(w.agent.address) === 40_000_000n && await balance(w.user.address) === 80_000_000n, "a mock ruling pays out the user's split")
}
async function klerosDispute() {
  const w = await dispute('kleros')
  check(w.stake === parseEther('0.75'), 'the stake is the real 0.75 xDAI juror fee')
  check((await fetch(`http://stand-ins:3002${w.evidenceUri}`)).ok, 'the evidence is on the local IPFS stand-in')
  console.log(JSON.stringify({ caseId: w.open.disputeId, path: w.path, token: w.user.token, user: w.user.address, agent: w.agent.address }))
}

if (step === 'open') {
  check(await client.getChainId() === config.chainId && config.chainId !== 100, `this is the local copy, chain ID ${config.chainId}`)
  await Promise.all([paidJob(), automaticPayment(), lateFinish(), mockDispute(), klerosDispute()])
} else {
  const s = JSON.parse(saved)
  const d = await until(() => call(s.token, 'GET', `${s.path}/dispute`), (x) => x.status === 'resolved', 'the simulated Kleros ruling')
  check(d.result.choice === 2 && await balance(s.agent) === 100_000_000n && await balance(s.user) === 20_000_000n, "a simulated ruling through the copied Kleros contract pays out the agent's split")
}
process.exit(0)
