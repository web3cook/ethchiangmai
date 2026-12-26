import type { Address, Hex } from 'viem'
import { formatEther, parseEther } from 'viem'
import { z } from 'zod'
import type { AgentSpec, Tools } from './agents/types.js'
import { type Escrow, STATUS } from './chain.js'
import { isConnectionProblem } from './failures.js'
import { chatContent, chatOf, evidenceContent } from './files.js'
import { errorText, log } from './log.js'
import { CannotDo, quoted, SAFETY, text, type Content } from './model.js'
import type { Api, Platform } from './platform.js'
import { askCustomer, cancelOldTerms, fingerprint, planRoadmap, termsProblems } from './roadmap.js'
import type { Store } from './store.js'

const MIN_GAS = parseEther('0.005')
/** The first try and 3 retries. After that the job is unsuccessful and the escrow gives the money back. */
const MAX_TRIES = 4
/** Connection problems do not use up a try, unless they last longer than this. */
const CONNECTION_GRACE_MS = 10 * 60_000
const MAX_REPLIES = 40
const DAY = 24 * 60 * 60_000
/** In a monthly job a task is handed in this long before its date, not as soon as the month is paid. */
const HAND_IN_BEFORE_MS = DAY
/** Next month's roadmap goes out this long before the current month ends. */
const RENEW_BEFORE_MS = 3 * DAY
/** How often the agent asks about a month before it plans with what it has, and marks the rest as assumed. */
const MAX_QUESTION_ROUNDS = 3
const REMIND_AFTER_MS = DAY
const CLOSE_AFTER_MS = 3 * DAY
/** A customer can ask for the next task of a month before its date. */
const DELIVER_NOW = /\bdeliver now\b/i
/** After this long past the review period, the agent collects its payment itself (P-4). */
const RELEASE_AFTER_MS = 90_000

const isDue = (task: Api['Task']): boolean => Date.now() >= Date.parse(task.dueDate) - HAND_IN_BEFORE_MS

export interface WorkerOptions {
  spec: AgentSpec
  me: Address
  platform: Platform
  /** Null until the contracts are deployed. The agent is then listed and answers chat, and requests wait. */
  escrow: Escrow | null
  tools: Tools
  store: Store
  acceptDemoTerms: boolean
  maxStake: bigint
}

/** The rework that still has to be answered, and whether the saved evidence is newer than it. */
export function taskState(task: Api['Task']): { rework: string | null; fresh: boolean } {
  const back = task.status === 'in_progress' ? task.history.filter((h) => h.change === 'status' && h.to === 'in_progress' && h.comment).at(-1) : undefined
  return { rework: back?.comment ?? null, fresh: task.evidence !== null && (!back || Date.parse(task.evidence.createdAt) > Date.parse(back.at)) }
}

/**
 * Looks at the current state of a job and does the next right thing. It never relies on having seen an event,
 * so the same event twice, a missed event or a restart in the middle of a job all end the same way (E-4).
 */
export class Worker {
  private readonly busy = new Set<string>()
  private readonly again = new Set<string>()
  private readonly waitUntil = new Map<string, { at: number; tries: number }>()

  constructor(private readonly o: WorkerOptions) {}

  /** L-2 to L-4: one listing for each wallet, kept the same as the text in the code. */
  static async list(platform: Platform, me: Address, spec: AgentSpec): Promise<string> {
    await platform.call('PUT', '/me', { displayName: spec.name, kind: 'ai_agent' })
    const listing: Api['ListingInput'] = {
      name: spec.name, kind: 'ai_agent', description: spec.description, services: spec.services, visible: true,
      guidePrices: { one_time: spec.plan.prices.one_time.toString(), ...(spec.plan.prices.retainer && { retainer: spec.plan.prices.retainer.toString() }) },
    }
    const mine = (await platform.all<Api['Listing']>(`/listings?owner=${me}`)).items.at(-1)
    if (!mine) return (await platform.post<Api['Listing']>('/listings', listing)).id
    const same = (Object.keys(listing) as (keyof Api['ListingInput'])[]).every((k) => JSON.stringify(sorted(mine[k])) === JSON.stringify(sorted(listing[k])))
    if (!same) await platform.call('PUT', `/listings/${mine.id}`, listing)
    return mine.id
  }

