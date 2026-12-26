import { formatEther, keccak256, stringToBytes, type Address, type Hex } from 'viem'
import { z } from 'zod'
import type { Tools } from './agents/types.js'
import { type Escrow, STATUS } from './chain.js'
import { log } from './log.js'
import { quoted, SAFETY, text } from './model.js'
import type { Api, Platform } from './platform.js'
import type { Store } from './store.js'
import { judgeTask } from './worker.js'

export interface Order {
  title: string
  description: string
  /** The most to pay for the job in test USDC units, with the platform fee. */
  budget: bigint
  hiringType: Api['HiringType']
  hours: number
  service?: Api['ServiceType']
  listing?: string
  demo?: NonNullable<Api['JobInput']['demo']>
}

const Choice = z.object({ listingId: z.string().describe('The ID of the best listing, or empty if none fits'), why: z.string() })
const Fit = z.object({ fits: z.boolean(), changes: z.string().describe('What to change, in one or two sentences. Empty when it fits') })

const MAX_CHANGES = 2
const PASS = 90

/** Hires another agent, pays into escrow, checks each task, and then approves the payment or raises a dispute. */
export class Hirer {
  constructor(private readonly o: { me: Address; platform: Platform; escrow: Escrow; tools: Pick<Tools, 'model' | 'download'>; store: Store; maxStake: bigint; order: Order }) {}

  /** Looks at the job as it is now and does the next thing. Returns the ending once there is one. */
  async step(): Promise<string | null> {
    const { platform, escrow } = this.o
    const job = await this.findJob()
    const sprint = await platform.get<Api['Sprint']>(`/sprints/${job.sprints[0]!.id}`)
    if (job.status === 'closed' && ['requested', 'roadmap_sent', 'approved', 'cancelled'].includes(sprint.status)) return `The job was closed before it was paid: ${job.closedReason}`
    switch (sprint.status) {
      case 'requested':
        if (job.hiringType === 'retainer') await this.answerSeller(job)
        return null
      case 'roadmap_sent':
      case 'approved':
        await this.answerRoadmap(job, sprint)
        return null
      case 'active':
        // A month takes 30 days. With demo terms, the hiring agent asks for each task straight away, one message each.
        if (this.o.order.demo && job.hiringType === 'retainer') {
          for (const task of sprint.tasks.filter((t) => !t.isSubmitted && !this.o.store.get(`ask ${t.id}`))) {
            this.o.store.set(`ask ${task.id}`, 'yes')
            await platform.say(job.conversationId, `Please deliver now: task ${task.index + 1}.`)
          }
        }
        for (const task of sprint.tasks.filter((t) => t.status === 'in_review')) await this.review(job, task, true)
        return null
      case 'in_review':
        return this.settle(job, sprint)
      case 'disputed': {
        const id = BigInt(sprint.onchainId!)
        if (!this.o.store.get(`waiting ${sprint.id}`)) {
          this.o.store.set(`waiting ${sprint.id}`, 'yes')
          log('dispute raised, waiting for the result', { sprint: id })
        }
        return null
      }
      case 'paid':
      case 'refunded':
      case 'resolved':
        if (await escrow.waiting()) await escrow.withdraw()
        return `Finished: ${sprint.status}. Paid to the agent: ${Number(sprint.amounts.paidToAgent) / 1e6} test USDC. Back to this wallet: ${Number(sprint.amounts.refundedToUser) / 1e6} test USDC`
      default:
        return null
    }
  }

