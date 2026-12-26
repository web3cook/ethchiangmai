import type { Address } from 'viem'
import { type Db, one } from './db/pool.js'
import { ApiError, notFound } from './errors.js'
import type { JobRow, PartyRow, RoadmapRow, SprintRow, TaskRow } from './types.js'

// Every change to a job locks its job row first. All other rows of the job are then safe to read and write.

export type Side = 'user' | 'agent'

export function sideOf(row: { user_address: string; agent_address: string }, me: string): Side | null {
  if (row.user_address === me) return 'user'
  return row.agent_address === me ? 'agent' : null
}

export async function getJobFor(db: Db, id: string, me: Address, lock = false): Promise<{ job: JobRow; side: Side }> {
  const job = await one<JobRow>(db, `SELECT * FROM jobs WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id])
  const side = job && sideOf(job, me)
  if (!job || !side) throw notFound('This job')
  return { job, side }
}

export async function lockJob(db: Db, id: string): Promise<JobRow> {
  const job = await one<JobRow>(db, 'SELECT * FROM jobs WHERE id = $1 FOR UPDATE', [id])
  if (!job) throw notFound('This job')
  return job
}

export function only(side: Side, wanted: Side): void {
  if (side !== wanted) throw new ApiError('NOT_ALLOWED', `Only the ${wanted} of this job can do this.`)
}

export async function getSprintFor(db: Db, id: string, me: Address, lock = false): Promise<{ job: JobRow; side: Side; sprint: SprintRow }> {
  const ref = await one<{ job_id: string }>(db, 'SELECT job_id FROM sprints WHERE id = $1', [id])
  if (!ref) throw notFound('This sprint')
  const access = await getJobFor(db, ref.job_id, me, lock)
  const sprint = await one<SprintRow>(db, 'SELECT * FROM sprints WHERE id = $1', [id])
  return { ...access, sprint: sprint! }
}

export async function getRoadmapFor(db: Db, id: string, me: Address, lock = false): Promise<{ job: JobRow; side: Side; sprint: SprintRow; roadmap: RoadmapRow }> {
  const ref = await one<{ sprint_id: string }>(db, 'SELECT sprint_id FROM roadmaps WHERE id = $1', [id])
  if (!ref) throw notFound('This roadmap')
  const access = await getSprintFor(db, ref.sprint_id, me, lock)
  const roadmap = (await one<RoadmapRow>(db, 'SELECT * FROM roadmaps WHERE id = $1', [id]))!
  if (access.side === 'user' && !roadmap.signature) throw notFound('This roadmap')
  return { ...access, roadmap }
}

export async function getTaskFor(db: Db, id: string, me: Address, lock = false): Promise<{ job: JobRow; side: Side; sprint: SprintRow; task: TaskRow }> {
  const ref = await one<{ sprint_id: string }>(db, 'SELECT sprint_id FROM tasks WHERE id = $1', [id])
  if (!ref) throw notFound('This task')
  const access = await getSprintFor(db, ref.sprint_id, me, lock)
  return { ...access, task: (await one<TaskRow>(db, 'SELECT * FROM tasks WHERE id = $1', [id]))! }
}

export async function party(db: Db, address: Address): Promise<PartyRow> {
  return (await one<PartyRow>(db, 'SELECT address, display_name, kind FROM parties WHERE address = $1', [address]))!
}