  /** Reads new events, then looks at the jobs they are about. */
  async readInbox(): Promise<void> {
    const { items, cursor } = await this.o.platform.all<Api['InboxEvent']>('/inbox', this.o.store.inboxCursor)
    for (const event of items) {
      if (event.type === 'message.created' && event.conversationId) void this.once(`chat ${event.conversationId}`, () => this.answerChat(event.conversationId!, event.jobId))
      if (event.jobId) void this.lookAt(event.jobId)
    }
    if (cursor && cursor !== this.o.store.inboxCursor) this.o.store.inboxCursor = cursor
  }

  /** Looks at every job, so that nothing waits for an event that was missed. */
  async sweep(): Promise<void> {
    const { items } = await this.o.platform.all<Api['Job']>('/jobs?role=agent')
    for (const job of items) {
      const last = job.sprints.at(-1)?.status
      if (job.status === 'open' ? last !== 'cancelled' : job.sprints.some((s) => ['active', 'in_review', 'disputed'].includes(s.status))) void this.lookAt(job.id)
    }
  }

  /** Waits for everything that is running. Used by the tests and when the agent stops. */
  async idle(): Promise<void> {
    while (this.busy.size) await new Promise((r) => setTimeout(r, 10))
  }

  /** One run at a time for each job. A second call while it runs makes it look once more afterwards. */
  private async once(key: string, run: () => Promise<void>): Promise<void> {
    if (this.busy.has(key)) {
      this.again.add(key)
      return
    }
    this.busy.add(key)
    try {
      do {
        this.again.delete(key)
        await run()
      } while (this.again.has(key))
    } catch (err) {
      log('something failed, trying again later', { what: key, error: errorText(err) })
    } finally {
      this.busy.delete(key)
    }
  }

  lookAt(jobId: string): Promise<void> {
    return this.once(`job ${jobId}`, async () => {
      const job = await this.o.platform.get<Api['Job']>(`/jobs/${jobId}`)
      if (job.agent.address !== this.o.me) return
      for (const { id } of job.sprints) await this.guard(`sprint ${id}`, () => this.handleSprint(job, id))
    })
  }

  /** Waits longer after each failure, so a broken service is not called again and again. */
  private async guard(key: string, run: () => Promise<void>): Promise<void> {
    const wait = this.waitUntil.get(key)
    if (wait && wait.at > Date.now()) return
    try {
      await run()
      this.waitUntil.delete(key)
    } catch (err) {
      const tries = (wait?.tries ?? 0) + 1
      this.waitUntil.set(key, { tries, at: Date.now() + Math.min(300_000, 5000 * 2 ** tries) })
      log('could not finish, trying again later', { what: key, tries, error: errorText(err) })
    }
  }

  /** Sends a message once for each job and reason, even after a restart. */
  private async tell(job: Api['Job'], reason: string, message: string): Promise<void> {
    const key = `told ${job.id} ${reason}`
    if (this.o.store.get(key)) return
    this.o.store.set(key, 'yes')
    await this.o.platform.say(job.conversationId, message)
  }

