import { createHmac } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Hex } from 'viem'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { runKeeper } from '../src/chain/keeper.js'
import { config } from '../src/config.js'
import { pool } from '../src/db/pool.js'
import { refreshKlerosDisputes } from '../src/disputes.js'
import { checkMerges, createOnGitHub, syncIssues } from '../src/github/worker.js'
import { sendDeadlineNotices } from '../src/notices.js'
import { services } from '../src/services.js'
import type { Api } from '../src/types.js'
import { deliverWebhooks } from '../src/webhooks.js'
import { type FakeChain, type FakeGitHub, FakeIpfs, hire, hireAndFund, Person, roadmapInput, sendRoadmap, start, submit, useFakes } from './helpers.js'

let stop: () => Promise<void>
let chain: FakeChain
let github: FakeGitHub
beforeAll(async () => { stop = await start() })
afterAll(() => stop())
beforeEach(async () => {
  await pool.query('TRUNCATE chain_cursor, chain_logs; UPDATE sprints SET escrow_address = NULL')
  ;({ chain, github } = useFakes())
})

const soon = (): bigint => BigInt(Math.floor(Date.now() / 1000) + 60)

test('US-06, US-09, US-16, US-18, US-19: fund, work, submit, review, pay', async () => {
  const h = await hireAndFund(chain, 1n, ['60000000', '40000000'])
  let s = await h.sprint()
  expect(s).toMatchObject({ status: 'active', onchainId: '1', issuesStatus: 'failed', amounts: { jobCost: '100000000', platformFee: '0', submitted: '0' } })
  expect(s.tasks.map((t) => [t.title, t.status, t.assignee])).toEqual([['Task 0', 'todo', h.agent.address], ['Task 1', 'todo', h.agent.address]])
  expect(s.transactions[0]).toMatchObject({ type: 'funded' })
  expect(await h.user.refused('POST', `/jobs/${h.job.id}/cancel`)).toBe('WRONG_STATUS')
  expect(await h.agent.refused('POST', `/jobs/${h.job.id}/roadmaps`, roadmapInput(['1']))).toBe('WRONG_STATUS')

  const [t0, t1] = s.tasks as [Api['Task'], Api['Task']]
  expect(await h.user.refused('PATCH', `/tasks/${t0.id}`, { status: 'in_progress' })).toBe('NOT_ALLOWED')
  await h.agent.ok('PATCH', `/tasks/${t0.id}`, { status: 'in_progress' })
  expect(await h.agent.refused('PATCH', `/tasks/${t0.id}`, { status: 'in_review' })).toBe('INVALID_INPUT')
  expect(await h.agent.refused('PATCH', `/tasks/${t0.id}`, { status: 'done' })).toBe('NOT_ALLOWED')
  expect(await h.agent.refused('PATCH', `/tasks/${t0.id}`, { title: 'Easier' })).toBe('INVALID_INPUT')
  expect(await h.user.refused('PATCH', `/tasks/${t0.id}`, { status: 'done' })).toBe('WRONG_STATUS')
  expect(await h.user.refused('POST', `/tasks/${t0.id}/evidence`, { type: 'link', url: 'https://a.b' })).toBe('NOT_ALLOWED')
  expect(await h.agent.refused('POST', `/tasks/${t0.id}/evidence`, { type: 'link', url: 'javascript:alert(1)' })).toBe('INVALID_INPUT')
  expect(await h.agent.refused('POST', `/tasks/${t0.id}/evidence`, { type: 'pull_request', pullRequestUrl: 'https://github.com/a/b/pull/1', commit: '3'.repeat(40), testResult: 'ok' })).toBe('INVALID_INPUT')

  await submit(chain, 1n, h.agent, t0)
  let task = await h.user.ok<Api['Task']>('GET', `/tasks/${t0.id}`)
  expect(task).toMatchObject({ status: 'in_review', isSubmitted: true, evidence: { isSubmitted: true } })

  // Rework keeps the task submitted. New evidence brings it back to review.
  expect(await h.agent.refused('POST', `/tasks/${t0.id}/rework`, { comment: 'x' })).toBe('NOT_ALLOWED')
  expect(await h.user.ok('POST', `/tasks/${t0.id}/rework`, { comment: 'Please fix' })).toMatchObject({ status: 'in_progress', isSubmitted: true })
  await submit(chain, 1n, h.agent, t0)
  await h.user.ok('PATCH', `/tasks/${t0.id}`, { status: 'done' })
  await h.user.ok('PATCH', `/tasks/${t1.id}`, { assignee: h.user.address.toLowerCase() })
  expect(await h.user.refused('PATCH', `/tasks/${t1.id}`, { assignee: new Person().address })).toBe('INVALID_INPUT')
  task = await h.user.ok<Api['Task']>('GET', `/tasks/${t0.id}`)
  expect(task.history.map((x) => [x.from, x.to, x.by, x.comment])).toEqual([
    ['todo', 'in_progress', h.agent.address, null], ['in_progress', 'in_review', h.agent.address, null], ['in_review', 'in_progress', h.user.address, 'Please fix'],
    ['in_progress', 'in_review', h.agent.address, null], ['in_review', 'done', h.user.address, null],
  ])
  await expect(pool.query(`UPDATE task_history SET comment = 'changed' WHERE task_id = $1`, [t0.id])).rejects.toThrow(/cannot be changed/)
  await expect(pool.query('DELETE FROM task_history WHERE task_id = $1', [t0.id])).rejects.toThrow(/cannot be changed/)

  const reviewEndsAt = soon()
  await chain.emit(['SprintEnded', { sprintId: 1n, reason: 2, submittedAmount: 60000000n, refundedAmount: 40000000n, reviewEndsAt }])
  s = await h.sprint()
  expect(s).toMatchObject({ status: 'in_review', endedReason: 'agent_quit', reviewEndsAt: new Date(Number(reviewEndsAt) * 1000).toISOString(), amounts: { submitted: '60000000', refundedToUser: '40000000' } })
  expect(await h.agent.refused('POST', `/tasks/${t0.id}/evidence`, { type: 'link', url: 'https://a.b' })).toBe('WRONG_STATUS')
  expect(await h.user.refused('POST', `/tasks/${t0.id}/rework`, { comment: 'late' })).toBe('WRONG_STATUS')

  await chain.emit(['PaymentReleased', { sprintId: 1n, agent: h.agent.address, amount: 60000000n, approvedByUser: true }])
  s = await h.sprint()
  expect(s).toMatchObject({ status: 'paid', amounts: { paidToAgent: '60000000', refundedToUser: '40000000' } })
  expect(s.transactions.map((t) => t.type)).toEqual(['funded', 'task_submitted', 'task_submitted', 'ended', 'released'])
  expect(await h.user.ok('GET', `/jobs/${h.job.id}`)).toMatchObject({ status: 'closed', closedReason: 'completed' })
  expect(await h.user.events()).toEqual(expect.arrayContaining(['sprint.funded', 'task.submitted', 'sprint.review_started', 'sprint.paid']))
  expect(await h.agent.events()).toEqual(expect.arrayContaining(['task.rework_requested', 'task.done', 'sprint.paid']))
})

