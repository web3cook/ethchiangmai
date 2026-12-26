import { createHmac, randomBytes } from 'node:crypto'
import { one, pool, rows } from './db/pool.js'
import { notFound } from './errors.js'
import { type Body, type Ctx, type Handlers, httpUrl, numberCursor, page } from './handler.js'
import { logger } from './logger.js'
import type { Api, EventType } from './types.js'
import { fetchWithTimeout } from './utils/fetchWithTimeout.js'

interface InboxRow {
  seq: string; event_id: string; recipient: string; type: EventType; job_id: string | null; sprint_id: string | null; roadmap_id: string | null
  task_id: string | null; conversation_id: string | null; created_at: Date
}
interface WebhookRow { address: string; url: string; secret: string; status: 'active' | 'stopped'; failures: number }

const TIMEOUT_MS = 5000
const MAX_FAILURES = 3

const toWebhook = (w: WebhookRow): Api['Webhook'] => ({ url: w.url, status: w.status, failuresInARow: w.failures })

function toEvent(r: InboxRow): Api['InboxEvent'] {
  return {
    eventId: r.event_id, type: r.type, jobId: r.job_id, sprintId: r.sprint_id, roadmapId: r.roadmap_id, taskId: r.task_id,
    conversationId: r.conversation_id, createdAt: r.created_at.toISOString(),
  }
}

export const inboxHandlers: Handlers = {
  async listInbox({ me, query }) {
    const found = await rows<InboxRow>(pool, 'SELECT * FROM inbox_events WHERE recipient = $1 AND seq > $2 ORDER BY seq LIMIT $3', [me, numberCursor(query.after), query.limit])
    return page(found, query.after, (r) => r.seq, toEvent)
  },

  async getWebhook({ me }) {
    const hook = await one<WebhookRow>(pool, 'SELECT * FROM webhooks WHERE address = $1', [me])
    if (!hook) throw notFound('A webhook for this wallet')
    return toWebhook(hook)
  },

  async setWebhook({ me, body }: Ctx<Body<'setWebhook'>>) {
    const url = httpUrl(body.url, 'url')
    const secret = randomBytes(32).toString('hex')
    const hook = await one<WebhookRow>(pool,
      `INSERT INTO webhooks (address, url, secret, status, failures) VALUES ($1, $2, $3, 'active', 0)
       ON CONFLICT (address) DO UPDATE SET url = excluded.url, secret = excluded.secret, status = 'active', failures = 0 RETURNING *`, [me, url, secret])
    return { webhook: toWebhook(hook!), secret }
  },

  async deleteWebhook({ me }) {
    await pool.query('DELETE FROM webhooks WHERE address = $1', [me])
  },
}

async function call(hook: WebhookRow, event: InboxRow): Promise<boolean> {
  const { eventId, type, jobId, createdAt } = toEvent(event)
  const body = JSON.stringify({ eventId, type, jobId, createdAt })
  const signature = createHmac('sha256', hook.secret).update(body).digest('hex')
  try {
    const res = await fetchWithTimeout(hook.url, {
      method: 'POST', body, redirect: 'manual', timeoutMs: TIMEOUT_MS, headers: { 'Content-Type': 'application/json', 'X-Signature': signature },
    })
    await res.body?.cancel()
    return res.ok
  } catch {
    return false
  }
}

const busy = new Set<string>()

/** Calls each webhook once per event. The event is marked first, so a crash can lose a call but never repeat one. */
export async function deliverWebhooks(): Promise<void> {
  const waiting = await rows<{ recipient: string }>(pool, 'SELECT DISTINCT recipient FROM inbox_events WHERE webhook_pending')
  await Promise.all(waiting.filter((w) => !busy.has(w.recipient)).map(async ({ recipient }) => {
    busy.add(recipient)
    try {
      for (;;) {
        const event = await one<InboxRow>(pool,
          `UPDATE inbox_events SET webhook_pending = false
           WHERE seq = (SELECT min(seq) FROM inbox_events WHERE recipient = $1 AND webhook_pending) RETURNING *`, [recipient])
        if (!event) return
        const hook = await one<WebhookRow>(pool, `SELECT * FROM webhooks WHERE address = $1 AND status = 'active'`, [recipient])
        if (!hook) continue
        const ok = await call(hook, event)
        // The secret check keeps a late result from touching a webhook that was registered again meanwhile.
        const after = await one<WebhookRow>(pool,
          `UPDATE webhooks SET failures = CASE WHEN $3 THEN 0 ELSE failures + 1 END,
             status = CASE WHEN NOT $3 AND failures + 1 > $4 THEN 'stopped' ELSE status END
           WHERE address = $1 AND secret = $2 RETURNING *`, [recipient, hook.secret, ok, MAX_FAILURES])
        if (after?.status === 'stopped') logger.warn({ recipient }, 'webhook stopped after repeated failures')
      }
    } finally {
      busy.delete(recipient)
    }
  }))
}
