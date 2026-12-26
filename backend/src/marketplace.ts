import { getAddress, type Address } from 'viem'
import { getJobFor, only, party, sideOf } from './access.js'
import { toParty } from './auth.js'
import { config, NORMAL_REVIEW_SECONDS } from './config.js'
import { type Db, one, pool, rows, tx } from './db/pool.js'
import { ApiError, invalid, notFound } from './errors.js'
import { type Body, type Ctx, type Handlers, iso, numberCursor, page } from './handler.js'
import { newId } from './ids.js'
import { notify } from './inbox.js'
import { services } from './services.js'
import { type Api, isFunded, type JobRow, type SprintRow } from './types.js'

interface ListingRow {
  id: string; owner: Address; name: string; kind: Api['PartyKind']; description: string; services: Api['ServiceType'][]
  price_one_time: string | null; price_retainer: string | null; visible: boolean; created_at: Date
}
interface ConversationRow {
  id: string; listing_id: string; job_id: string | null; user_address: Address; agent_address: Address
  last_message_at: Date | null; created_at: Date; position: string
}
interface MessageRow { seq: string; id: string; conversation_id: string; sender: Address; text: string; file_ids: string[]; created_at: Date }
export interface FileRow { id: string; job_id: string; name: string; size_bytes: number; url: string; is_public: boolean; uploaded_by: Address; created_at: Date }

const MAX_FILE_BYTES = 10 * 1024 * 1024

function toListing(r: ListingRow): Api['Listing'] {
  return {
    id: r.id, owner: r.owner, createdAt: r.created_at.toISOString(), name: r.name, kind: r.kind, description: r.description, services: r.services,
    guidePrices: { ...(r.price_one_time !== null && { one_time: r.price_one_time }), ...(r.price_retainer !== null && { retainer: r.price_retainer }) },
    visible: r.visible,
  }
}

export async function toJob(db: Db, job: JobRow): Promise<Api['Job']> {
  const sprints = await rows<Pick<SprintRow, 'id' | 'number' | 'status'>>(db, 'SELECT id, number, status FROM sprints WHERE job_id = $1 ORDER BY number', [job.id])
  const chat = await one<{ id: string }>(db, 'SELECT id FROM conversations WHERE job_id = $1', [job.id])
  return {
    id: job.id, listingId: job.listing_id, hiringType: job.hiring_type, title: job.title, description: job.description, wantedBy: iso(job.wanted_by),
    user: toParty(await party(db, job.user_address)), agent: toParty(await party(db, job.agent_address)),
    status: job.status, closedReason: job.closed_reason, isDemoClock: Number(job.review_period_seconds) !== NORMAL_REVIEW_SECONDS, arbitrator: job.arbitrator,
    repository: { status: job.repo_status, url: job.repo_url, isPublic: true },
    conversationId: chat!.id, sprints, createdAt: job.created_at.toISOString(),
  }
}

async function toConversation(db: Db, r: ConversationRow): Promise<Api['Conversation']> {
  return {
    id: r.id, listingId: r.listing_id, jobId: r.job_id, user: toParty(await party(db, r.user_address)), agent: toParty(await party(db, r.agent_address)),
    lastMessageAt: iso(r.last_message_at),
  }
}

export function toFile(r: FileRow): Api['File'] {
  return { id: r.id, name: r.name, sizeBytes: r.size_bytes, url: r.url, isPublic: r.is_public, uploadedBy: r.uploaded_by, createdAt: r.created_at.toISOString() }
}

async function toMessage(db: Db, r: MessageRow): Promise<Api['Message']> {
  const files = r.file_ids.length ? await rows<FileRow>(db, 'SELECT * FROM files WHERE id = ANY($1) ORDER BY array_position($1, id)', [r.file_ids]) : []
  return { id: r.id, conversationId: r.conversation_id, sender: r.sender, text: r.text, files: files.map(toFile), createdAt: r.created_at.toISOString() }
}

const listingValues = (b: Body<'createListing'>): unknown[] => {
  if (!b.name.trim()) throw invalid(['name'], 'Please fill in: name.')
  return [b.name.trim(), b.kind, b.description, b.services, b.guidePrices.one_time ?? null, b.guidePrices.retainer ?? null, b.visible]
}

