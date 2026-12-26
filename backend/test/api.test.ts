import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { pool } from '../src/db/pool.js'
import type { Api } from '../src/types.js'
import { baseUrl, type FakeChain, hashOf, hire, inFuture, listingInput, Person, roadmapInput, sendRoadmap, start, useFakes } from './helpers.js'

let stop: () => Promise<void>
let chain: FakeChain
beforeAll(async () => { stop = await start() })
afterAll(() => stop())
beforeEach(() => { ({ chain } = useFakes()) })

const visitor = new Person()
type List<T> = { items: T[]; nextCursor: string | null }

test('health needs no login, everything private does', async () => {
  expect(await visitor.ok('GET', '/health')).toEqual({ ok: true })
  expect(await visitor.refused('GET', '/me')).toBe('NOT_LOGGED_IN')
  expect(await visitor.refused('GET', '/jobs')).toBe('NOT_LOGGED_IN')
})

test('a sign-in message works once, and only for its own wallet', async () => {
  const p = new Person()
  const { message } = await p.ok<{ message: string }>('POST', '/auth/nonce', { address: p.address.toLowerCase() })
  const wrong = await new Person().account.signMessage({ message })
  expect(await p.refused('POST', '/auth/verify', { message, signature: wrong })).toBe('INVALID_SIGNATURE')
  // The failed try used it up.
  expect(await p.refused('POST', '/auth/verify', { message, signature: await p.account.signMessage({ message }) })).toBe('INVALID_SIGNATURE')
  await p.login()
  expect(await p.ok<Api['Party']>('GET', '/me')).toMatchObject({ address: p.address, kind: 'person', displayName: `${p.address.slice(0, 6)}…${p.address.slice(-4)}` })
  expect((await p.ok<Api['Party']>('PUT', '/me', { displayName: 'Bot', kind: 'ai_agent' })).kind).toBe('ai_agent')
  const stored = await pool.query('SELECT token_hash FROM sessions')
  expect(JSON.stringify(stored.rows)).not.toContain(p.token)
})

test('an expired session is refused', async () => {
  const p = await new Person().login()
  await pool.query('UPDATE sessions SET expires_at = now() WHERE address = $1', [p.address])
  expect(await p.refused('GET', '/me')).toBe('NOT_LOGGED_IN')
})

test('only the web app origin gets CORS headers', async () => {
  const ask = (origin: string): Promise<Response> => fetch(`${baseUrl()}/webhook`, { method: 'OPTIONS', headers: { origin, 'Access-Control-Request-Method': 'PUT' } })
  const good = await ask('http://localhost:3000')
  expect(good.headers.get('access-control-allow-origin')).toBe('http://localhost:3000')
  expect(good.headers.get('access-control-allow-headers')).toContain('Authorization')
  expect(good.headers.get('access-control-allow-methods')).toMatch(/PUT.*PATCH.*DELETE/)
  expect((await ask('http://evil.example')).headers.get('access-control-allow-origin')).toBeNull()
})

test('US-01, US-13: listings can be browsed, filtered, edited by the owner only, and hidden', async () => {
  const owner = await new Person().login()
  const missing = await owner.call('POST', '/listings', { ...listingInput, name: undefined, services: [] })
  expect(missing.status).toBe(400)
  expect(missing.body.error.fields).toEqual(expect.arrayContaining(['name', 'services']))

  const made = await owner.ok<Api['Listing']>('POST', '/listings', { ...listingInput, services: ['design'], guidePrices: { one_time: '1000000' } })
  const find = async (q: string, who = visitor): Promise<string[]> => (await who.ok<List<Api['Listing']>>('GET', `/listings?${q}`)).items.map((l) => l.id)
  expect(await find('service=design')).toContain(made.id)
  expect(await find('service=design&hiringType=retainer')).not.toContain(made.id)
  expect(await find('service=marketing')).toEqual([])
  expect(await visitor.refused('GET', '/listings?service=nonsense')).toBe('INVALID_INPUT')
  // The first listing sets up a profile that was never set.
  expect((await owner.ok<Api['Party']>('GET', '/me')).kind).toBe('ai_agent')

  const other = await new Person().login()
  expect(await other.refused('PUT', `/listings/${made.id}`, listingInput)).toBe('NOT_ALLOWED')
  await owner.ok('PUT', `/listings/${made.id}`, { ...listingInput, visible: false })
  expect(await find(`owner=${owner.address}`)).toEqual([])
  expect(await find(`owner=${owner.address.toLowerCase()}`, owner)).toEqual([made.id])
  expect(await visitor.refused('GET', `/listings/${made.id}`)).toBe('NOT_FOUND')
})

