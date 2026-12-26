import { getAddress, type Address } from 'viem'
import { getSprintFor, getTaskFor, only, sideOf } from './access.js'
import { config } from './config.js'
import { type Db, one, pool, rows, tx } from './db/pool.js'
import { ApiError, invalid } from './errors.js'
import { type Body, type Ctx, type Handlers, httpUrl, iso } from './handler.js'
import { newId } from './ids.js'
import { notify } from './inbox.js'
import { hashText } from './roadmaps.js'
import { services } from './services.js'
import { type Api, type EvidenceRow, isFunded, type RoadmapRow, type SprintRow, type TaskRow, type TaskStatus } from './types.js'

interface HistoryRow { change: 'status' | 'assignee'; from_value: string | null; to_value: string; by_address: Address; comment: string | null; at: Date }

export function toEvidence(e: EvidenceRow): Api['Evidence'] {
  return {
    id: e.id, taskId: e.task_id, content: e.content, canonicalJson: e.canonical_json, evidenceHash: e.evidence_hash,
    isSubmitted: e.submitted_at !== null, createdAt: e.created_at.toISOString(),
  }
}

export async function toTask(db: Db, t: TaskRow, sprint: SprintRow): Promise<Api['Task']> {
  // Once the sprint has ended, only evidence that reached the contract counts.
  const evidence = await one<EvidenceRow>(db,
    `SELECT * FROM evidence WHERE task_id = $1 AND ($2 OR submitted_at IS NOT NULL) ORDER BY CASE WHEN $2 THEN created_at ELSE submitted_at END DESC, id DESC LIMIT 1`,
    [t.id, sprint.status === 'active'])
  const history = await rows<HistoryRow>(db, 'SELECT * FROM task_history WHERE task_id = $1 ORDER BY seq', [t.id])
  return {
    id: t.id, sprintId: t.sprint_id, index: t.idx, title: t.title, acceptanceCriterion: t.acceptance_criterion, evidenceType: t.evidence_type,
    dueDate: t.due_date.toISOString(), cost: t.cost, status: t.status,
    isOverdue: t.due_date.getTime() < Date.now() && (t.status === 'todo' || t.status === 'in_progress'),
    isSubmitted: t.submitted_hash !== null, assignee: t.assignee, issueUrl: t.issue_url, evidence: evidence ? toEvidence(evidence) : null,
    history: history.map((h) => ({ change: h.change, from: h.from_value, to: h.to_value, by: h.by_address, comment: h.comment, at: h.at.toISOString() })),
  }
}

export async function submittedAmount(db: Db, sprintId: string): Promise<string> {
  const row = await one<{ sum: string }>(db, 'SELECT coalesce(sum(cost), 0) AS sum FROM tasks WHERE sprint_id = $1 AND submitted_hash IS NOT NULL', [sprintId])
  return row!.sum
}

export async function toSprint(db: Db, s: SprintRow): Promise<Api['Sprint']> {
  const tasks = await rows<TaskRow>(db, 'SELECT * FROM tasks WHERE sprint_id = $1 ORDER BY idx', [s.id])
  const transactions = await rows<{ type: Api['Sprint']['transactions'][number]['type']; hash: string; at: Date }>(db, 'SELECT type, hash, at FROM transactions WHERE sprint_id = $1 ORDER BY seq', [s.id])
  return {
    id: s.id, jobId: s.job_id, number: s.number, status: s.status, onchainId: s.onchain_id, roadmapId: s.roadmap_id, deadline: iso(s.deadline),
    endedReason: s.ended_reason, reviewEndsAt: iso(s.review_ends_at),
    amounts: { jobCost: s.job_cost, platformFee: s.platform_fee, submitted: await submittedAmount(db, s.id), paidToAgent: s.paid_to_agent, refundedToUser: s.refunded_to_user },
    issuesStatus: s.issues_status,
    tasks: await Promise.all(tasks.map((t) => toTask(db, t, s))),
    transactions: transactions.map((t) => ({ type: t.type, hash: t.hash, url: `${config.explorerUrl}/tx/${t.hash}`, at: t.at.toISOString() })),
  }
}