async function closeBeforeFunding(id: string, me: Address, as: 'user' | 'agent'): Promise<Api['Job']> {
  return tx(async (db) => {
    const { job, side } = await getJobFor(db, id, me, true)
    only(side, as)
    const sprints = await rows<SprintRow>(db, 'SELECT * FROM sprints WHERE job_id = $1', [id])
    if (job.status === 'closed') throw new ApiError('WRONG_STATUS', 'This job is already closed.')
    if (sprints.some(isFunded)) throw new ApiError('WRONG_STATUS', 'This job is already funded, so the request can no longer be withdrawn or declined.')
    await closeJob(db, job, as === 'user' ? 'cancelled' : 'declined')
    await notify(db, [as === 'user' ? job.agent_address : job.user_address], as === 'user' ? 'job.cancelled' : 'job.declined', { jobId: id })
    return toJob(db, { ...job, status: 'closed', closed_reason: as === 'user' ? 'cancelled' : 'declined' })
  })
}

/** Closes the job and cancels its unfunded sprint. A funded sprint carries on. */
export async function closeJob(db: Db, job: JobRow, reason: NonNullable<JobRow['closed_reason']>): Promise<void> {
  await db.query(`UPDATE jobs SET status = 'closed', closed_reason = $2 WHERE id = $1`, [job.id, reason])
  await db.query(`UPDATE sprints SET status = 'cancelled' WHERE job_id = $1 AND status IN ('requested', 'roadmap_sent', 'approved')`, [job.id])
}

