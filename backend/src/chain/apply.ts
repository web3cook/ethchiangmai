import type { Address } from 'viem'
import { lockJob } from '../access.js'
import { type Db, one } from '../db/pool.js'
import { newId } from '../ids.js'
import { notify } from '../inbox.js'
import { logger } from '../logger.js'
import { services } from '../services.js'
import { createTasks, moveTask } from '../tracker.js'
import type { JobRow, RoadmapRow, SprintRow, TaskRow } from '../types.js'
import type { ChainEvent, ChainPort } from './client.js'

type Args<N extends ChainEvent['name']> = Extract<ChainEvent, { name: N }>['args']
interface Found { job: JobRow; sprint: SprintRow }

const END_REASONS = ['all_submitted', 'deadline_passed', 'agent_quit'] as const

/** Sprints that were not made through this backend are ignored. */
async function findSprint(db: Db, chain: ChainPort, onchainId: bigint): Promise<Found | null> {
  const ref = await one<{ id: string; job_id: string }>(db, 'SELECT id, job_id FROM sprints WHERE escrow_address = $1 AND onchain_id = $2', [chain.escrow, onchainId.toString()])
  if (!ref) return null
  const job = await lockJob(db, ref.job_id)
  return { job, sprint: (await one<SprintRow>(db, 'SELECT * FROM sprints WHERE id = $1', [ref.id]))! }
}

const both = (job: JobRow): Address[] => [job.user_address, job.agent_address]

async function record(db: Db, sprintId: string, type: string, event: ChainEvent): Promise<void> {
  await db.query('INSERT INTO transactions (sprint_id, type, hash, at) VALUES ($1, $2, $3, $4)', [sprintId, type, event.txHash, event.at])
}

/** A one-time job is finished once its sprint is settled. A retainer can still get another month. */
async function finishJob(db: Db, job: JobRow): Promise<void> {
  if (job.hiring_type === 'one_time' && job.status === 'open') {
    await db.query(`UPDATE jobs SET status = 'closed', closed_reason = 'completed' WHERE id = $1`, [job.id])
  }
}

async function funded(db: Db, chain: ChainPort, event: ChainEvent, a: Args<'SprintFunded'>): Promise<void> {
  const ref = await one<{ id: string; job_id: string }>(db, 'SELECT id, job_id FROM roadmaps WHERE roadmap_hash = $1', [a.roadmapHash])
  if (!ref) return
  const job = await lockJob(db, ref.job_id)
  const roadmap = (await one<RoadmapRow>(db, 'SELECT * FROM roadmaps WHERE id = $1', [ref.id]))!

  // Anyone can fund a sprint that carries someone else's roadmap hash, so everything has to match.
  const facts = await chain.sprintFacts(a.sprintId)
  const matches = a.user === job.user_address && a.agent === job.agent_address && a.jobCost.toString() === roadmap.job_cost
    && a.platformFee.toString() === roadmap.platform_fee && facts.arbitrator === job.arbitrator
    && Number(facts.deadline) === roadmap.terms.deadline && facts.reviewPeriod === roadmap.terms.reviewPeriod
  if (!matches || roadmap.status === 'funded') {
    logger.error({ onchainId: a.sprintId.toString(), roadmapId: roadmap.id }, 'a funded sprint does not match the terms of its roadmap, so it is ignored')
    return
  }

  let sprint = (await one<SprintRow>(db, 'SELECT * FROM sprints WHERE id = $1', [roadmap.sprint_id]))!
  if (sprint.onchain_id !== null) {
    // Two signed versions were both funded. Each one holds real money, so each one gets its own sprint.
    const last = (await one<{ number: number }>(db, 'SELECT max(number) AS number FROM sprints WHERE job_id = $1', [job.id]))!
    sprint = (await one<SprintRow>(db, 'INSERT INTO sprints (id, job_id, number) VALUES ($1, $2, $3) RETURNING *', [newId(), job.id, last.number + 1]))!
    await db.query('UPDATE roadmaps SET sprint_id = $2 WHERE id = $1', [roadmap.id, sprint.id])
  }
  await db.query(`UPDATE roadmaps SET status = 'replaced' WHERE sprint_id = $1 AND id <> $2 AND status NOT IN ('rejected', 'funded')`, [sprint.id, roadmap.id])
  await db.query(`UPDATE roadmaps SET status = 'funded' WHERE id = $1`, [roadmap.id])
  await db.query(
    `UPDATE sprints SET status = 'active', roadmap_id = $2, escrow_address = $3, onchain_id = $4, funded_at = $5, deadline = $6, job_cost = $7, platform_fee = $8, issues_status = $9 WHERE id = $1`,
    [sprint.id, roadmap.id, chain.escrow, a.sprintId.toString(), event.at, roadmap.deadline, roadmap.job_cost, roadmap.platform_fee, services.github ? 'creating' : 'failed'])
  await createTasks(db, sprint.id, roadmap, job.agent_address)
  if (job.status === 'closed' && ['cancelled', 'declined', 'rejected'].includes(job.closed_reason ?? '')) {
    // The payment crossed with the cancellation. The contract holds the money, so the job is on.
    await db.query(`UPDATE jobs SET status = 'open', closed_reason = NULL WHERE id = $1`, [job.id])
  }
  await record(db, sprint.id, 'funded', event)
  await notify(db, both(job), 'sprint.funded', { jobId: job.id, sprintId: sprint.id, roadmapId: roadmap.id })
  if (!services.github) await notify(db, both(job), 'github.failed', { jobId: job.id, sprintId: sprint.id })
}