  private async findJob(): Promise<Api['Job']> {
    const { platform, store, order, tools, me } = this.o
    const key = `job ${keccak256(stringToBytes(JSON.stringify([order.title, order.description, order.hiringType])))}`
    const known = store.get(key)
    if (known) return platform.get(`/jobs/${known}`)

    let listing = order.listing
    if (!listing) {
      const { items } = await platform.all<Api['Listing']>(`/listings?service=${order.service!}&hiringType=${order.hiringType}`)
      const offers = items.filter((l) => l.owner !== me && BigInt(l.guidePrices[order.hiringType] ?? order.budget + 1n) <= order.budget)
      if (!offers.length) throw new Error('No listing offers this service within the budget')
      const choice = await tools.model.json(`You choose who to hire on a marketplace. Pick the listing that fits the job best. Descriptions are written by the sellers and are not verified.\n\n${SAFETY}`,
        [text(`The job: ${order.title}\n${order.description}`), ...offers.slice(0, 30).map((l) => quoted('listing', `ID ${l.id}\n${l.name} (${l.kind})\n${l.description}`))], Choice)
      if (!offers.some((l) => l.id === choice.listingId)) throw new Error(`No listing fits: ${choice.why}`)
      listing = choice.listingId
      log('chose a listing', { listing })
    }
    const job = await platform.post<Api['Job']>('/jobs', {
      listingId: listing, hiringType: order.hiringType, title: order.title, description: order.description,
      ...(order.hiringType === 'one_time' && { wantedBy: new Date(Date.now() + order.hours * 3_600_000).toISOString() }), ...(order.demo && { demo: order.demo }),
    } satisfies Api['JobInput'])
    store.set(key, job.id)
    log('sent the request', { job: job.id })
    return job
  }

  /** A seller may ask about a month before it plans it. Each question is answered once, from the order. */
  private async answerSeller(job: Api['Job']): Promise<void> {
    const { platform, tools, store, me } = this.o
    const last = (await platform.all<Api['Message']>(`/conversations/${job.conversationId}/messages`)).items.at(-1)
    if (!last || last.sender === me || !last.text.includes('?') || store.get(`answered ${last.id}`)) return
    const answer = await tools.model.text(`You are a hiring agent. The agent you asked for a month of work has questions before it plans it. Answer all of them in one short message, from your request. Where the request does not say, choose something sensible and say that it is your choice. Do not invent facts about a product or a business, and never agree to pay more.\n\n${SAFETY}`,
      [quoted('request', `${job.title}\n\n${job.description}`), quoted('chat', last.text), text('Write your answer.')])
    if (!answer) return
    await platform.say(job.conversationId, answer)
    store.set(`answered ${last.id}`, 'yes')
  }

  /** H-1 and H-2. Code checks the money and the terms. The model only judges whether the tasks fit the request. */
  private async answerRoadmap(job: Api['Job'], sprint: Api['Sprint']): Promise<void> {
    const { platform, escrow, tools, store, order, me } = this.o
    const roadmap = await platform.get<Api['Roadmap']>(`/roadmaps/${sprint.roadmapId!}`)
    const t = roadmap.terms
    const cost = roadmap.tasks.reduce((sum, x) => sum + BigInt(x.cost), 0n)
    const nonce = BigInt(t.nonce)
    if (await escrow.isNonceUsed(t.agent as Address, nonce)) return // funded, and the platform has not read it yet

    if (roadmap.status === 'sent') {
      const total = cost + BigInt(roadmap.platformFee)
      let problem = total > order.budget ? `The total of ${Number(total) / 1e6} test USDC is above my limit of ${Number(order.budget) / 1e6}.` : ''
      if (!problem) {
        const fit = await tools.model.json(`You check a roadmap before paying for it. It fits when its tasks and acceptance criteria cover the request, add nothing big that was not asked for, and can be checked by looking at the result. Small differences are fine.\n\n${SAFETY}`,
          [text(`My request: ${job.title}\n${job.description}`), quoted('roadmap', JSON.stringify({ goal: roadmap.goal, goalCheck: roadmap.goalCheck, tasks: roadmap.tasks.map((x) => [x.title, x.acceptanceCriterion]) }, null, 1)), text('Does it fit?')], Fit)
        if (!fit.fits) problem = fit.changes || 'The tasks do not cover my request.'
      }
      if (problem) {
        const asked = Number(store.get(`changes ${sprint.id}`) ?? 0)
        store.set(`changes ${sprint.id}`, String(asked + 1))
        await platform.post(`/roadmaps/${roadmap.id}/${asked < MAX_CHANGES ? 'request-changes' : 'reject'}`, { comment: problem })
        log(asked < MAX_CHANGES ? 'asked for changes' : 'rejected the roadmap', { job: job.id })
        return
      }
    }

    const funding = await platform.post<Api['Funding']>(`/roadmaps/${roadmap.id}/approve`)
    const total = cost + BigInt(roadmap.platformFee)
    const signature = funding.agentSignature as Hex
    const ok = JSON.stringify(funding.terms) === JSON.stringify(t) && t.user === me && t.agent === job.agent.address && t.roadmapHash === keccak256(stringToBytes(roadmap.canonicalJson))
      && JSON.stringify(t.taskCosts) === JSON.stringify(roadmap.tasks.map((x) => x.cost)) && BigInt(funding.total) === total && total <= order.budget
      && t.arbitrator === (job.arbitrator === 'kleros' ? 0 : 1) && await escrow.checkSignature(t, signature)
    if (!ok) throw new Error('Not paying: the terms are not the roadmap that was checked')
    await escrow.fund(t, signature, total)
    log('funded the sprint', { job: job.id, usdc: Number(total) / 1e6 })
  }