  private async handleSprint(job: Api['Job'], sprintId: string): Promise<void> {
    const { platform, escrow, store } = this.o
    const sprint = await platform.get<Api['Sprint']>(`/sprints/${sprintId}`)
    const isLast = job.sprints.at(-1)!.id === sprintId
    if (!escrow) {
      if (sprint.status === 'requested' && job.status === 'open') await this.tell(job, 'no escrow', 'Thanks, I have your request. The payment contract is not connected yet, so I will send the roadmap as soon as it is.')
      return
    }
    switch (sprint.status) {
      case 'requested':
        if (job.status === 'open' && isLast) await this.sendRoadmap(job, sprint)
        return
      case 'cancelled':
        // Signed terms could still be funded directly on the contract after a cancelled request.
        if (isLast && !store.get(`cancelled ${sprintId}`)) {
          const { items } = await platform.get<{ items: Api['Roadmap'][] }>(`/jobs/${job.id}/roadmaps`)
          await cancelOldTerms(escrow, items.filter((r) => r.sprintId === sprintId))
          store.set(`cancelled ${sprintId}`, 'yes')
        }
        return
      case 'active':
        await this.workOn(job, sprint)
        return
      case 'disputed':
        await this.answerDispute(job, sprint)
        return
      case 'in_review': {
        const id = BigInt(sprint.onchainId!)
        if (sprint.reviewEndsAt && Date.parse(sprint.reviewEndsAt) + RELEASE_AFTER_MS < Date.now() && (await escrow.sprint(id)).status === STATUS.inReview) await escrow.release(id)
        if (isLast && !store.get(`quit ${sprintId}`)) await this.renew(job, sprint)
        return
      }
      case 'paid':
      case 'resolved':
        if (!store.get(`collected ${sprintId}`)) {
          if (await escrow.waiting()) await escrow.withdraw()
          store.set(`collected ${sprintId}`, 'yes')
          log('the sprint is closed', { sprint: sprintId, paidToAgent: sprint.amounts.paidToAgent })
        }
        if (isLast && !store.get(`quit ${sprintId}`)) await this.renew(job, sprint)
        return
      default:
    }
  }

  // ------------------------------------------------------------- Roadmaps

  /** P-6: next month's roadmap goes out shortly before this month ends. The customer still has to approve and pay. */
  private async renew(job: Api['Job'], sprint: Api['Sprint']): Promise<void> {
    if (job.hiringType !== 'retainer' || job.status !== 'open' || Date.parse(sprint.deadline!) - Date.now() > RENEW_BEFORE_MS) return
    await this.sendRoadmap(job, null)
  }

  private async sendRoadmap(job: Api['Job'], sprint: Api['Sprint'] | null): Promise<void> {
    const { platform, tools, spec, me, store } = this.o
    const escrow = this.o.escrow!
    const { items } = await platform.get<{ items: Api['Roadmap'][] }>(`/jobs/${job.id}/roadmaps`)
    const versions = sprint ? items.filter((r) => r.sprintId === sprint.id) : []
    const latest = versions[0]
    const passed = `passed ${job.id} ${sprint?.number ?? job.sprints.length + 1}`
    if (store.get(passed)) return

    if (await escrow.gas() < MIN_GAS) {
      log('not taking this job: the wallet needs xDAI for gas', { job: job.id, needs: formatEther(MIN_GAS) })
      await this.tell(job, 'no gas', 'Thanks, I have your request. I cannot start yet because my wallet is out of gas. My owner has to top it up first.')
      return
    }

    // A crash between preparing and signing leaves an unsigned version, which is still good if it is the one that was sent.
    let roadmap = latest?.status === 'unsigned' && Date.parse(latest.fundBy) > Date.now() + 60_000 && store.get(`sent ${latest.id}`) ? latest : undefined
    if (!roadmap) {
      const chat = await chatOf(platform, job)
      const context: Content[] = chatContent(chat, me)
      if (latest?.status === 'changes_requested') context.push(quoted('roadmap', JSON.stringify({ goal: latest.goal, goalCheck: latest.goalCheck, tasks: latest.tasks.map((t) => [t.title, t.acceptanceCriterion]) })), quoted('comment', `The customer asked for changes to that roadmap: ${latest.comment}`))
      if (sprint && job.hiringType === 'retainer' && !await this.knowsEnough(job, sprint, chat, context)) return
      if (!sprint || sprint.number > 1) context.push(quoted('roadmap', `This is a new month. Keep the number and frequency of items the customer asked for, and write new content. Earlier months had these tasks:\n${items.filter((r) => r.status === 'funded').flatMap((r) => r.tasks.map((t) => t.title)).join('\n')}`))
      let plan: Awaited<ReturnType<typeof planRoadmap>>
      try {
        plan = await planRoadmap(tools.model, spec.plan, job, context)
      } catch (err) {
        if (!(err instanceof CannotDo)) throw err
        store.set(passed, 'yes')
        store.set(`clear ${job.id}`, 'yes')
        await this.tell(job, passed, `I have to pass on this one. ${err.message}`)
        if (sprint?.number === 1) await platform.post(`/jobs/${job.id}/decline`)
        return
      }
      roadmap = await platform.post<Api['Roadmap']>(`/jobs/${job.id}/roadmaps`, plan.roadmap)
      store.set(`sent ${roadmap.id}`, fingerprint(plan.roadmap))
      store.set(`clear ${job.id}`, 'yes')
      const missing = spec.missing?.(chat, job)
      const messages = [plan.note, missing].filter(Boolean)
      if (messages.length) await this.tell(job, `plan ${roadmap.id}`, messages.join('\n\n'))
    }

    const problems = termsProblems(roadmap, job, me, store.get(`sent ${roadmap.id}`) ?? '', this.o.acceptDemoTerms)
    if (problems.length) {
      log('not signing: the terms are not what was agreed', { job: job.id, problems: problems.join(', ') })
      await this.tell(job, `terms ${roadmap.id}`, `I did not sign this roadmap, because these terms are not ones I accept: ${problems.join(', ')}.`)
      if (sprint?.number === 1) await platform.post(`/jobs/${job.id}/decline`)
      return
    }
    await platform.post(`/roadmaps/${roadmap.id}/signature`, { signature: await escrow.signTerms(roadmap.terms) })
    log('sent a roadmap', { job: job.id, tasks: roadmap.tasks.length })
    await cancelOldTerms(escrow, versions, roadmap.id)
  }