test('listing pages do not repeat or skip', async () => {
  const owner = await new Person().login()
  for (let i = 0; i < 5; i++) await owner.ok('POST', '/listings', listingInput)
  const seen: string[] = []
  let after = ''
  for (;;) {
    const page = await visitor.ok<List<Api['Listing']>>('GET', `/listings?owner=${owner.address}&limit=2${after && `&after=${after}`}`)
    if (!page.items.length) { expect(page.nextCursor).toBe(after); break }
    seen.push(...page.items.map((l) => l.id))
    after = page.nextCursor!
  }
  expect(new Set(seen).size).toBe(5)
  expect(seen).toHaveLength(5)
  expect(await visitor.refused('GET', '/listings?limit=0')).toBe('INVALID_INPUT')
})

test('US-02: a request reaches both sides and names what is missing', async () => {
  const { user, agent, listing, job } = await hire()
  expect(job).toMatchObject({ status: 'open', isDemoClock: true, arbitrator: 'mock', repository: { status: 'failed', url: null, isPublic: true } })
  expect(job.sprints).toMatchObject([{ number: 1, status: 'requested' }])
  expect(await agent.events()).toContain('job.requested')
  expect(await user.events()).toContain('github.failed')
  expect((await agent.ok<List<Api['Job']>>('GET', '/jobs?role=agent')).items.map((j) => j.id)).toEqual([job.id])
  expect((await agent.ok<List<Api['Job']>>('GET', '/jobs?role=user')).items).toEqual([])

  const base = { listingId: listing.id, hiringType: 'one_time', title: 'T', description: 'D' }
  const res = await user.call('POST', '/jobs', { ...base, title: undefined })
  expect(res.body.error.fields).toEqual(['title'])
  expect((await user.call('POST', '/jobs', base)).body.error.fields).toEqual(['wantedBy'])
  expect((await user.call('POST', '/jobs', { ...base, wantedBy: inFuture(-5) })).body.error.fields).toEqual(['wantedBy'])
  expect(await agent.refused('POST', '/jobs', { ...base, wantedBy: inFuture(99) })).toBe('NOT_ALLOWED')
  const normal = await user.ok<Api['Job']>('POST', '/jobs', { ...base, wantedBy: inFuture(99) })
  expect(normal).toMatchObject({ isDemoClock: false, arbitrator: 'kleros' })

  expect(await (await new Person().login()).refused('GET', `/jobs/${job.id}`)).toBe('NOT_FOUND')
  expect(await agent.refused('POST', `/jobs/${job.id}/cancel`)).toBe('NOT_ALLOWED')
  expect(await user.ok<Api['Job']>('POST', `/jobs/${job.id}/cancel`)).toMatchObject({ status: 'closed', closedReason: 'cancelled', sprints: [{ status: 'cancelled' }] })
  expect(await user.refused('POST', `/jobs/${job.id}/cancel`)).toBe('WRONG_STATUS')
  expect(await agent.ok<Api['Job']>('POST', `/jobs/${normal.id}/decline`)).toMatchObject({ closedReason: 'declined' })
  expect(await user.events()).toContain('job.declined')
})

test('US-03: monthly hiring only where it is offered', async () => {
  const owner = await new Person().login()
  const user = await new Person().login()
  const listing = await owner.ok<Api['Listing']>('POST', '/listings', { ...listingInput, guidePrices: { one_time: '1' } })
  const res = await user.call('POST', '/jobs', { listingId: listing.id, hiringType: 'retainer', title: 'T', description: 'D' })
  expect(res.body.error.fields).toEqual(['hiringType'])
})