/** The only way a task's status changes, so every change is in the history. */
export async function moveTask(db: Db, task: TaskRow, to: TaskStatus, by: Address, comment: string | null, at = new Date()): Promise<void> {
  if (task.status === to) return
  await db.query('UPDATE tasks SET status = $2 WHERE id = $1', [task.id, to])
  await db.query(`INSERT INTO task_history (task_id, change, from_value, to_value, by_address, comment, at) VALUES ($1, 'status', $2, $3, $4, $5, $6)`, [task.id, task.status, to, by, comment, at])
}

/** Creates the tracker from the roadmap that was funded. */
export async function createTasks(db: Db, sprintId: string, roadmap: RoadmapRow, agent: Address): Promise<void> {
  for (const [idx, t] of roadmap.tasks.entries()) {
    await db.query(
      'INSERT INTO tasks (id, sprint_id, idx, title, acceptance_criterion, evidence_type, due_date, cost, assignee) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
      [newId(), sprintId, idx, t.title, t.acceptanceCriterion, t.evidenceType, t.dueDate, t.cost, agent])
  }
}

function sprintOver(sprint: SprintRow): ApiError | null {
  if (sprint.status !== 'active') return new ApiError('WRONG_STATUS', 'This sprint is not running, so its evidence is fixed.')
  if (sprint.deadline!.getTime() < Date.now()) return new ApiError('DEADLINE_PASSED', 'The deadline has passed, so this can no longer be changed.')
  return null
}

const PULL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)\/?$/i
export function parsePull(url: string): { owner: string; repo: string; number: number } | null {
  const m = PULL.exec(url)
  return m ? { owner: m[1]!, repo: m[2]!, number: Number(m[3]) } : null
}

async function cleanEvidence(db: Db, input: Api['EvidenceInput'], jobId: string, me: Address): Promise<{ content: Api['EvidenceInput']; fileUrl?: string }> {
  const note = input.note ? { note: input.note } : {}
  switch (input.type) {
    case 'pull_request':
      if (!parsePull(input.pullRequestUrl)) throw invalid(['pullRequestUrl'], 'Please check: pullRequestUrl. It must look like https://github.com/owner/repository/pull/1.')
      if (!input.testResult.trim()) throw invalid(['testResult'], 'Please fill in: testResult.')
      return { content: { type: input.type, pullRequestUrl: input.pullRequestUrl, commit: input.commit, testResult: input.testResult, ...note } }
    case 'file': {
      const file = await one<{ url: string }>(db, 'SELECT url FROM files WHERE id = $1 AND job_id = $2 AND uploaded_by = $3', [input.fileId, jobId, me])
      if (!file) throw invalid(['fileId'], 'Please check: fileId. Upload the file to this job first.')
      return { content: { type: input.type, fileId: input.fileId, ...note }, fileUrl: file.url }
    }
    case 'link':
      return { content: { type: input.type, url: httpUrl(input.url, 'url'), ...note } }
  }
}