test('reading the same events twice changes nothing', async () => {
  const h = await hireAndFund(chain, 1n, ['5', '5'])
  await submit(chain, 1n, h.agent, (await h.sprint()).tasks[0]!)
  const [before, events] = [await h.sprint(), await h.user.events()]
  await pool.query('TRUNCATE chain_cursor')
  await chain.reader.sync()
  expect(await h.sprint()).toEqual(before)
  expect(await h.user.events()).toEqual(events)
})

test('the reader stops at an event that fails and applies it later', async () => {
  const h = await hireAndFund(chain, 1n, ['5'])
  const e = await h.agent.ok<Api['Evidence']>('POST', `/tasks/${(await h.sprint()).tasks[0]!.id}/evidence`, { type: 'link', url: 'https://a.b' })
  await pool.query('ALTER TABLE transactions RENAME TO gone')
  await expect(chain.emit(['TaskSubmitted', { sprintId: 1n, taskIndex: 0n, evidenceHash: e.evidenceHash as Hex }])).rejects.toThrow()
  await expect(chain.emit(['SprintEnded', { sprintId: 1n, reason: 0, submittedAmount: 5n, refundedAmount: 0n, reviewEndsAt: soon() }])).rejects.toThrow()
  await pool.query('ALTER TABLE gone RENAME TO transactions')
  expect((await h.sprint()).status).toBe('active')
  await chain.reader.sync()
  expect(await h.sprint()).toMatchObject({ status: 'in_review', tasks: [{ status: 'in_review' }] })
})