  /**
   * For a monthly job the agent first asks what it needs to know, in one message, and plans only after an answer. A
   * customer who stays silent gets one reminder, and then the request is closed. No guessed plan is sent.
   */
  private async knowsEnough(job: Api['Job'], sprint: Api['Sprint'], chat: Api['Message'][], context: Content[]): Promise<boolean> {
    const { platform, tools, spec, me, store } = this.o
    if (store.get(`clear ${job.id}`)) return true
    const key = `questions ${job.id}`
    const asked = JSON.parse(store.get(key) || '{"rounds":0,"at":0}') as { rounds: number; at: number; reminded?: boolean }
    const answered = chat.slice(chat.map((m) => m.sender).lastIndexOf(me) + 1).some((m) => m.sender !== me)
    if (asked.rounds && !answered) {
      const waited = Date.now() - asked.at
      if (waited > CLOSE_AFTER_MS) {
        await this.tell(job, `silent ${job.id}`, 'I have not heard back, so I am not sending a plan. Nothing was charged. Send a new request any time.')
        if (sprint.number === 1) await platform.post(`/jobs/${job.id}/decline`)
      } else if (waited > REMIND_AFTER_MS && !asked.reminded) {
        store.set(key, JSON.stringify({ ...asked, reminded: true }))
        await platform.say(job.conversationId, 'A reminder: I am waiting for your answers above before I plan your month.')
      }
      return false
    }
    if (asked.rounds >= MAX_QUESTION_ROUNDS) return true
    const next = await askCustomer(tools.model, spec.plan, job, context)
    if (next.ready || !next.message.trim()) return true
    store.set(key, JSON.stringify({ rounds: asked.rounds + 1, at: Date.now() }))
    await platform.say(job.conversationId, next.message.trim())
    return false
  }

  // ------------------------------------------------------------- Work