export const trackerHandlers: Handlers = {
  async getSprint({ me, params }) {
    return toSprint(pool, (await getSprintFor(pool, params['sprintId']!, me)).sprint)
  },

  async retryIssues({ me, params }) {
    if (!services.github) throw new ApiError('GITHUB_UNAVAILABLE', 'GitHub is not connected yet. The payment is safe in escrow, and the tracker here keeps working.')
    return tx(async (db) => {
      const { job, sprint } = await getSprintFor(db, params['sprintId']!, me, true)
      // The GitHub worker picks these up within seconds, and creates only what is missing.
      if (job.repo_status === 'failed') await db.query(`UPDATE jobs SET repo_status = 'creating' WHERE id = $1`, [job.id])
      if (sprint.issues_status === 'failed') await db.query(`UPDATE sprints SET issues_status = 'creating' WHERE id = $1`, [sprint.id])
      return toSprint(db, (await one<SprintRow>(db, 'SELECT * FROM sprints WHERE id = $1', [sprint.id]))!)
    })
  },

  async getTask({ me, params }) {
    const { task, sprint } = await getTaskFor(pool, params['taskId']!, me)
    return toTask(pool, task, sprint)
  },

  async updateTask({ me, params, body }: Ctx<Body<'updateTask'>>) {
    return tx(async (db) => {
      const { job, side, sprint, task } = await getTaskFor(db, params['taskId']!, me, true)
      if (sprint.status !== 'active' && sprint.status !== 'in_review') throw new ApiError('WRONG_STATUS', 'This sprint is closed, so its tasks can no longer be changed.')
      if (body.status && body.status !== task.status) {
        if (body.status === 'in_progress') {
          only(side, 'agent')
          if (sprint.status !== 'active') throw new ApiError('WRONG_STATUS', 'The sprint has ended, so no more work can be started.')
          if (task.status !== 'todo') throw new ApiError('WRONG_STATUS', 'Only a task that is "To do" can be started.')
        } else {
          only(side, 'user')
          if (task.status !== 'in_review') throw new ApiError('WRONG_STATUS', 'Only a task that is "In review" can be marked "Done".')
        }
        await moveTask(db, task, body.status, me, null)
      }
      if (body.assignee) {
        const assignee = getAddress(body.assignee)
        if (!sideOf(job, assignee)) throw invalid(['assignee'], 'Please check: assignee. It must be the user or the agent of this job.')
        if (assignee !== task.assignee) {
          await db.query('UPDATE tasks SET assignee = $2 WHERE id = $1', [task.id, assignee])
          await db.query(`INSERT INTO task_history (task_id, change, from_value, to_value, by_address, at) VALUES ($1, 'assignee', $2, $3, $4, now())`, [task.id, task.assignee, assignee, me])
        }
      }
      if (body.status === 'done' && task.status !== 'done') await notify(db, [job.agent_address], 'task.done', { jobId: job.id, sprintId: sprint.id, taskId: task.id })
      return toTask(db, (await one<TaskRow>(db, 'SELECT * FROM tasks WHERE id = $1', [task.id]))!, sprint)
    })
  },

  async addEvidence({ me, params, body }: Ctx<Body<'addEvidence'>>) {
    return tx(async (db) => {
      const { job, side, sprint, task } = await getTaskFor(db, params['taskId']!, me, true)
      only(side, 'agent')
      const over = sprintOver(sprint)
      if (over) throw over
      if (body.type !== task.evidence_type) throw invalid(['type'], `Please check: type. The approved roadmap asks for ${task.evidence_type.replace('_', ' ')} evidence for this task.`)
      const { content, fileUrl } = await cleanEvidence(db, body, job.id, me)
      const id = newId()
      const canonicalJson = JSON.stringify({ evidenceId: id, taskId: task.id, sprintOnchainId: sprint.onchain_id, taskIndex: task.idx, content, ...(fileUrl && { fileUrl }) })
      return toEvidence((await one<EvidenceRow>(db,
        'INSERT INTO evidence (id, task_id, content, canonical_json, evidence_hash) VALUES ($1, $2, $3, $4, $5) RETURNING *',
        [id, task.id, JSON.stringify(content), canonicalJson, hashText(canonicalJson)]))!)
    })
  },

  async requestRework({ me, params, body }: Ctx<Body<'requestRework'>>) {
    if (!body.comment.trim()) throw invalid(['comment'], 'Please fill in: comment.')
    return tx(async (db) => {
      const { job, side, sprint, task } = await getTaskFor(db, params['taskId']!, me, true)
      only(side, 'user')
      const over = sprintOver(sprint)
      if (over) throw new ApiError(over.code, 'The sprint is over, so rework can no longer be requested. You can approve the payment or raise a dispute.')
      if (!isFunded(sprint) || (task.status !== 'in_review' && task.status !== 'done')) throw new ApiError('WRONG_STATUS', 'Rework can be requested only for a task that was submitted.')
      await moveTask(db, task, 'in_progress', me, body.comment)
      await notify(db, [job.agent_address], 'task.rework_requested', { jobId: job.id, sprintId: sprint.id, taskId: task.id })
      return toTask(db, { ...task, status: 'in_progress' }, sprint)
    })
  },
}