test('a sprint funded by strangers with a copied roadmap hash is ignored', async () => {
  const { user, agent, job } = await hire()
  const roadmap = await sendRoadmap(agent, job.id, chain.escrow, roadmapInput(['5']))
  await chain.fund(7n, roadmap, { user: new Person().address })
  await chain.fund(8n, roadmap, { facts: { reviewPeriod: 1 } })
  await chain.fund(9n, roadmap, { facts: { arbitrator: 'unknown' } })
  expect(await user.ok('GET', `/sprints/${roadmap.sprintId}`)).toMatchObject({ status: 'roadmap_sent', onchainId: null, tasks: [] })
})

test('the contract wins when a payment crosses with a cancellation or a new version', async () => {
  const { user, agent, job } = await hire()
  const v1 = await sendRoadmap(agent, job.id, chain.escrow, roadmapInput(['5']))
  const v2 = await sendRoadmap(agent, job.id, chain.escrow, roadmapInput(['6']))
  await user.ok('POST', `/jobs/${job.id}/cancel`)
  await chain.fund(1n, v1)
  await chain.fund(2n, v2)
  const now = await user.ok<Api['Job']>('GET', `/jobs/${job.id}`)
  expect(now).toMatchObject({ status: 'open', closedReason: null, sprints: [{ number: 1, status: 'active' }, { number: 2, status: 'active' }] })
  expect((await user.ok<Api['Sprint']>('GET', `/sprints/${now.sprints[1]!.id}`)).amounts.jobCost).toBe('6')
})

test('US-14: cancelled terms take the roadmap back', async () => {
  const { user, agent, job } = await hire()
  const r = await sendRoadmap(agent, job.id, chain.escrow, roadmapInput(['5']))
  await user.ok('POST', `/roadmaps/${r.id}/approve`)
  await chain.emit(['TermsCancelled', { agent: agent.address, nonce: BigInt(r.terms.nonce) }])
  expect(await user.ok('GET', `/sprints/${r.sprintId}`)).toMatchObject({ status: 'requested', roadmapId: null })
  expect(await user.ok('GET', `/roadmaps/${r.id}`)).toMatchObject({ status: 'replaced' })
  expect(await user.refused('POST', `/roadmaps/${r.id}/approve`)).toBe('OUTDATED_ROADMAP')
  expect(await user.events()).toContain('roadmap.cancelled')
})

test('US-12: nothing submitted means a full refund', async () => {
  const h = await hireAndFund(chain, 1n, ['5', '6'])
  await chain.emit(['SprintEnded', { sprintId: 1n, reason: 1, submittedAmount: 0n, refundedAmount: 11n, reviewEndsAt: 0n }], ['SprintRefunded', { sprintId: 1n, amount: 11n }])
  expect(await h.sprint()).toMatchObject({ status: 'refunded', endedReason: 'deadline_passed', reviewEndsAt: null, amounts: { refundedToUser: '11', paidToAgent: '0' } })
  expect(await h.user.events()).not.toContain('sprint.review_started')
})

test('a submission with evidence we do not know is not shown as in review', async () => {
  const h = await hireAndFund(chain, 1n, ['5'])
  await chain.emit(['TaskSubmitted', { sprintId: 1n, taskIndex: 0n, evidenceHash: `0x${'9'.repeat(64)}` }])
  expect((await h.sprint()).tasks[0]).toMatchObject({ status: 'todo', isSubmitted: true, evidence: null })
})

/** A sprint in review with 80 of 100 submitted. */
async function inReview(jobChange?: Record<string, unknown>) {
  const h = await hireAndFund(chain, 1n, ['80000000', '20000000'], jobChange)
  await submit(chain, 1n, h.agent, (await h.sprint()).tasks[0]!)
  await chain.emit(['SprintEnded', { sprintId: 1n, reason: 1, submittedAmount: 80000000n, refundedAmount: 20000000n, reviewEndsAt: soon() }])
  return { ...h, path: `/sprints/${h.roadmap.sprintId}/dispute` }
}
const STAKE = 750_000_000_000_000_000n
const ARBITRATOR = new Person().address
const raised = (evidenceUri: string, userSplit = 30000000n, replyEndsAt = soon()): Parameters<FakeChain['emit']>[0] =>
  ['DisputeRaised', { sprintId: 1n, arbitrator: ARBITRATOR, amount: 80000000n, userSplit, userStake: STAKE, replyEndsAt, evidenceUri }]
const opened = (disputeId: bigint, agentReplied: boolean, agentSplit = 80000000n): Parameters<FakeChain['emit']>[0] =>
  ['CaseOpened', { sprintId: 1n, arbitrator: ARBITRATOR, disputeId, userSplit: 30000000n, agentSplit, jurorFee: STAKE, agentReplied }]