async function submitted(db: Db, { job, sprint }: Found, event: ChainEvent, a: Args<'TaskSubmitted'>): Promise<void> {
  const task = await one<TaskRow>(db, 'SELECT * FROM tasks WHERE sprint_id = $1 AND idx = $2', [sprint.id, Number(a.taskIndex)])
  if (!task) throw new Error(`Task ${a.taskIndex} is missing from sprint ${sprint.id}`)
  await db.query('UPDATE tasks SET submitted_hash = $2 WHERE id = $1', [task.id, a.evidenceHash])
  const saved = await one(db, 'UPDATE evidence SET submitted_at = $3 WHERE task_id = $1 AND evidence_hash = $2 RETURNING id', [task.id, a.evidenceHash, event.at])
  // US-18: a task needs evidence we can show before it moves to review. The contract still counts it as submitted.
  if (saved) await moveTask(db, task, 'in_review', job.agent_address, null, event.at)
  else logger.warn({ taskId: task.id }, 'task submitted onchain with evidence this backend does not know')
  await record(db, sprint.id, 'task_submitted', event)
  await notify(db, [job.user_address], 'task.submitted', { jobId: job.id, sprintId: sprint.id, taskId: task.id })
}

const PROPOSED = 'SELECT reason FROM dispute_proposals WHERE sprint_id = $1 AND side = $2 AND evidence_uri = $3 AND to_agent = $4'

/** The user staked. There is no case until the agent answers or its time is up. */
async function disputeRaised(db: Db, { job, sprint }: Found, event: ChainEvent, a: Args<'DisputeRaised'>): Promise<void> {
  const prepared = await one<{ reason: string }>(db, PROPOSED, [sprint.id, 'user', a.evidenceUri, a.userSplit.toString()])
  await db.query(
    `INSERT INTO disputes (sprint_id, status, explanation, amount, fee_wei, evidence_uri, arbitrator_address, user_split, stake, answer_by)
     VALUES ($1, 'open', $2, $3, $4, $5, $6, $7, $4, $8)
     ON CONFLICT (sprint_id) DO UPDATE SET status = 'open', explanation = excluded.explanation, amount = excluded.amount, fee_wei = excluded.fee_wei,
       evidence_uri = excluded.evidence_uri, arbitrator_address = excluded.arbitrator_address, user_split = excluded.user_split, stake = excluded.stake, answer_by = excluded.answer_by`,
    [sprint.id, prepared?.reason ?? 'The user raised this dispute directly on the contract. See the linked evidence.', a.amount.toString(), a.userStake.toString(),
      a.evidenceUri, a.arbitrator, a.userSplit.toString(), new Date(Number(a.replyEndsAt) * 1000)])
  await db.query(`UPDATE sprints SET status = 'disputed' WHERE id = $1`, [sprint.id])
  await record(db, sprint.id, 'disputed', event)
  await notify(db, both(job), 'dispute.raised', { jobId: job.id, sprintId: sprint.id })
}