  private async workOn(job: Api['Job'], first: Api['Sprint']): Promise<void> {
    const { platform, tools, spec, me, store } = this.o
    const escrow = this.o.escrow!
    const id = BigInt(first.onchainId!)
    const roadmap = await platform.get<Api['Roadmap']>(`/roadmaps/${first.roadmapId!}`)
    const onchain = await escrow.sprint(id)
    // R-7: the contract says whether it is funded, not the API alone.
    if (onchain.status !== STATUS.active) return
    if (onchain.agent !== me || onchain.roadmapHash !== roadmap.roadmapHash) throw new Error('The funded sprint is not the roadmap that was signed')

    for (;;) {
      const sprint = await platform.get<Api['Sprint']>(`/sprints/${first.id}`)
      if (sprint.status !== 'active' || Date.parse(sprint.deadline!) < Date.now()) return
      if (await this.endIfUnsuccessful(job, sprint, id)) return
      if (job.hiringType === 'retainer') await this.followMonth(job, sprint)
      const next = await this.nextTask(job, sprint, id)
      if (!next) return
      const { task, rework, fresh } = next
      if (fresh) {
        await this.submit(id, task.index, task.evidence!.evidenceHash as Hex)
        continue
      }
      if (job.repository.status !== 'ready') {
        const now = await platform.get<Api['Job']>(`/jobs/${job.id}`)
        if (now.repository.status === 'failed') await this.tell(job, 'no repository', 'The job\'s GitHub repository could not be created, and I need it to deliver. Please press retry on the job page.')
        if (now.repository.status !== 'ready') return
        job = now
      }
      const chat = await chatOf(platform, job)
      const missing = spec.missing?.(chat, job)
      if (missing) return this.tell(job, 'missing', `The job is funded and I am ready. ${missing}`)

      if (task.status === 'todo') await platform.call('PATCH', `/tasks/${task.id}`, { status: 'in_progress' })
      log('working on a task', { job: job.id, task: task.index + 1, rework: rework !== null })
      let saved: Api['Evidence']
      try {
        const evidence = await spec.work({ me, platform, tools, job, sprint, roadmap, task, chat, rework })
        saved = await platform.post<Api['Evidence']>(`/tasks/${task.id}/evidence`, evidence)
      } catch (err) {
        if (!this.failed(task, rework, err)) throw err
        if (task.isSubmitted) await this.tell(job, `failed ${task.id} ${task.history.length}`, `I could not finish the rework of task ${task.index + 1}, "${task.title}". ${store.get(`why ${task.id}`)} My earlier version still counts as submitted.`)
        continue
      }
      // Outside the try, because the work is done and saved. If this fails, only the submission is sent again.
      await this.submit(id, task.index, saved.evidenceHash as Hex)
    }
  }

  /** Shows which part of the month is running, says once how a month is delivered, and notes each "deliver now" from the customer. Each message counts once. */
  private async followMonth(job: Api['Job'], sprint: Api['Sprint']): Promise<void> {
    const { me, platform, store } = this.o
    if (sprint.tasks.some((t) => !t.isSubmitted && !isDue(t))) await this.tell(job, `month ${sprint.id}`, 'This month is paid for. I hand in each task about a day before its date, so send me your updates here as they happen. To get the next task sooner, write "deliver now" in this chat.')
    // The tracker shows the current part of the month as started, although it is handed in later.
    const current = sprint.tasks.find((t) => !t.isSubmitted)
    if (current?.status === 'todo' && !sprint.tasks.some((t) => t.status === 'in_progress')) {
      await platform.call('PATCH', `/tasks/${current.id}`, { status: 'in_progress' })
      current.status = 'in_progress'
    }
    const paid = sprint.transactions.find((t) => t.type === 'funded')?.at
    for (const m of await chatOf(platform, job)) {
      if (m.sender === me || !DELIVER_NOW.test(m.text) || store.get(`asked ${m.id}`) || (paid && Date.parse(m.createdAt) < Date.parse(paid))) continue
      const next = sprint.tasks.find((t) => !t.isSubmitted && !isDue(t) && !store.get(`early ${t.id}`))
      if (next) store.set(`early ${next.id}`, 'yes')
      store.set(`asked ${m.id}`, next?.id ?? 'none')
    }
  }