const evidence = (party: Person, uri: string): Parameters<FakeChain['emit']>[0] =>
  ['Evidence', { _arbitrator: ARBITRATOR, _evidenceGroupID: 1n, _party: party.address, _evidence: uri }]
const read = (url: string): Promise<Record<string, unknown>> => new Person().ok('GET', new URL(url).pathname.replace('/api/v1', ''))

test('US-10, US-20, US-22: a mock dispute where both sides propose a split', async () => {
  const h = await hireAndFund(chain, 1n, ['80000000', '20000000'])
  await submit(chain, 1n, h.agent, (await h.sprint()).tasks[0]!)
  const path = `/sprints/${h.roadmap.sprintId}/dispute`
  const ask = { explanation: 'It does not open', toAgent: '30000000' }
  expect(await h.user.refused('POST', path, ask)).toBe('WRONG_STATUS')
  await chain.emit(['SprintEnded', { sprintId: 1n, reason: 1, submittedAmount: 80000000n, refundedAmount: 20000000n, reviewEndsAt: soon() }])
  expect(await h.agent.refused('POST', path, ask)).toBe('NOT_ALLOWED')
  for (const toAgent of ['80000000', '90000000', '-1', '1.5']) expect(await h.user.refused('POST', path, { ...ask, toAgent })).toBe('INVALID_INPUT')
  expect(await h.user.refused('POST', path, { explanation: 'No split' })).toBe('INVALID_INPUT')
  await h.user.ok('POST', `/conversations/${h.job.conversationId}/messages`, { text: 'private words' })

  const first = await h.user.ok<Api['Dispute']>('POST', path, ask)
  expect(first).toMatchObject({
    status: 'prepared', arbitrator: 'mock', amount: '80000000', arbitrationFee: STAKE.toString(), stake: STAKE.toString(), answerBy: null, disputeId: null, klerosUrl: null,
    splits: { user: { toAgent: '30000000', reason: 'It does not open' }, agent: null }, packageUrl: first.evidenceUri,
  })
  await h.user.ok('POST', path, { explanation: 'Second thoughts', toAgent: '0' })
  expect(await h.agent.refused('GET', path)).toBe('NOT_FOUND')
  expect(await h.agent.refused('POST', `${path}/answer`, { toAgent: '70000000', reason: 'x' })).toBe('WRONG_STATUS')
  const shown = await read(first.evidenceUri)
  expect(shown).toMatchObject({ name: 'The user\'s side', fileTypeExtension: 'json' })
  expect(shown['description']).toContain('sprint 1 on the escrow contract')
  const file = await read(shown['fileURI'] as string)
  expect(file).toMatchObject({ splits: { user: { toAgent: '30000000' }, agent: null }, goal: 'A working page', roadmap: { hash: h.roadmap.roadmapHash } })
  expect(JSON.stringify([shown, file])).not.toContain('private words')

  // The user staked with the first file, so that explanation and split count.
  await chain.emit(raised(first.evidenceUri))
  const open = await h.agent.ok<Api['Dispute']>('GET', path)
  expect(open).toMatchObject({ status: 'open', disputeId: null, explanation: 'It does not open', stage: null, splits: { user: { toAgent: '30000000' }, agent: null } })
  expect(Date.parse(open.answerBy!)).toBeGreaterThan(Date.now())
  expect(await h.user.refused('POST', path, ask)).toBe('WRONG_STATUS')
  expect(await h.user.refused('POST', `${path}/evidence`, { explanation: 'early' })).toBe('WRONG_STATUS')

  expect(await h.user.refused('POST', `${path}/answer`, { toAgent: '70000000', reason: 'x' })).toBe('NOT_ALLOWED')
  for (const toAgent of ['30000000', '80000001']) expect(await h.agent.refused('POST', `${path}/answer`, { toAgent, reason: 'x' })).toBe('INVALID_INPUT')
  const answer = await h.agent.ok<Api['PreparedAnswer']>('POST', `${path}/answer`, { toAgent: '70000000', reason: 'It opens here' })
  expect(answer).toMatchObject({ toAgent: '70000000', stake: STAKE.toString() })
  expect((await h.user.ok<Api['Dispute']>('GET', path)).splits.agent).toBeNull()
  await chain.emit(opened(0n, true, 70000000n), evidence(h.user, first.evidenceUri), evidence(h.agent, answer.evidenceUri))
  // Case number 0 is a real one.
  expect(await h.user.ok('GET', path)).toMatchObject({ status: 'open', disputeId: '0', splits: { agent: { toAgent: '70000000', reason: 'It opens here' } }, evidence: [] })
  expect(await h.user.events()).toContain('dispute.case_opened')
  expect(await h.agent.refused('POST', `${path}/answer`, { toAgent: '71000000', reason: 'x' })).toBe('WRONG_STATUS')

  const extra = await h.agent.ok<Api['DisputeEvidence']>('POST', `${path}/evidence`, { explanation: 'A recording', links: ['https://a.b'] })
  expect(extra).toMatchObject({ sender: h.agent.address, status: 'prepared' })
  expect(await h.user.events()).not.toContain('dispute.evidence_added')
  await chain.emit(evidence(h.agent, extra.evidenceUri), evidence(h.user, 'javascript:alert(1)'))
  const now = await h.user.ok<Api['Dispute']>('GET', path)
  expect(now.evidence).toMatchObject([{ status: 'submitted', explanation: 'A recording' }, { status: 'submitted', sender: h.user.address, evidenceUrl: null }])
  expect(await h.user.events()).toContain('dispute.evidence_added')

  await chain.emit(['DisputeResolved', { sprintId: 1n, disputeId: 0n, ruling: 2n, agentAmount: 70000000n, userAmount: 10000000n, agentStakeReturned: STAKE, userStakeReturned: 0n }])
  expect(await h.agent.ok('GET', path)).toMatchObject({
    status: 'resolved', result: { choice: 2, paidToAgent: '70000000', refundedToUser: '10000000', stakeReturnedToAgent: STAKE.toString(), stakeReturnedToUser: '0' },
  })
  expect(await h.sprint()).toMatchObject({ status: 'resolved', amounts: { paidToAgent: '70000000', refundedToUser: '30000000' } })
  expect(await h.agent.refused('POST', `${path}/evidence`, { explanation: 'late' })).toBe('WRONG_STATUS')
})