/** The case is with the arbitrator. Without an answer, the agent's side of it is full payment. */
async function caseOpened(db: Db, { job, sprint }: Found, event: ChainEvent, a: Args<'CaseOpened'>): Promise<void> {
  await db.query('UPDATE disputes SET dispute_id = $2, arbitrator_address = $3, agent_split = $4, fee_wei = $5, stage = $6 WHERE sprint_id = $1',
    [sprint.id, a.disputeId.toString(), a.arbitrator, a.agentReplied ? a.agentSplit.toString() : null, a.jurorFee.toString(), job.arbitrator === 'kleros' ? 'evidence' : null])
  await record(db, sprint.id, 'case_opened', event)
  await notify(db, both(job), 'dispute.case_opened', { jobId: job.id, sprintId: sprint.id })
}

interface Settlement { ruling: number | null; agent: bigint; user: bigint; agentStake: bigint; userStake: bigint }

async function settled(db: Db, { job, sprint }: Found, event: ChainEvent, s: Settlement): Promise<void> {
  await db.query(
    `UPDATE disputes SET status = 'resolved', ruling = $2, agent_amount = $3, user_amount = $4, agent_stake_returned = $5, user_stake_returned = $6,
       current_ruling = NULL, stage = CASE WHEN stage IS NULL THEN NULL ELSE 'execution' END WHERE sprint_id = $1`,
    [sprint.id, s.ruling, s.agent.toString(), s.user.toString(), s.agentStake.toString(), s.userStake.toString()])
  // Tasks that were never submitted were already refunded when the sprint ended. Stakes are not part of the payment.
  await db.query(`UPDATE sprints SET status = 'resolved', paid_to_agent = $2, refunded_to_user = refunded_to_user + $3 WHERE id = $1`, [sprint.id, s.agent.toString(), s.user.toString()])
  await finishJob(db, job)
  await record(db, sprint.id, 'resolved', event)
  await notify(db, both(job), 'dispute.resolved', { jobId: job.id, sprintId: sprint.id })
}

async function termsCancelled(db: Db, a: Args<'TermsCancelled'>): Promise<void> {
  const ref = await one<{ id: string; job_id: string }>(db, `SELECT id, job_id FROM roadmaps WHERE terms->>'nonce' = $1 AND terms->>'agent' = $2`, [a.nonce.toString(), a.agent])
  if (!ref) return
  const job = await lockJob(db, ref.job_id)
  const roadmap = (await one<RoadmapRow>(db, 'SELECT * FROM roadmaps WHERE id = $1', [ref.id]))!
  if (['funded', 'rejected', 'replaced'].includes(roadmap.status)) return
  await db.query(`UPDATE roadmaps SET status = 'replaced' WHERE id = $1`, [roadmap.id])
  const current = await one(db,
    `UPDATE sprints SET status = CASE WHEN status = 'cancelled' THEN status ELSE 'requested' END, roadmap_id = NULL, deadline = NULL, job_cost = 0, platform_fee = 0
     WHERE id = $1 AND roadmap_id = $2 RETURNING id`, [roadmap.sprint_id, roadmap.id])
  if (current) await notify(db, [job.user_address], 'roadmap.cancelled', { jobId: job.id, sprintId: roadmap.sprint_id, roadmapId: roadmap.id })
}