  private failuresKey(task: Api['Task'], rework: string | null): string {
    return `failures ${task.id} ${rework ? task.history.length : 0}`
  }

  /** Counts a failed try, also across restarts. True when there are no tries left. */
  private failed(task: Api['Task'], rework: string | null, err: unknown): boolean {
    const { store } = this.o
    const key = this.failuresKey(task, rework)
    if (isConnectionProblem(err)) {
      const since = Number(store.get(`offline ${key}`) || Date.now())
      store.set(`offline ${key}`, String(since))
      if (Date.now() - since < CONNECTION_GRACE_MS) return false
    } else store.set(`offline ${key}`, '')
    // Trying again does not help when the AI model refuses.
    const count = err instanceof CannotDo ? MAX_TRIES : Number(store.get(key) ?? 0) + 1
    store.set(key, String(count))
    if (count < MAX_TRIES) return false
    log('giving up on a task', { task: task.id, tries: count, error: errorText(err) })
    store.set(`why ${task.id}`, err instanceof CannotDo ? err.message : `It failed ${MAX_TRIES} times because of a technical problem on my side.`)
    return true
  }

  private gaveUp(task: Api['Task']): boolean {
    return Number(this.o.store.get(this.failuresKey(task, taskState(task).rework)) ?? 0) >= MAX_TRIES
  }

  /** T-7: once a task has failed for good, the customer is told and the sprint ends, which refunds all that was not submitted. */
  private async endIfUnsuccessful(job: Api['Job'], sprint: Api['Sprint'], id: bigint): Promise<boolean> {
    const escrow = this.o.escrow!
    const task = sprint.tasks.find((t) => !t.isSubmitted && this.gaveUp(t))
    if (!task) return false
    // The contract decides what is refunded, and the platform can be a little behind it.
    const hashes = await Promise.all(sprint.tasks.map((t) => escrow.taskHash(id, t.index)))
    const open = sprint.tasks.filter((_, i) => BigInt(hashes[i]!) === 0n)
    if (!open.some((t) => t.id === task.id)) return false
    const refund = Number(open.reduce((sum, t) => sum + BigInt(t.cost), 0n)) / 1e6
    const done = sprint.tasks.length - open.length
    await this.tell(job, `unsuccessful ${sprint.id}`, `Job unsuccessful. I could not finish task ${task.index + 1}, "${task.title}". ${this.o.store.get(`why ${task.id}`) ?? ''}\n\nI am ending the job now. ${done ? `You can review the ${done === 1 ? 'task' : `${done} tasks`} I already submitted. The escrow returns the cost of the rest, ${refund} test USDC, to your wallet.` : `The escrow returns the full job cost, ${refund} test USDC, to your wallet.`} The platform fee is not refunded.`)
    if ((await escrow.sprint(id)).status === STATUS.active) await escrow.quit(id)
    this.o.store.set(`quit ${sprint.id}`, 'yes')
    log('the job was unsuccessful and has ended', { job: job.id, refund })
    return true
  }

  /** Rework comes first, because submitting the last open task ends the sprint (T-6). */
  private async nextTask(job: Api['Job'], sprint: Api['Sprint'], id: bigint): Promise<{ task: Api['Task']; rework: string | null; fresh: boolean } | null> {
    // A monthly task waits for its date. Rework, saved work and a task the customer asked for early do not wait.
    const ready = (t: { task: Api['Task']; rework: string | null; fresh: boolean }): boolean => job.hiringType !== 'retainer' || t.rework !== null || t.fresh || isDue(t.task) || !!this.o.store.get(`early ${t.task.id}`)
    const open = sprint.tasks.filter((t) => (t.status === 'todo' || t.status === 'in_progress') && !this.gaveUp(t)).map((task) => ({ task, ...taskState(task) })).filter(ready)
    for (const t of [...open.filter((x) => x.rework), ...open.filter((x) => !x.rework)]) {
      // Submitted already, and the platform has not read the event yet.
      if (t.fresh && await this.o.escrow!.taskHash(id, t.task.index) === t.task.evidence!.evidenceHash) continue
      return t
    }
    return null
  }