test('the agent can accept the user\'s split, without a juror', async () => {
  const h = await inReview()
  const d = await h.user.ok<Api['Dispute']>('POST', h.path, { explanation: 'Part is missing', toAgent: '30000000' })
  await chain.emit(raised(d.evidenceUri))
  await chain.emit(['SplitAccepted', { sprintId: 1n, agentAmount: 30000000n, userAmount: 50000000n }])
  expect(await h.user.ok('GET', h.path)).toMatchObject({ status: 'resolved', disputeId: null, result: { choice: null, paidToAgent: '30000000', stakeReturnedToUser: STAKE.toString(), stakeReturnedToAgent: '0' } })
  expect(await h.sprint()).toMatchObject({ status: 'resolved', amounts: { paidToAgent: '30000000', refundedToUser: '70000000' } })
})

test('a silent agent: the keeper opens the case, and the agent\'s side is full payment', async () => {
  const h = await inReview()
  const d = await h.user.ok<Api['Dispute']>('POST', h.path, { explanation: 'Part is missing', toAgent: '30000000' })
  const calls: string[] = []
  const keeper = { escrow: chain.escrow, settle: async (call: string, id: bigint) => { calls.push(`${call} ${id}`); return '0x' as const } }
  await chain.emit(raised(d.evidenceUri))
  await runKeeper(keeper)
  expect(calls).toEqual([])
  await pool.query(`UPDATE disputes SET answer_by = now() - interval '1 second' WHERE sprint_id = $1`, [h.roadmap.sprintId])
  expect(await h.agent.refused('POST', `${h.path}/answer`, { toAgent: '70000000', reason: 'late' })).toBe('DEADLINE_PASSED')
  await runKeeper(keeper)
  expect(calls).toEqual(['openCaseWithoutReply 1'])
  await chain.emit(opened(7n, false), evidence(h.user, d.evidenceUri))
  await runKeeper(keeper)
  expect(calls).toHaveLength(1)
  expect(await h.agent.ok('GET', h.path)).toMatchObject({ disputeId: '7', splits: { agent: null } })
  expect(await h.agent.refused('POST', `${h.path}/evidence`, { explanation: 'x' })).toBe('NOT_ALLOWED')
  await chain.emit(['DisputeResolved', { sprintId: 1n, disputeId: 7n, ruling: 2n, agentAmount: 80000000n, userAmount: 0n, agentStakeReturned: 0n, userStakeReturned: 0n }])
  expect(await h.sprint()).toMatchObject({ amounts: { paidToAgent: '80000000', refundedToUser: '20000000' } })
})