/** The contract repeats both opening links when the case opens. Anything else is extra evidence. */
async function evidence(db: Db, { job, sprint }: Found, event: ChainEvent, a: Args<'Evidence'>): Promise<void> {
  const dispute = await one<{ evidence_uri: string; agent_split: string | null; agent_evidence_uri: string | null }>(db, 'SELECT evidence_uri, agent_split, agent_evidence_uri FROM disputes WHERE sprint_id = $1', [sprint.id])
  if (!dispute) throw new Error(`Evidence for sprint ${sprint.id}, which has no dispute`)
  if (a._party === job.user_address && a._evidence === dispute.evidence_uri) return
  if (a._party === job.agent_address && dispute.agent_evidence_uri === null) {
    const prepared = await one<{ reason: string }>(db, PROPOSED, [sprint.id, 'agent', a._evidence, dispute.agent_split])
    await db.query('UPDATE disputes SET agent_evidence_uri = $2, agent_reason = $3 WHERE sprint_id = $1',
      [sprint.id, a._evidence, prepared?.reason ?? 'The agent answered directly on the contract. See its evidence on Kleros.'])
    return
  }
  const known = await one(db,
    `UPDATE dispute_evidence SET status = 'submitted' WHERE sprint_id = $1 AND sender = $2 AND evidence_uri = $3 RETURNING id`, [sprint.id, a._party, a._evidence])
  if (!known) {
    await db.query(`INSERT INTO dispute_evidence (id, sprint_id, sender, explanation, links, evidence_uri, status, created_at) VALUES ($1, $2, $3, $4, '{}', $5, 'submitted', $6)`,
      [newId(), sprint.id, a._party, 'Sent directly to the contract. See the linked file.', a._evidence, event.at])
  }
  await notify(db, both(job).filter((x) => x !== a._party), 'dispute.evidence_added', { jobId: job.id, sprintId: sprint.id })
}

/** Applies one contract event. The caller makes sure that each event gets here once. */
export async function applyEvent(db: Db, chain: ChainPort, event: ChainEvent): Promise<void> {
  if (event.name === 'SprintFunded') return funded(db, chain, event, event.args)
  if (event.name === 'TermsCancelled') return termsCancelled(db, event.args)

  const found = await findSprint(db, chain, event.name === 'Evidence' ? event.args._evidenceGroupID : event.args.sprintId)
  if (!found) return
  const { job, sprint } = found
  switch (event.name) {
    case 'TaskSubmitted': return submitted(db, found, event, event.args)
    case 'SprintEnded': {
      const inReview = event.args.submittedAmount > 0n
      await db.query(`UPDATE sprints SET status = $2, ended_reason = $3, refunded_to_user = $4, review_ends_at = $5 WHERE id = $1`,
        [sprint.id, inReview ? 'in_review' : 'refunded', END_REASONS[event.args.reason], event.args.refundedAmount.toString(), inReview ? new Date(Number(event.args.reviewEndsAt) * 1000) : null])
      await record(db, sprint.id, 'ended', event)
      if (inReview) await notify(db, both(job), 'sprint.review_started', { jobId: job.id, sprintId: sprint.id })
      return
    }
    case 'SprintRefunded':
      await db.query(`UPDATE sprints SET status = 'refunded', refunded_to_user = $2 WHERE id = $1`, [sprint.id, event.args.amount.toString()])
      await finishJob(db, job)
      await record(db, sprint.id, 'refunded', event)
      return notify(db, both(job), 'sprint.refunded', { jobId: job.id, sprintId: sprint.id })
    case 'PaymentReleased':
      await db.query(`UPDATE sprints SET status = 'paid', paid_to_agent = $2 WHERE id = $1`, [sprint.id, event.args.amount.toString()])
      await finishJob(db, job)
      await record(db, sprint.id, 'released', event)
      return notify(db, both(job), 'sprint.paid', { jobId: job.id, sprintId: sprint.id })
    case 'DisputeRaised': return disputeRaised(db, found, event, event.args)
    case 'CaseOpened': return caseOpened(db, found, event, event.args)
    case 'Evidence': return evidence(db, found, event, event.args)
    case 'SplitAccepted': {
      const d = (await one<{ stake: string }>(db, 'SELECT stake FROM disputes WHERE sprint_id = $1', [sprint.id]))!
      return settled(db, found, event, { ruling: null, agent: event.args.agentAmount, user: event.args.userAmount, agentStake: 0n, userStake: BigInt(d.stake) })
    }
    case 'DisputeResolved': {
      const a = event.args
      return settled(db, found, event, { ruling: Number(a.ruling), agent: a.agentAmount, user: a.userAmount, agentStake: a.agentStakeReturned, userStake: a.userStakeReturned })
    }
  }
}