test('US-04, US-15: chat before and during a job, for its two sides only', async () => {
  const { user, agent, listing, job } = await hire()
  const enquiry = await user.ok<Api['Conversation']>('POST', '/conversations', { listingId: listing.id })
  expect(enquiry.jobId).toBeNull()
  expect((await user.ok<Api['Conversation']>('POST', '/conversations', { listingId: listing.id })).id).toBe(enquiry.id)
  expect(await agent.refused('POST', '/conversations', { listingId: listing.id })).toBe('NOT_ALLOWED')

  const chat = `/conversations/${job.conversationId}/messages`
  const first = await user.ok<Api['Message']>('POST', chat, { text: 'Hello' })
  await agent.ok('POST', chat, { text: 'Hi, I am an agent' })
  const page = await agent.ok<List<Api['Message']>>('GET', chat)
  expect(page.items.map((m) => [m.sender, m.text])).toEqual([[user.address, 'Hello'], [agent.address, 'Hi, I am an agent']])
  expect(page.items[0]).toEqual(first)

  // Polling with the cursor returns only what is new.
  expect((await user.ok<List<Api['Message']>>('GET', `${chat}?after=${page.nextCursor}`)).items).toEqual([])
  await agent.ok('POST', chat, { text: 'One more' })
  expect((await user.ok<List<Api['Message']>>('GET', `${chat}?after=${page.nextCursor}`)).items.map((m) => m.text)).toEqual(['One more'])

  const event = (await agent.ok<List<Api['InboxEvent']>>('GET', '/inbox')).items.find((e) => e.type === 'message.created')
  expect(event).toMatchObject({ conversationId: job.conversationId, jobId: job.id })
  const chats = await user.ok<List<Api['Conversation']>>('GET', '/conversations?limit=1')
  expect(chats.items[0]!.id).toBe(job.conversationId)
  expect((await user.ok<List<Api['Conversation']>>('GET', `/conversations?after=${chats.nextCursor}`)).items.map((c) => c.id)).toEqual([enquiry.id])

  const stranger = await new Person().login()
  expect(await stranger.refused('GET', chat)).toBe('NOT_FOUND')
  expect(await stranger.refused('POST', chat, { text: 'x' })).toBe('NOT_FOUND')
  expect(await user.refused('POST', chat, { text: '   ' })).toBe('INVALID_INPUT')
  expect(await user.refused('POST', chat, { text: 'zero \u0000 byte' })).toBe('INVALID_INPUT')
  expect(await user.refused('POST', `/conversations/${enquiry.id}/messages`, { text: 'x', fileIds: [job.id] })).toBe('INVALID_INPUT')
})

test('messages sent at the same time are never missed by a reader', async () => {
  const { user, agent, job } = await hire()
  const chat = `/conversations/${job.conversationId}/messages`
  const seen: string[] = []
  let after: string | null = null
  const read = async (): Promise<void> => {
    const page: List<Api['Message']> = await user.ok('GET', `${chat}${after ? `?after=${after}` : ''}`)
    seen.push(...page.items.map((m) => m.id))
    after = page.nextCursor
  }
  const sends = Promise.all(Array.from({ length: 30 }, (_, i) => (i % 2 ? user : agent).ok('POST', chat, { text: `m${i}` })))
  for (let i = 0; i < 10; i++) await read()
  await sends
  await read()
  expect(seen).toHaveLength(30)
  expect(new Set(seen).size).toBe(30)
})

test('files say clearly that GitHub is not connected', async () => {
  const { user, job } = await hire()
  const form = new FormData()
  form.append('file', new Blob(['hi']), 'a.txt')
  expect(await user.refused('POST', `/jobs/${job.id}/files`, form)).toBe('GITHUB_UNAVAILABLE')
  expect(await user.refused('POST', `/sprints/${job.sprints[0]!.id}/issues/retry`)).toBe('GITHUB_UNAVAILABLE')
})

test('US-14: a roadmap is hidden until it is signed, and the signature must be right', async () => {
  const { user, agent, job } = await hire()
  const path = `/jobs/${job.id}/roadmaps`
  const bad = roadmapInput(['0'], { fundBy: inFuture(4000) })
  const res = await agent.call('POST', path, bad)
  expect(res.body.error.fields).toEqual(expect.arrayContaining(['fundBy', 'tasks.0.cost']))
  expect((await agent.call('POST', path, { ...bad, goal: undefined })).body.error.fields).toEqual(['goal'])
  expect(await user.refused('POST', path, roadmapInput(['5']))).toBe('NOT_ALLOWED')

  const draft = await agent.ok<Api['Roadmap']>('POST', path, roadmapInput(['60000000000000000000', '40000000000000000001']))
  expect(draft).toMatchObject({ version: 1, status: 'unsigned', jobCost: '100000000000000000001', platformFee: '1000000000000000000', signature: null })
  expect(draft.roadmapHash).toBe(hashOf(draft.canonicalJson))
  expect(JSON.parse(draft.canonicalJson)).toMatchObject({ roadmapId: draft.id, version: 1, goal: 'A working page', tasks: draft.tasks })
  expect(draft.terms).toMatchObject({ user: user.address, agent: agent.address, hiringType: 0, arbitrator: 1, reviewPeriod: 60, taskCosts: ['60000000000000000000', '40000000000000000001'], roadmapHash: draft.roadmapHash })
  expect(draft.terms.deadline * 1000).toBe(Date.parse(draft.deadline))

  expect((await user.ok<{ items: unknown[] }>('GET', path)).items).toEqual([])
  expect(await user.refused('GET', `/roadmaps/${draft.id}`)).toBe('NOT_FOUND')
  const sign = `/roadmaps/${draft.id}/signature`
  expect(await agent.refused('POST', sign, { signature: await user.sign(draft.terms, chain.escrow) })).toBe('INVALID_SIGNATURE')
  expect(await agent.refused('POST', sign, { signature: await agent.sign({ ...draft.terms, taskCosts: ['1', '1'] }, chain.escrow) })).toBe('INVALID_SIGNATURE')
  expect(await agent.refused('POST', sign, { signature: await agent.sign(draft.terms, user.address) })).toBe('INVALID_SIGNATURE')
  const signature = await agent.sign(draft.terms, chain.escrow)
  expect(await agent.ok<Api['Roadmap']>('POST', sign, { signature })).toMatchObject({ status: 'sent', signature })
  await agent.ok('POST', sign, { signature }) // sending it twice is harmless
  expect((await user.events()).filter((e) => e === 'roadmap.sent')).toHaveLength(1)
  expect((await user.ok<Api['Job']>('GET', `/jobs/${job.id}`)).sprints[0]!.status).toBe('roadmap_sent')
})