test('Kleros disputes need IPFS, and show the stage and the vote so far', async () => {
  const h = await inReview({ demo: undefined })
  const ask = { explanation: 'Bad', toAgent: '30000000' }
  expect(await h.user.refused('POST', h.path, ask)).toBe('IPFS_UNAVAILABLE')
  const ipfs = new FakeIpfs()
  services.ipfs = ipfs
  ipfs.down = true
  expect(await h.user.refused('POST', h.path, ask)).toBe('IPFS_UNAVAILABLE')
  ipfs.down = false
  const d = await h.user.ok<Api['Dispute']>('POST', h.path, ask)
  expect(d.packageUrl).toBe(`https://cdn.kleros.link${d.evidenceUri}`)
  const shown = ipfs.files.get(d.evidenceUri)!
  expect(ipfs.files.get(shown['fileURI'] as string)).toMatchObject({ chainId: config.chainId, sprintOnchainId: '1' })
  await chain.emit(raised(d.evidenceUri))
  await refreshKlerosDisputes() // no case yet, so nothing to ask Kleros
  // Both sides can also use the contract without this backend.
  await chain.emit(opened(1162n, true, 60000000n), evidence(h.user, d.evidenceUri), evidence(h.agent, '/ipfs/direct'))
  expect(await h.user.ok('GET', h.path)).toMatchObject({ stage: 'evidence', splits: { agent: { toAgent: '60000000', reason: expect.stringContaining('directly') as string } } })
  chain.kleros = { stage: 'vote', currentRuling: 1 }
  await refreshKlerosDisputes()
  expect(await h.user.ok('GET', h.path)).toMatchObject({ stage: 'vote', currentRuling: 1, result: null, klerosUrl: 'https://court.kleros.io/100/cases/1162' })
  expect(await h.agent.refused('POST', `${h.path}/evidence`, { explanation: 'late' })).toBe('WRONG_STATUS')
  await chain.emit(['DisputeResolved', { sprintId: 1n, disputeId: 1162n, ruling: 0n, agentAmount: 40000000n, userAmount: 40000000n, agentStakeReturned: STAKE / 2n, userStakeReturned: STAKE / 2n }])
  expect(await h.user.ok('GET', h.path)).toMatchObject({ stage: 'execution', currentRuling: null, result: { choice: 0 } })
})

test('US-11: next month, and ending a retainer', async () => {
  const h = await hireAndFund(chain, 1n, ['5'], { hiringType: 'retainer', wantedBy: undefined })
  expect(h.roadmap.platformFee).toBe('500000')
  const next = await sendRoadmap(h.agent, h.job.id, chain.escrow, roadmapInput(['7']))
  expect(next.sprintId).not.toBe(h.roadmap.sprintId)
  let job = await h.user.ok<Api['Job']>('POST', `/jobs/${h.job.id}/end`)
  expect(job).toMatchObject({ status: 'closed', closedReason: 'ended_by_user', sprints: [{ status: 'active' }, { status: 'cancelled' }] })
  expect(await h.user.refused('POST', `/roadmaps/${next.id}/approve`)).toBe('WRONG_STATUS')
  expect(await h.agent.refused('POST', `/jobs/${h.job.id}/roadmaps`, roadmapInput(['7']))).toBe('WRONG_STATUS')
  await submit(chain, 1n, h.agent, (await h.sprint()).tasks[0]!)
  await chain.emit(['PaymentReleased', { sprintId: 1n, agent: h.agent.address, amount: 5n, approvedByUser: false }])
  job = await h.user.ok<Api['Job']>('GET', `/jobs/${h.job.id}`)
  expect(job).toMatchObject({ closedReason: 'ended_by_user', sprints: [{ status: 'paid' }, { status: 'cancelled' }] })
})

test('a rejected next month keeps the retainer open', async () => {
  const h = await hireAndFund(chain, 1n, ['5'], { hiringType: 'retainer', wantedBy: undefined })
  const next = await sendRoadmap(h.agent, h.job.id, chain.escrow, roadmapInput(['7']))
  await h.user.ok('POST', `/roadmaps/${next.id}/reject`, { comment: 'No' })
  const again = await sendRoadmap(h.agent, h.job.id, chain.escrow, roadmapInput(['6']))
  expect((await h.user.ok<Api['Job']>('GET', `/jobs/${h.job.id}`))).toMatchObject({ status: 'open', sprints: [{ status: 'active' }, { status: 'cancelled' }, { status: 'roadmap_sent', id: again.sprintId }] })
})