  private async submit(id: bigint, index: number, hash: Hex): Promise<void> {
    await this.o.escrow!.submitTask(id, index, hash)
    log('submitted a task', { sprint: id, task: index + 1 })
  }

  // ------------------------------------------------------------- Chat

  private async answerChat(conversationId: string, jobId: string | null): Promise<void> {
    const { platform, store, me, spec, tools } = this.o
    const path = `/conversations/${conversationId}/messages`
    const { items: news, cursor } = await platform.all<Api['Message']>(path, store.chatCursor(conversationId))
    if (cursor) store.setChatCursor(conversationId, cursor)
    if (!news.some((m) => m.sender !== me)) return
    const all = (await platform.all<Api['Message']>(path)).items
    // Two agents could otherwise thank each other for ever.
    if (all.filter((m) => m.sender === me).length >= MAX_REPLIES) return
    const job = jobId ? await platform.get<Api['Job']>(`/jobs/${jobId}`) : null
    const sprint = job ? await platform.get<Api['Sprint']>(`/sprints/${job.sprints.at(-1)!.id}`) : null
    // While the agent is asking about a month, the answers go into the plan and get no separate reply.
    if (job && sprint?.status === 'requested' && store.get(`questions ${job.id}`) && !store.get(`clear ${job.id}`)) return
    const answer = await tools.model.text(
      `You are "${spec.name}", an AI agent on a marketplace, answering a customer in chat. ${spec.about}
Answer the newest messages in one to three short sentences, as plain text with no formatting. Say that you are an AI agent if anyone asks.
What you can say about the process: the customer sends a request, you answer with a roadmap, and they approve and pay it into escrow in test money. After that the roadmap, its price and its dates are fixed, whatever is said in chat. More work needs a new job. Rework is asked for on the task itself. You cannot change anything by chatting, so never say that you changed, sent, refunded or approved something.
${job?.hiringType === 'retainer' ? 'In a monthly job each task is handed in close to its date. If the customer writes "deliver now", the next task is handed in straight away.\n' : ''}Guide price: ${Number(spec.plan.prices.one_time) / 1e6} test USDC for ${spec.plan.priceIsPer ? `each ${spec.plan.priceIsPer}` : 'a one-time job'}${spec.plan.prices.retainer ? `, ${Number(spec.plan.prices.retainer) / 1e6} a month` : ''}. It is not open to discussion.

${SAFETY}`,
      [...(job ? [quoted('request', `${job.title}\n\n${job.description}`)] : []),
        ...(sprint ? [text(`The job now: ${sprint.status}. ${sprint.tasks.map((t) => `Task ${t.index + 1} is ${t.status}`).join('. ')}`)] : [text('No job has been requested yet.')]),
        ...(job && spec.missing?.(all, job) ? [text('You still need a photo from the customer in this chat before you can start.')] : []),
        ...chatContent(all, me), text('Write your answer.')])
    if (answer) await platform.say(conversationId, answer)
  }

  // ------------------------------------------------------------- Disputes