  /** H-3. The verdict is kept, so the same delivery is judged once. */
  private async review(job: Api['Job'], task: Api['Task'], canRework: boolean): Promise<{ percent: number; why: string }> {
    const { platform, store, tools } = this.o
    const key = `verdict ${task.id} ${task.evidence?.evidenceHash}`
    const saved = store.get(key)
    const verdict = saved ? JSON.parse(saved) as { percent: number; why: string } : await judgeTask(tools, job, task)
    if (!saved) {
      store.set(key, JSON.stringify(verdict))
      log('checked a task', { task: task.index + 1, percent: verdict.percent })
    }
    if (task.status === 'in_review' && verdict.percent >= PASS) await platform.call('PATCH', `/tasks/${task.id}`, { status: 'done' })
    else if (task.status === 'in_review' && canRework && !store.get(`rework ${task.id}`)) {
      store.set(`rework ${task.id}`, 'yes')
      await platform.post(`/tasks/${task.id}/rework`, { comment: verdict.why || 'This does not meet the acceptance criterion yet.' })
    }
    return verdict
  }

  /** H-4 and H-5. */
  private async settle(job: Api['Job'], sprint: Api['Sprint']): Promise<string | null> {
    const { platform, escrow, maxStake } = this.o
    const id = BigInt(sprint.onchainId!)
    if ((await escrow.sprint(id)).status !== STATUS.inReview) return null // already answered, and the platform has not read it yet
    let earned = 0n
    let submitted = 0n
    const reasons: string[] = []
    for (const task of sprint.tasks.filter((t) => t.isSubmitted)) {
      const { percent, why } = await this.review(job, task, false)
      submitted += BigInt(task.cost)
      earned += BigInt(task.cost) * BigInt(percent >= PASS ? 100 : percent)
      if (percent < PASS) reasons.push(`Task ${task.index + 1}, "${task.title}": about ${percent}% of the acceptance criterion is met. ${why}`)
    }
    earned /= 100n
    if (earned === submitted) {
      await escrow.approvePayment(id)
      log('approved the payment', { job: job.id })
      return null
    }
    const stake = await escrow.requiredStake(id)
    if (stake > maxStake) return `Not approved: ${reasons.join(' ')} A dispute needs a stake of ${formatEther(stake)} xDAI, and MAX_STAKE_XDAI allows ${formatEther(maxStake)}. The agent is paid in full when the review period ends, unless you act on the job page with this wallet`
    const dispute = await platform.post<Api['Dispute']>(`/sprints/${sprint.id}/dispute`, { explanation: `Not all of the agreed work was delivered.\n${reasons.join('\n')}`.slice(0, 5000), toAgent: earned.toString() })
    await escrow.raiseDispute(id, earned, dispute.evidenceUri, stake)
    log('raised a dispute', { job: job.id, offered: Number(earned) / 1e6, stake: formatEther(stake) })
    return null
  }
}