test('US-04, US-07, US-23: repository, files, issues, retry and merges, against a stand-in for GitHub', async () => {
  services.github = github
  const h = await hireAndFund(chain, 1n, ['5', '1500000'], {}, {})
  const upload = (): FormData => { const f = new FormData(); f.append('file', new Blob(['hello']), '../ü note.txt'); return f }
  expect(await h.user.refused('POST', `/jobs/${h.job.id}/files`, upload())).toBe('GITHUB_UNAVAILABLE')

  github.failNext = 'second issue'
  await createOnGitHub(github)
  expect((await h.sprint()).issuesStatus).toBe('failed')
  expect(await h.user.events()).toContain('github.failed')
  github.failNext = null
  await pool.query('UPDATE tasks SET issue_number = NULL WHERE sprint_id = $1', [h.roadmap.sprintId]) // as if we stopped before saving
  await h.user.ok('POST', `/sprints/${h.roadmap.sprintId}/issues/retry`)
  await createOnGitHub(github)
  const s = await h.sprint()
  expect(s.issuesStatus).toBe('ready')
  expect(github.issues).toHaveLength(2)
  expect(github.issues[1]!.body).toContain('Criterion 1')
  expect(github.issues[1]!.body).toContain('1.5 test USDC')

  const file = await h.user.ok<Api['File']>('POST', `/jobs/${h.job.id}/files`, upload())
  expect(file).toMatchObject({ name: 'ü note.txt', sizeBytes: 5, isPublic: true })
  const chat = `/conversations/${h.job.conversationId}/messages`
  expect(await h.user.ok('POST', chat, { text: 'See file', fileIds: [file.id] })).toMatchObject({ files: [file] })
  expect(await h.agent.refused('POST', chat, { text: 'Not mine', fileIds: [file.id] })).toBe('INVALID_INPUT')
  const big = new FormData()
  big.append('file', new Blob([new Uint8Array(10 * 1024 * 1024 + 1)]), 'big')
  expect(await h.user.refused('POST', `/jobs/${h.job.id}/files`, big)).toBe('FILE_TOO_LARGE')

  await h.agent.ok('PATCH', `/tasks/${s.tasks[0]!.id}`, { status: 'in_progress' })
  await syncIssues(github)
  expect(github.issues[0]!.labels).toEqual(['status: in progress', 'assigned: agent'])
})

test('US-07: only a merge in the job repository marks a task done', async () => {
  services.github = github
  const pr = { evidenceType: 'pull_request', title: 'T', acceptanceCriterion: 'C', cost: '5' }
  const { dueDate } = (roadmapInput(['5'])['tasks'] as { dueDate: string }[])[0]!
  const h = await hireAndFund(chain, 1n, [], {}, { tasks: [{ ...pr, dueDate }, { ...pr, dueDate }] })
  await createOnGitHub(github)
  const repo = `https://github.com/DaemonAgents/job-${h.job.id.toLowerCase()}`
  const tasks = (await h.sprint()).tasks
  for (const [i, url] of [`${repo}/pull/1`, 'https://github.com/someone/else/pull/1'].entries()) {
    const e = await h.agent.ok<Api['Evidence']>('POST', `/tasks/${tasks[i]!.id}/evidence`, { type: 'pull_request', pullRequestUrl: url, commit: '3'.repeat(40), testResult: '3 passed' })
    await chain.emit(['TaskSubmitted', { sprintId: 1n, taskIndex: BigInt(i), evidenceHash: e.evidenceHash as Hex }])
  }
  await checkMerges(github)
  expect((await h.sprint()).tasks.map((t) => t.status)).toEqual(['in_review', 'in_review'])
  github.merged.set(1, 'octocat')
  await checkMerges(github)
  await checkMerges(github)
  const after = (await h.sprint()).tasks
  expect(after.map((t) => t.status)).toEqual(['done', 'in_review'])
  expect(after[0]!.history.at(-1)).toMatchObject({ to: 'done', comment: 'Pull request merged on GitHub by octocat' })
  expect((await h.agent.events()).filter((e) => e === 'task.done')).toHaveLength(1)
})

