import { randomBytes } from 'node:crypto'
import { keccak256, stringToBytes, verifyTypedData, type Address, type Hex } from 'viem'
import { getJobFor, getRoadmapFor, only } from './access.js'
import { sprintTermsTypes } from './chain/abi.js'
import { config } from './config.js'
import { type Db, one, pool, rows, tx } from './db/pool.js'
import { ApiError, invalid } from './errors.js'
import { type Body, type Ctx, type Handlers, unix, wholeSecond } from './handler.js'
import { newId } from './ids.js'
import { notify } from './inbox.js'
import { closeJob } from './marketplace.js'
import { services } from './services.js'
import { type Api, isFunded, type RoadmapRow, type SprintRow } from './types.js'

const USDC = 10n ** 6n
const MAX_COST = 10n ** 12n * USDC // only there to refuse absurd numbers

/** The contract charges the same fee. Reading an event with a different fee is logged as an error. */
export function platformFee(hiringType: Api['HiringType'], jobCost: bigint): bigint {
  if (hiringType === 'retainer') return USDC / 2n
  return jobCost > 100n * USDC ? USDC : 0n
}

export const hashText = (text: string): Hex => keccak256(stringToBytes(text))

export function toRoadmap(r: RoadmapRow): Api['Roadmap'] {
  return {
    id: r.id, jobId: r.job_id, sprintId: r.sprint_id, version: r.version, status: r.status, goal: r.goal, goalCheck: r.goal_check,
    deadline: r.deadline.toISOString(), fundBy: r.fund_by.toISOString(), tasks: r.tasks, jobCost: r.job_cost, platformFee: r.platform_fee,
    canonicalJson: r.canonical_json, roadmapHash: r.roadmap_hash, terms: r.terms, signature: r.signature, comment: r.comment, createdAt: r.created_at.toISOString(),
  }
}

const setStatus = async (db: Db, id: string, status: RoadmapRow['status'], comment: string | null): Promise<RoadmapRow> =>
  (await one<RoadmapRow>(db, 'UPDATE roadmaps SET status = $2, comment = coalesce($3, comment) WHERE id = $1 RETURNING *', [id, status, comment]))!

/** The user's answer has to be about the version the agent signed last. */
async function latestForUser(db: Db, ctx: Ctx, statuses: RoadmapRow['status'][]): Promise<Awaited<ReturnType<typeof getRoadmapFor>>> {
  const found = await getRoadmapFor(db, ctx.params['roadmapId']!, ctx.me, true)
  only(found.side, 'user')
  if (found.roadmap.status === 'replaced') throw new ApiError('OUTDATED_ROADMAP', 'The agent replaced or cancelled this roadmap. Open the latest version.')
  if (found.job.status === 'closed') throw new ApiError('WRONG_STATUS', 'This job is closed.')
  if (isFunded(found.sprint) || !statuses.includes(found.roadmap.status)) throw new ApiError('WRONG_STATUS', `This roadmap is already ${found.roadmap.status.replace('_', ' ')}.`)
  return found
}

function answer(status: 'changes_requested' | 'rejected') {
  return (ctx: Ctx<Body<'rejectRoadmap'>>): Promise<Api['Roadmap']> => tx(async (db) => {
    if (!ctx.body.comment.trim()) throw invalid(['comment'], 'Please fill in: comment.')
    const { job, sprint, roadmap } = await latestForUser(db, ctx, ['sent', 'approved'])
    const updated = await setStatus(db, roadmap.id, status, ctx.body.comment)
    if (status === 'changes_requested') {
      await db.query(`UPDATE sprints SET status = 'requested' WHERE id = $1`, [sprint.id])
    } else {
      const funded = await one(db, 'SELECT 1 FROM sprints WHERE job_id = $1 AND onchain_id IS NOT NULL', [job.id])
      if (funded) await db.query(`UPDATE sprints SET status = 'cancelled' WHERE id = $1`, [sprint.id])
      else await closeJob(db, job, 'rejected')
    }
    await notify(db, [job.agent_address], `roadmap.${status}`, { jobId: job.id, sprintId: sprint.id, roadmapId: roadmap.id })
    return toRoadmap(updated)
  })
}