test('US-05: approve, ask for changes, reject, and a new version clears an approval', async () => {
  const { user, agent, job } = await hire()
  const v1 = await sendRoadmap(agent, job.id, chain.escrow, roadmapInput(['1000000', '2000000']))
  expect(await agent.refused('POST', `/roadmaps/${v1.id}/approve`)).toBe('NOT_ALLOWED')
  expect(await user.ok<Api['Funding']>('POST', `/roadmaps/${v1.id}/approve`)).toMatchObject({
    escrowAddress: chain.escrow, terms: v1.terms, agentSignature: v1.signature, jobCost: '3000000', platformFee: '0', total: '3000000',
  })
  const v2 = await sendRoadmap(agent, job.id, chain.escrow, roadmapInput(['4000000']))
  expect(v2.version).toBe(2)
  expect(await user.refused('POST', `/roadmaps/${v1.id}/approve`)).toBe('OUTDATED_ROADMAP')
  expect((await user.ok<Api['Sprint']>('GET', `/sprints/${v2.sprintId}`))).toMatchObject({ status: 'roadmap_sent', roadmapId: v2.id, tasks: [] })

  expect(await user.refused('POST', `/roadmaps/${v2.id}/request-changes`, {})).toBe('INVALID_INPUT')
  expect(await user.ok('POST', `/roadmaps/${v2.id}/request-changes`, { comment: 'Cheaper' })).toMatchObject({ status: 'changes_requested', comment: 'Cheaper' })
  expect(await user.refused('POST', `/roadmaps/${v2.id}/approve`)).toBe('WRONG_STATUS')
  const v3 = await sendRoadmap(agent, job.id, chain.escrow, roadmapInput(['3000000']))
  expect(await user.ok('POST', `/roadmaps/${v3.id}/reject`, { comment: 'No' })).toMatchObject({ status: 'rejected' })
  expect(await user.ok('GET', `/jobs/${job.id}`)).toMatchObject({ status: 'closed', closedReason: 'rejected' })
  expect(await agent.refused('POST', `/jobs/${job.id}/roadmaps`, roadmapInput(['1']))).toBe('WRONG_STATUS')
  expect(await agent.events()).toEqual(expect.arrayContaining(['roadmap.approved', 'roadmap.changes_requested', 'roadmap.rejected']))
})

test('an old draft cannot replace a newer signed version, and an expired offer cannot be approved', async () => {
  const { user, agent, job } = await hire()
  const draft = await agent.ok<Api['Roadmap']>('POST', `/jobs/${job.id}/roadmaps`, roadmapInput(['1']))
  const newer = await sendRoadmap(agent, job.id, chain.escrow, roadmapInput(['2']))
  expect(await agent.refused('POST', `/roadmaps/${draft.id}/signature`, { signature: await agent.sign(draft.terms, chain.escrow) })).toBe('OUTDATED_ROADMAP')
  chain.usedNonces.add(newer.terms.nonce)
  expect(await user.refused('POST', `/roadmaps/${newer.id}/approve`)).toBe('OUTDATED_ROADMAP')
  await pool.query('UPDATE roadmaps SET fund_by = now() WHERE id = $1', [newer.id])
  expect(await user.refused('POST', `/roadmaps/${newer.id}/approve`)).toBe('DEADLINE_PASSED')
})