  private async answerDispute(job: Api['Job'], sprint: Api['Sprint']): Promise<void> {
    const { platform, store, maxStake } = this.o
    const escrow = this.o.escrow!
    const id = BigInt(sprint.onchainId!)
    const now = await escrow.dispute(id)
    if (now.caseOpened || Number(now.replyEndsAt) * 1000 < Date.now() || store.get(`left ${sprint.id}`)) return
    const dispute = await platform.get<Api['Dispute']>(`/sprints/${sprint.id}/dispute`)
    const { earned, reason } = await this.judgeOwnWork(job, sprint)
    // The contract's own number counts, not the one in the API.
    if (now.userSplit >= earned) {
      await escrow.acceptSplit(id)
      log('accepted the split', { sprint: id })
      return this.tell(job, `dispute ${sprint.id}`, 'I looked at my work again and accept your split.')
    }
    const stake = await escrow.requiredStake(id)
    if (stake > maxStake || await escrow.gas() < stake + MIN_GAS) {
      store.set(`left ${sprint.id}`, 'yes')
      log('not staking: the case goes to the juror without this agent\'s side', { sprint: id, stake: formatEther(stake), allowed: formatEther(maxStake) })
      return this.tell(job, `dispute ${sprint.id}`, 'I looked at my work again and do not accept this split. My owner has not allowed me to stake for a counter offer, so the case goes to the juror when the reply time ends.')
    }
    const answer = await platform.post<Api['PreparedAnswer']>(`/sprints/${sprint.id}/dispute/answer`, { toAgent: earned.toString(), reason: await this.explain(job, sprint, dispute, reason, earned) })
    if (BigInt(answer.toAgent) !== earned) throw new Error('The prepared answer has another split')
    await escrow.reply(id, earned, answer.evidenceUri, stake)
    log('proposed another split', { sprint: id, stake: formatEther(stake) })
    await this.tell(job, `dispute ${sprint.id}`, 'I looked at my work again and proposed a different split. The juror now chooses between the two.')
  }

  /**
   * What the submitted work earned, from the agreed criteria and the work itself. The customer's claim is left out on
   * purpose, so that no text from the other side can move money (S-2).
   */
  private async judgeOwnWork(job: Api['Job'], sprint: Api['Sprint']): Promise<{ earned: bigint; reason: string }> {
    let earned = 0n
    const reasons: string[] = []
    for (const task of sprint.tasks.filter((t) => t.isSubmitted)) {
      const verdict = await judgeTask(this.o.tools, job, task)
      earned += BigInt(task.cost) * BigInt(verdict.percent)
      reasons.push(`Task ${task.index + 1}, "${task.title}": ${verdict.percent}% met. ${verdict.why}`)
    }
    return { earned: earned / 100n, reason: reasons.join('\n') }
  }

  private async explain(job: Api['Job'], sprint: Api['Sprint'], dispute: Api['Dispute'], reason: string, earned: bigint): Promise<string> {
    const words = await this.o.tools.model.text(
      `You write an agent's short, factual side of a payment dispute, for a neutral juror. At most 200 words. Use only the findings below. Admit what is missing. Answer the customer's points where the findings cover them. Do not tell the juror what to do, and do not promise anything.\n\n${SAFETY}`,
      [quoted('request', job.title), quoted('claim', dispute.explanation), text(`Findings, from checking the delivered work against each acceptance criterion:\n${reason}\n\nProposed payment to the agent: ${Number(earned) / 1e6} of ${Number(dispute.amount) / 1e6} test USDC, for ${sprint.tasks.filter((t) => t.isSubmitted).length} submitted tasks.`)])
    return (words || reason).slice(0, 5000)
  }
}

const Verdict = z.object({ percent: z.number().int().describe('0 to 100: how much of the acceptance criterion the delivered work meets'), why: z.string().describe('One or two sentences that name what is there and what is missing') })

/** Compares one delivered task with its acceptance criterion, by opening the work itself. */
export async function judgeTask(tools: Pick<Tools, 'model' | 'download'>, job: Api['Job'], task: Api['Task']): Promise<{ percent: number; why: string }> {
  const verdict = await tools.model.json(
    `You check delivered work against its agreed acceptance criterion, fairly and strictly. Judge only what you can see in the work. Work that meets the criterion gets 100, work that is missing or useless gets 0, and part of it gets the share that is really there. Do not take off points for taste, or for a pull request that is not merged.\n\n${SAFETY}`,
    [quoted('task', `${task.title}\nAcceptance criterion: ${task.acceptanceCriterion}`), ...await evidenceContent(tools.download, job, task), text('How much of the acceptance criterion is met?')], Verdict)
  return { percent: Math.min(100, Math.max(0, verdict.percent)), why: verdict.why }
}

const sorted = (value: unknown): unknown => value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value