function checkRoadmap(body: Body<'createRoadmap'>): { deadline: Date; fundBy: Date; tasks: Api['RoadmapTask'][]; jobCost: bigint } {
  const now = Date.now()
  const deadline = wholeSecond(body.deadline)
  const fundBy = wholeSecond(body.fundBy)
  const wrong: string[] = []
  if (!body.goal.trim()) wrong.push('goal')
  if (!body.goalCheck.trim()) wrong.push('goalCheck')
  if (deadline.getTime() <= now) wrong.push('deadline')
  if (fundBy.getTime() <= now || fundBy >= deadline) wrong.push('fundBy')
  let jobCost = 0n
  const tasks = body.tasks.map((t, i) => {
    const dueDate = wholeSecond(t.dueDate)
    const cost = t.cost.length > 20 ? MAX_COST + 1n : BigInt(t.cost)
    if (!t.title.trim()) wrong.push(`tasks.${i}.title`)
    if (!t.acceptanceCriterion.trim()) wrong.push(`tasks.${i}.acceptanceCriterion`)
    if (dueDate > deadline || dueDate.getTime() <= now) wrong.push(`tasks.${i}.dueDate`)
    if (cost <= 0n || cost > MAX_COST) wrong.push(`tasks.${i}.cost`)
    jobCost += cost
    return { title: t.title, acceptanceCriterion: t.acceptanceCriterion, evidenceType: t.evidenceType, dueDate: dueDate.toISOString(), cost: t.cost }
  })
  if (wrong.length) {
    throw invalid(wrong, `Please check: ${wrong.join(', ')}. Dates must be in the future, the last date to pay must be before the deadline, tasks must be due by the deadline, and every task needs a cost above zero.`)
  }
  return { deadline, fundBy, tasks, jobCost }
}

