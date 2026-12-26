import { formatUnits } from 'viem'
import { lockJob } from '../access.js'
import { one, pool, rows, tx } from '../db/pool.js'
import { notify } from '../inbox.js'
import { logger } from '../logger.js'
import { moveTask, parsePull } from '../tracker.js'
import type { Api, JobRow, TaskRow } from '../types.js'
import { withRetry } from '../utils/retry.js'
import type { GitHubPort } from './client.js'

/** A code block keeps the approved text exact, and stops @names in it from alerting people on GitHub. */
function quote(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}text\n${text}\n${fence}`
}

const marker = (task: TaskRow): string => `<!-- task ${task.id} -->`

export function issueBody(task: TaskRow): string {
  return [
    marker(task),
    '**Task**', quote(task.title),
    '**Acceptance criterion**', quote(task.acceptance_criterion),
    `**Due:** ${task.due_date.toISOString()}`,
    `**Cost:** ${formatUnits(BigInt(task.cost), 6)} test USDC (no value)`,
    '_Copied from the approved roadmap, which is fixed. Change the status or assignee in the marketplace app, not here._',
  ].join('\n\n')
}

const STATUS_LABEL = { todo: 'status: to do', in_progress: 'status: in progress', in_review: 'status: in review', done: 'status: done' } as const
const labelsOf = (task: TaskRow, job: Pick<JobRow, 'user_address'>): string[] => [STATUS_LABEL[task.status], task.assignee === job.user_address ? 'assigned: user' : 'assigned: agent']

/** Creates repositories and issues that are waiting. Only what is missing is created. */
export async function createOnGitHub(github: GitHubPort): Promise<void> {
  const jobs = await rows<JobRow>(pool, `SELECT * FROM jobs WHERE repo_status = 'creating' ORDER BY id`)
  for (const job of jobs) {
    try {
      const { url } = await withRetry(() => github.createRepository(job.repo_name), { label: 'github:repository', baseDelayMs: 500 })
      await pool.query(`UPDATE jobs SET repo_status = 'ready', repo_url = $2 WHERE id = $1`, [job.id, url])
    } catch (err) {
      logger.error({ err, jobId: job.id }, 'could not create the job repository')
      await tx(async (db) => {
        const locked = await lockJob(db, job.id)
        await db.query(`UPDATE jobs SET repo_status = 'failed' WHERE id = $1`, [job.id])
        await db.query(`UPDATE sprints SET issues_status = 'failed' WHERE job_id = $1 AND issues_status = 'creating'`, [job.id])
        await notify(db, [locked.user_address, locked.agent_address], 'github.failed', { jobId: job.id })
      })
    }
  }

  const sprints = await rows<{ id: string; job_id: string; repo_name: string; user_address: string }>(pool,
    `SELECT s.id, s.job_id, j.repo_name, j.user_address FROM sprints s JOIN jobs j ON j.id = s.job_id WHERE s.issues_status = 'creating' AND j.repo_status = 'ready' ORDER BY s.id`)
  for (const sprint of sprints) {
    try {
      const tasks = await rows<TaskRow>(pool, 'SELECT * FROM tasks WHERE sprint_id = $1 AND issue_number IS NULL ORDER BY idx', [sprint.id])
      // An earlier try may have made an issue and stopped before saving it, so look before creating.
      const existing = tasks.length ? await github.listIssues(sprint.repo_name) : []
      for (const task of tasks) {
        const labels = labelsOf(task, { user_address: sprint.user_address as JobRow['user_address'] })
        const issue = existing.find((i) => i.body.startsWith(marker(task))) ?? await github.createIssue(sprint.repo_name, { title: task.title, body: issueBody(task), labels })
        await pool.query('UPDATE tasks SET issue_number = $2, issue_url = $3 WHERE id = $1', [task.id, issue.number, issue.url])
      }
      await pool.query(`UPDATE sprints SET issues_status = 'ready' WHERE id = $1`, [sprint.id])
    } catch (err) {
      logger.error({ err, sprintId: sprint.id }, 'could not create the GitHub issues')
      await tx(async (db) => {
        const job = await lockJob(db, sprint.job_id)
        await db.query(`UPDATE sprints SET issues_status = 'failed' WHERE id = $1`, [sprint.id])
        await notify(db, [job.user_address, job.agent_address], 'github.failed', { jobId: job.id, sprintId: sprint.id })
      })
    }
  }
}

/** Copies status and assignee to the issues. */
export async function syncIssues(github: GitHubPort): Promise<void> {
  const tasks = await rows<TaskRow & Pick<JobRow, 'repo_name' | 'user_address'>>(pool,
    `SELECT t.*, j.repo_name, j.user_address FROM tasks t JOIN sprints s ON s.id = t.sprint_id JOIN jobs j ON j.id = s.job_id
     WHERE t.issue_number IS NOT NULL AND t.issue_state IS DISTINCT FROM t.status || '/' || t.assignee`)
  for (const task of tasks) {
    try {
      await github.updateIssue(task.repo_name, task.issue_number!, { labels: labelsOf(task, task), state: task.status === 'done' ? 'closed' : 'open' })
      await pool.query('UPDATE tasks SET issue_state = $2 WHERE id = $1', [task.id, `${task.status}/${task.assignee}`])
    } catch (err) {
      logger.warn({ err, taskId: task.id }, 'could not update the GitHub issue, trying again later')
    }
  }
}

/** US-07: merging the submitted pull request marks the task "Done". Only pull requests in the job's own repository count. */
export async function checkMerges(github: GitHubPort): Promise<void> {
  const tasks = await rows<TaskRow & Pick<JobRow, 'repo_name'> & { job_id: string; content: Api['EvidenceInput'] }>(pool,
    `SELECT t.*, j.repo_name, s.job_id, e.content FROM tasks t JOIN sprints s ON s.id = t.sprint_id JOIN jobs j ON j.id = s.job_id
       JOIN evidence e ON e.task_id = t.id AND e.evidence_hash = t.submitted_hash
     WHERE t.status = 'in_review' AND t.evidence_type = 'pull_request' AND s.status IN ('active', 'in_review')`)
  for (const task of tasks) {
    if (task.content.type !== 'pull_request') continue
    const pull = parsePull(task.content.pullRequestUrl)
    if (!pull || pull.owner.toLowerCase() !== github.org.toLowerCase() || pull.repo.toLowerCase() !== task.repo_name.toLowerCase()) continue
    try {
      const merged = await github.mergedByPerson(task.repo_name, pull.number)
      if (!merged) continue
      await tx(async (db) => {
        const job = await lockJob(db, task.job_id)
        const now = await one<TaskRow>(db, `SELECT * FROM tasks WHERE id = $1 AND status = 'in_review' AND submitted_hash = $2`, [task.id, task.submitted_hash])
        if (!now) return
        await moveTask(db, now, 'done', job.user_address, `Pull request merged on GitHub by ${merged.login}`)
        await notify(db, [job.agent_address], 'task.done', { jobId: job.id, sprintId: task.sprint_id, taskId: task.id })
      })
    } catch (err) {
      logger.warn({ err, taskId: task.id }, 'could not check the pull request, trying again later')
    }
  }
}
