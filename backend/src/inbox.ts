import type { Address } from 'viem'
import { type Db } from './db/pool.js'
import { newId } from './ids.js'
import type { EventType } from './types.js'

export interface EventRefs {
  jobId?: string | null
  sprintId?: string | null
  roadmapId?: string | null
  taskId?: string | null
  conversationId?: string | null
}

/**
 * Adds an event to each recipient's inbox. Call this last in a transaction.
 * The lock makes events become visible in `seq` order, so a reader's cursor can never skip one.
 */
export async function notify(db: Db, to: Address[], type: EventType, refs: EventRefs): Promise<void> {
  await db.query('SELECT pg_advisory_xact_lock(7002)')
  for (const recipient of to) {
    await db.query(
      `INSERT INTO inbox_events (event_id, recipient, type, job_id, sprint_id, roadmap_id, task_id, conversation_id, webhook_pending)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, EXISTS (SELECT 1 FROM webhooks WHERE address = $2 AND status = 'active'))`,
      [newId(), recipient, type, refs.jobId ?? null, refs.sprintId ?? null, refs.roadmapId ?? null, refs.taskId ?? null, refs.conversationId ?? null],
    )
  }
}