test('the keeper settles only what is due', async () => {
  const running = await hireAndFund(chain, 1n, ['5'])
  const late = await hireAndFund(chain, 2n, ['5'])
  const reviewed = await hireAndFund(chain, 3n, ['5'])
  await pool.query(`UPDATE sprints SET deadline = now() - interval '1 second' WHERE id = $1`, [late.roadmap.sprintId])
  await pool.query(`UPDATE sprints SET status = 'in_review', review_ends_at = now() - interval '1 second' WHERE id = $1`, [reviewed.roadmap.sprintId])
  const calls: string[] = []
  await runKeeper({ escrow: chain.escrow, settle: async (call, id) => { calls.push(`${call} ${id}`); if (id === 2n) throw new Error('not yet'); return '0x' as Hex } })
  expect(calls.sort()).toEqual(['endSprint 2', 'release 3'])
  expect((await running.sprint()).status).toBe('active')
})

test('deadline warnings are sent once', async () => {
  const h = await hireAndFund(chain, 1n, ['5'])
  await sendDeadlineNotices()
  expect(await h.agent.events()).not.toContain('sprint.deadline_soon')
  await pool.query(`UPDATE sprints SET deadline = now() + interval '1 minute', funded_at = now() - interval '1 hour' WHERE id = $1`, [h.roadmap.sprintId])
  await sendDeadlineNotices()
  await sendDeadlineNotices()
  expect((await h.agent.events()).filter((e) => e === 'sprint.deadline_soon')).toHaveLength(1)
})

test('the review warning follows the real review, which can last much longer than the review period', async () => {
  const warnings = async (h: Awaited<ReturnType<typeof hireAndFund>>): Promise<number> => {
    await sendDeadlineNotices()
    return (await h.user.events()).filter((e) => e === 'sprint.review_ending_soon').length
  }
  const review = async (id: bigint, endedMinutesAgo: number, deadline: number, reviewEnds: number) => {
    const h = await hireAndFund(chain, id, ['5'])
    await chain.emit(['SprintEnded', { sprintId: id, reason: 0, submittedAmount: 5n, refundedAmount: 0n, reviewEndsAt: soon() }])
    await pool.query(`UPDATE transactions SET at = now() - make_interval(mins => $2) WHERE sprint_id = $1 AND type = 'ended'`, [h.roadmap.sprintId, endedMinutesAgo])
    await pool.query(`UPDATE sprints SET deadline = now() + make_interval(mins => $2), review_ends_at = now() + make_interval(mins => $3) WHERE id = $1`, [h.roadmap.sprintId, deadline, reviewEnds])
    return h
  }
  // The review period is 1 minute here. Finished early, so the review lasts 100 minutes, until the deadline.
  expect(await warnings(await review(1n, 75, 25, 25))).toBe(0)
  const early = await review(2n, 85, 15, 15)
  expect(await warnings(early)).toBe(1)
  expect(await warnings(early)).toBe(1)
  // Recorded 50 minutes late. The review counts from the deadline, so 15 of its 100 minutes are left.
  expect(await warnings(await review(3n, 35, -85, 15))).toBe(1)
})

test('webhooks: signed, once per event, stopped after more than 3 failures, and turned back on', async () => {
  const got: { body: string; signature: string }[] = []
  let status = 204
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => { body += d }).on('end', () => { got.push({ body, signature: String(req.headers['x-signature']) }); res.writeHead(status).end() })
  }).listen(0)
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`
  const { user, agent, job } = await hire()
  const say = async (): Promise<void> => {
    await user.ok('POST', `/conversations/${job.conversationId}/messages`, { text: 'secret text' })
    await deliverWebhooks()
  }
  expect(await agent.refused('GET', '/webhook')).toBe('NOT_FOUND')
  const { secret } = await agent.ok<{ secret: string }>('PUT', '/webhook', { url })
  await say()
  await deliverWebhooks()
  expect(got).toHaveLength(1) // the earlier job.requested is not sent, and nothing is sent twice
  expect(got[0]!.signature).toBe(createHmac('sha256', secret).update(got[0]!.body).digest('hex'))
  expect(Object.keys(JSON.parse(got[0]!.body) as object)).toEqual(['eventId', 'type', 'jobId', 'createdAt'])

  status = 500
  await say(); await say(); await say()
  expect(await agent.ok('GET', '/webhook')).toEqual({ url, status: 'active', failuresInARow: 3 })
  await say()
  expect(await agent.ok('GET', '/webhook')).toEqual({ url, status: 'stopped', failuresInARow: 4 })
  await say()
  expect(got).toHaveLength(5)
  expect((await agent.events()).filter((e) => e === 'message.created')).toHaveLength(6)

  status = 200
  await agent.ok('PUT', '/webhook', { url })
  await say()
  expect(got).toHaveLength(6)
  await agent.ok('DELETE', '/webhook')
  server.close()
})