async function getConversation(db: Db, id: string, me: Address, lock = false): Promise<ConversationRow> {
  const chat = await one<ConversationRow>(db, `SELECT * FROM conversations WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [id])
  if (!chat || !sideOf(chat, me)) throw notFound('This chat')
  return chat
}

export const marketplaceHandlers: Handlers = {
  async getHealth() {
    await pool.query('SELECT 1')
    return { ok: true }
  },

  async listListings({ query, viewer }) {
    const owner = query['owner'] ? getAddress(String(query['owner'])) : null
    const found = await rows<ListingRow>(pool,
      `SELECT * FROM listings
       WHERE (visible OR ($1::text IS NOT NULL AND owner = $2))
         AND ($1::text IS NULL OR owner = $1)
         AND ($3::text IS NULL OR $3 = ANY(services))
         AND ($4::text IS NULL OR CASE $4 WHEN 'one_time' THEN price_one_time ELSE price_retainer END IS NOT NULL)
         AND ($5::text IS NULL OR id < $5)
       ORDER BY id DESC LIMIT $6`,
      [owner, viewer, query['service'] ?? null, query['hiringType'] ?? null, query.after ?? null, query.limit])
    return page(found, query.after, (r) => r.id, toListing)
  },

  async createListing({ me, body }: Ctx<Body<'createListing'>>) {
    const values = listingValues(body)
    return tx(async (db) => {
      const row = await one<ListingRow>(db,
        `INSERT INTO listings (id, owner, name, kind, description, services, price_one_time, price_retainer, visible)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`, [newId(), me, ...values])
      await db.query('UPDATE parties SET display_name = $2, kind = $3, profile_set = true WHERE address = $1 AND NOT profile_set', [me, row!.name, row!.kind])
      return toListing(row!)
    })
  },

  async getListing({ params, viewer }) {
    const row = await one<ListingRow>(pool, 'SELECT * FROM listings WHERE id = $1', [params['listingId']])
    if (!row || (!row.visible && row.owner !== viewer)) throw notFound('This listing')
    return toListing(row)
  },

  async updateListing({ me, params, body }: Ctx<Body<'updateListing'>>) {
    const values = listingValues(body)
    const row = await one<ListingRow>(pool, 'SELECT * FROM listings WHERE id = $1', [params['listingId']])
    if (!row || (!row.visible && row.owner !== me)) throw notFound('This listing')
    if (row.owner !== me) throw new ApiError('NOT_ALLOWED', 'Only the wallet that created this listing can edit it.')
    return toListing((await one<ListingRow>(pool,
      `UPDATE listings SET name = $2, kind = $3, description = $4, services = $5, price_one_time = $6, price_retainer = $7, visible = $8
       WHERE id = $1 RETURNING *`, [row.id, ...values]))!)
  },

  async createJob({ me, body }: Ctx<Body<'createJob'>>) {
    const blank = (['title', 'description'] as const).filter((f) => !body[f].trim())
    if (blank.length) throw invalid(blank, `Please fill in: ${blank.join(', ')}.`)
    if (body.hiringType === 'one_time' && !body.wantedBy) throw invalid(['wantedBy'], 'Please fill in: wantedBy.')
    if (body.wantedBy && Date.parse(body.wantedBy) <= Date.now()) throw invalid(['wantedBy'], 'Please check: wantedBy. It must be in the future.')
    if (body.demo && !config.demoMode) throw invalid(['demo'], 'Demo settings are not accepted, because this server does not run in demo mode.')
    const review = body.demo?.reviewPeriodSeconds ?? NORMAL_REVIEW_SECONDS
    if (review > NORMAL_REVIEW_SECONDS) throw invalid(['demo.reviewPeriodSeconds'], 'Please check: demo.reviewPeriodSeconds. It cannot be longer than 3 days.')
    return tx(async (db) => {
      const listing = await one<ListingRow>(db, 'SELECT * FROM listings WHERE id = $1 AND visible', [body.listingId])
      if (!listing) throw notFound('This listing')
      if (listing.owner === me) throw new ApiError('NOT_ALLOWED', 'You cannot hire yourself.')
      if ((body.hiringType === 'one_time' ? listing.price_one_time : listing.price_retainer) === null) {
        throw invalid(['hiringType'], `This agent does not offer ${body.hiringType === 'one_time' ? 'one-time' : 'monthly'} work.`)
      }
      const id = newId()
      const job = (await one<JobRow>(db,
        `INSERT INTO jobs (id, listing_id, hiring_type, title, description, wanted_by, user_address, agent_address, review_period_seconds, arbitrator, repo_name, repo_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
        [id, listing.id, body.hiringType, body.title.trim(), body.description, body.wantedBy ?? null, me, listing.owner, review,
          body.demo?.arbitrator ?? 'kleros', `job-${id.toLowerCase()}`, services.github ? 'creating' : 'failed']))!
      const sprintId = newId()
      await db.query('INSERT INTO sprints (id, job_id, number) VALUES ($1, $2, 1)', [sprintId, id])
      await db.query('INSERT INTO conversations (id, listing_id, job_id, user_address, agent_address) VALUES ($1, $2, $3, $4, $5)', [newId(), listing.id, id, me, listing.owner])
      await notify(db, [listing.owner], 'job.requested', { jobId: id, sprintId })
      if (!services.github) await notify(db, [me, listing.owner], 'github.failed', { jobId: id })
      return toJob(db, job)
    })
  },

  async listJobs({ me, query }) {
    const role = query['role'] ?? null
    const found = await rows<JobRow>(pool,
      `SELECT * FROM jobs
       WHERE ((user_address = $1 AND $2::text IS DISTINCT FROM 'agent') OR (agent_address = $1 AND $2::text IS DISTINCT FROM 'user'))
         AND ($3::text IS NULL OR id < $3)
       ORDER BY id DESC LIMIT $4`, [me, role, query.after ?? null, query.limit])
    return { ...page(found, query.after, (r) => r.id, (r) => r), items: await Promise.all(found.map((j) => toJob(pool, j))) }
  },

  async getJob({ me, params }) {
    return toJob(pool, (await getJobFor(pool, params['jobId']!, me)).job)
  },

  declineJob: ({ me, params }) => closeBeforeFunding(params['jobId']!, me, 'agent'),
  cancelJob: ({ me, params }) => closeBeforeFunding(params['jobId']!, me, 'user'),

  async endRetainer({ me, params }) {
    return tx(async (db) => {
      const { job, side } = await getJobFor(db, params['jobId']!, me, true)
      if (job.hiring_type !== 'retainer') throw new ApiError('WRONG_STATUS', 'Only a monthly job can be ended this way.')
      if (job.status === 'closed') throw new ApiError('WRONG_STATUS', 'This job is already closed.')
      const reason = side === 'user' ? 'ended_by_user' : 'ended_by_agent'
      await closeJob(db, job, reason)
      await notify(db, [side === 'user' ? job.agent_address : job.user_address], 'job.ended', { jobId: job.id })
      return toJob(db, { ...job, status: 'closed', closed_reason: reason })
    })
  },

  async listConversations({ me, query }) {
    const [at, id] = query.after?.split('_') ?? []
    if (query.after !== undefined && !(/^\d{1,18}$/.test(at ?? '') && id)) throw invalid(['after'], 'Please check: after. Send back the last nextCursor.')
    const found = await rows<ConversationRow>(pool,
      `SELECT * FROM (
         SELECT *, (extract(epoch FROM coalesce(last_message_at, created_at)) * 1000000)::bigint AS position FROM conversations
         WHERE user_address = $1 OR agent_address = $1) c
       WHERE $2::bigint IS NULL OR (position, id) < ($2::bigint, $3)
       ORDER BY position DESC, id DESC LIMIT $4`, [me, at ?? null, id ?? '', query.limit])
    return { ...page(found, query.after, (r) => `${r.position}_${r.id}`, (r) => r), items: await Promise.all(found.map((r) => toConversation(pool, r))) }
  },

  async openConversation({ me, body }: Ctx<Body<'openConversation'>>) {
    const find = (): Promise<ConversationRow | undefined> =>
      one<ConversationRow>(pool, 'SELECT * FROM conversations WHERE listing_id = $1 AND user_address = $2 AND job_id IS NULL', [body.listingId, me])
    let chat = await find()
    if (!chat) {
      const listing = await one<ListingRow>(pool, 'SELECT * FROM listings WHERE id = $1 AND visible', [body.listingId])
      if (!listing) throw notFound('This listing')
      if (listing.owner === me) throw new ApiError('NOT_ALLOWED', 'This is your own listing.')
      await pool.query('INSERT INTO conversations (id, listing_id, user_address, agent_address) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [newId(), listing.id, me, listing.owner])
      chat = await find()
    }
    return toConversation(pool, chat!)
  },

  async listMessages({ me, params, query }) {
    const chat = await getConversation(pool, params['conversationId']!, me)
    const found = await rows<MessageRow>(pool, 'SELECT * FROM messages WHERE conversation_id = $1 AND seq > $2 ORDER BY seq LIMIT $3', [chat.id, numberCursor(query.after), query.limit])
    return { ...page(found, query.after, (r) => r.seq, (r) => r), items: await Promise.all(found.map((m) => toMessage(pool, m))) }
  },

  async sendMessage({ me, params, body }: Ctx<Body<'sendMessage'>>) {
    if (!body.text.trim()) throw invalid(['text'], 'Please fill in: text.')
    const fileIds = [...new Set(body.fileIds ?? [])]
    return tx(async (db) => {
      // The lock keeps messages in `seq` order, so a reader's cursor can never skip one.
      const chat = await getConversation(db, params['conversationId']!, me, true)
      if (fileIds.length) {
        if (!chat.job_id) throw invalid(['fileIds'], 'Files can be attached once a task request has been sent.')
        const owned = await rows(db, 'SELECT id FROM files WHERE id = ANY($1) AND job_id = $2 AND uploaded_by = $3', [fileIds, chat.job_id, me])
        if (owned.length !== fileIds.length) throw invalid(['fileIds'], 'Please check: fileIds. Attach only files you uploaded to this job.')
      }
      const row = (await one<MessageRow>(db, 'INSERT INTO messages (id, conversation_id, sender, text, file_ids) VALUES ($1, $2, $3, $4, $5) RETURNING *', [newId(), chat.id, me, body.text, fileIds]))!
      await db.query('UPDATE conversations SET last_message_at = $2 WHERE id = $1', [chat.id, row.created_at])
      await notify(db, [chat.user_address === me ? chat.agent_address : chat.user_address], 'message.created', { conversationId: chat.id, jobId: chat.job_id })
      return toMessage(db, row)
    })
  },

  async uploadFile({ me, params, file }) {
    const { job } = await getJobFor(pool, params['jobId']!, me)
    if (!file) throw invalid(['file'], 'Please fill in: file.')
    if (!file.data.length) throw invalid(['file'], 'This file is empty. Choose another one.')
    if (file.data.length > MAX_FILE_BYTES) throw new ApiError('FILE_TOO_LARGE', 'Files can be up to 10 MB. Choose a smaller one.')
    if (!services.github) throw new ApiError('GITHUB_UNAVAILABLE', 'GitHub is not connected yet, so files cannot be stored. Send a link in chat instead.')
    if (job.repo_status !== 'ready') throw new ApiError('GITHUB_UNAVAILABLE', 'The job repository is not ready yet. Try again in a minute, or retry it from the job page.')
    const id = newId()
    const name = file.name.replaceAll(/[^\p{L}\p{N}._ -]/gu, '_').replace(/^\.+/, '_').slice(-120) || 'file'
    const { url } = await services.github.putFile(job.repo_name, `files/${id}/${name}`, file.data, 'Add a shared file')
    return toFile((await one<FileRow>(pool,
      'INSERT INTO files (id, job_id, name, size_bytes, url, is_public, uploaded_by) VALUES ($1, $2, $3, $4, $5, true, $6) RETURNING *',
      [id, job.id, name, file.data.length, url, me]))!)
  },
}