export const roadmapHandlers: Handlers = {
  async listRoadmaps({ me, params }) {
    const { job, side } = await getJobFor(pool, params['jobId']!, me)
    const found = await rows<RoadmapRow>(pool, 'SELECT * FROM roadmaps WHERE job_id = $1 AND ($2 OR signature IS NOT NULL) ORDER BY version DESC', [job.id, side === 'agent'])
    return { items: found.map(toRoadmap) }
  },

  async getRoadmap({ me, params }) {
    return toRoadmap((await getRoadmapFor(pool, params['roadmapId']!, me)).roadmap)
  },

  async createRoadmap({ me, params, body }: Ctx<Body<'createRoadmap'>>) {
    return tx(async (db) => {
      const { job, side } = await getJobFor(db, params['jobId']!, me, true)
      only(side, 'agent')
      if (job.status === 'closed') throw new ApiError('WRONG_STATUS', 'This job is closed, so it takes no new roadmap.')
      const { deadline, fundBy, tasks, jobCost } = checkRoadmap(body)

      let sprint = (await one<SprintRow>(db, 'SELECT * FROM sprints WHERE job_id = $1 ORDER BY number DESC LIMIT 1', [job.id]))!
      if (isFunded(sprint) || sprint.status === 'cancelled') {
        if (job.hiring_type === 'one_time') throw new ApiError('WRONG_STATUS', 'This job is already funded, so its roadmap is fixed.')
        sprint = (await one<SprintRow>(db, 'INSERT INTO sprints (id, job_id, number) VALUES ($1, $2, $3) RETURNING *', [newId(), job.id, sprint.number + 1]))!
      }

      const last = await one<{ version: number }>(db, 'SELECT max(version) AS version FROM roadmaps WHERE job_id = $1', [job.id])
      const id = newId()
      const version = (last?.version ?? 0) + 1
      const canonicalJson = JSON.stringify({
        roadmapId: id, version, jobId: job.id, sprintNumber: sprint.number, hiringType: job.hiring_type, goal: body.goal, goalCheck: body.goalCheck,
        deadline: deadline.toISOString(), fundBy: fundBy.toISOString(), tasks,
      })
      const roadmapHash = hashText(canonicalJson)
      const terms: Api['SprintTerms'] = {
        user: job.user_address, agent: job.agent_address, hiringType: job.hiring_type === 'one_time' ? 0 : 1, arbitrator: job.arbitrator === 'kleros' ? 0 : 1,
        deadline: unix(deadline), fundBy: unix(fundBy), reviewPeriod: Number(job.review_period_seconds), roadmapHash,
        // Random, so a fresh database never repeats a number the contract has already seen.
        nonce: BigInt(`0x${randomBytes(16).toString('hex')}`).toString(),
        taskCosts: tasks.map((t) => t.cost),
      }
      return toRoadmap((await one<RoadmapRow>(db,
        `INSERT INTO roadmaps (id, job_id, sprint_id, version, goal, goal_check, deadline, fund_by, tasks, job_cost, platform_fee, canonical_json, roadmap_hash, terms)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
        [id, job.id, sprint.id, version, body.goal, body.goalCheck, deadline, fundBy, JSON.stringify(tasks), jobCost.toString(),
          platformFee(job.hiring_type, jobCost).toString(), canonicalJson, roadmapHash, JSON.stringify(terms)]))!)
    })
  },

  async signRoadmap({ me, params, body }: Ctx<Body<'signRoadmap'>>) {
    const chain = services.chain
    if (!chain) throw new ApiError('CHAIN_UNAVAILABLE', 'The escrow contract is not connected yet, so roadmaps cannot be signed. Try again later.')
    return tx(async (db) => {
      const { job, side, sprint, roadmap } = await getRoadmapFor(db, params['roadmapId']!, me, true)
      only(side, 'agent')
      if (roadmap.signature === body.signature) return toRoadmap(roadmap)
      if (roadmap.status === 'replaced') throw new ApiError('OUTDATED_ROADMAP', 'You already signed a newer version.')
      if (roadmap.status !== 'unsigned' || job.status === 'closed' || !['requested', 'roadmap_sent', 'approved'].includes(sprint.status)) {
        throw new ApiError('WRONG_STATUS', 'This roadmap can no longer be signed.')
      }
      if (roadmap.fund_by.getTime() <= Date.now()) throw new ApiError('DEADLINE_PASSED', 'The last date to pay has passed. Prepare a new version.')
      const t = roadmap.terms
      const valid = await verifyTypedData({
        address: me,
        domain: { name: 'SprintEscrow', version: '1', chainId: config.chainId, verifyingContract: chain.escrow },
        types: sprintTermsTypes,
        primaryType: 'SprintTerms',
        message: {
          ...t, user: t.user as Address, agent: t.agent as Address, roadmapHash: t.roadmapHash as Hex,
          deadline: BigInt(t.deadline), fundBy: BigInt(t.fundBy), nonce: BigInt(t.nonce), taskCosts: t.taskCosts.map(BigInt),
        },
        signature: body.signature as Hex,
      }).catch(() => false)
      if (!valid) throw new ApiError('INVALID_SIGNATURE', 'The signature does not match these terms. Sign the returned terms with the wallet you logged in with, for the deployed escrow address.')
      await db.query(`UPDATE roadmaps SET status = 'replaced' WHERE sprint_id = $1 AND id <> $2 AND version < $3 AND status <> 'rejected'`, [sprint.id, roadmap.id, roadmap.version])
      const signed = (await one<RoadmapRow>(db, `UPDATE roadmaps SET status = 'sent', signature = $2 WHERE id = $1 RETURNING *`, [roadmap.id, body.signature]))!
      await db.query(`UPDATE sprints SET status = 'roadmap_sent', roadmap_id = $2, deadline = $3, job_cost = $4, platform_fee = $5 WHERE id = $1`,
        [sprint.id, roadmap.id, roadmap.deadline, roadmap.job_cost, roadmap.platform_fee])
      await notify(db, [job.user_address], 'roadmap.sent', { jobId: job.id, sprintId: sprint.id, roadmapId: roadmap.id })
      return toRoadmap(signed)
    })
  },

  async approveRoadmap(ctx) {
    const chain = services.chain
    if (!chain) throw new ApiError('CHAIN_UNAVAILABLE', 'The escrow contract is not connected yet, so this cannot be funded. Try again later.')
    return tx(async (db): Promise<Api['Funding']> => {
      const { job, sprint, roadmap } = await latestForUser(db, ctx, ['sent', 'approved'])
      if (roadmap.fund_by.getTime() <= Date.now()) throw new ApiError('DEADLINE_PASSED', 'The last date to pay has passed. Ask the agent for a new version.')
      const used = await chain.isNonceUsed(roadmap.terms.agent as Address, BigInt(roadmap.terms.nonce))
        .catch(() => { throw new ApiError('CHAIN_UNAVAILABLE', 'The blockchain could not be reached. Try again in a minute.') })
      if (used) throw new ApiError('OUTDATED_ROADMAP', 'These terms were already funded or were cancelled by the agent. Refresh the page.')
      if (roadmap.status !== 'approved') {
        await setStatus(db, roadmap.id, 'approved', null)
        await db.query(`UPDATE sprints SET status = 'approved' WHERE id = $1`, [sprint.id])
        await notify(db, [job.agent_address], 'roadmap.approved', { jobId: job.id, sprintId: sprint.id, roadmapId: roadmap.id })
      }
      return {
        roadmapId: roadmap.id, escrowAddress: chain.escrow, usdcAddress: chain.usdc, terms: roadmap.terms, agentSignature: roadmap.signature!,
        jobCost: roadmap.job_cost, platformFee: roadmap.platform_fee, total: (BigInt(roadmap.job_cost) + BigInt(roadmap.platform_fee)).toString(),
      }
    })
  },

  requestRoadmapChanges: answer('changes_requested'),
  rejectRoadmap: answer('rejected'),
}
