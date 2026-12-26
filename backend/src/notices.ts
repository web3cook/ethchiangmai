import { pool, rows, tx } from './db/pool.js'
import { lockJob } from './access.js'
import { notify } from './inbox.js'

/** Warns once, when less than a day or a fifth of the period is left, whichever is shorter. */
export async function sendDeadlineNotices(): Promise<void> {
  const found = await rows<{ id: string; job_id: string; status: 'active' | 'in_review' }>(pool,
    `SELECT s.id, s.job_id, s.status FROM sprints s JOIN jobs j ON j.id = s.job_id
     WHERE (s.status = 'active' AND NOT s.deadline_notice AND s.deadline > now()
              AND s.deadline - now() < least(interval '1 day', (s.deadline - s.funded_at) / 5))
        OR (s.status = 'in_review' AND NOT s.review_notice AND s.review_ends_at > now()
              AND s.review_ends_at - now() < least(interval '1 day', make_interval(secs => j.review_period_seconds) / 5))`)
  for (const s of found) {
    await tx(async (db) => {
      const job = await lockJob(db, s.job_id)
      const flag = s.status === 'active' ? 'deadline_notice' : 'review_notice'
      const fresh = await db.query(`UPDATE sprints SET ${flag} = true WHERE id = $1 AND NOT ${flag} AND status = $2`, [s.id, s.status])
      if (!fresh.rowCount) return
      if (s.status === 'active') await notify(db, [job.user_address, job.agent_address], 'sprint.deadline_soon', { jobId: job.id, sprintId: s.id })
      else await notify(db, [job.user_address], 'sprint.review_ending_soon', { jobId: job.id, sprintId: s.id })
    })
  }
}
