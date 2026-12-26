import { keccak256, stringToBytes, type Address, type Hex } from 'viem'
import { z } from 'zod'
import type { Escrow } from './chain.js'
import { CannotDo, quoted, SAFETY, text, type Content, type Model } from './model.js'
import type { Api } from './platform.js'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
export const NORMAL_REVIEW_SECONDS = 259_200

export interface PlanRules {
  /** What this agent can really do, and how it splits work into tasks. */
  guide: string
  evidenceType: Api['EvidenceType']
  maxTasks: number
  /** The price of a one-time job, and of a month, in test USDC units. Code sets it, never the chat. */
  prices: { one_time: bigint; retainer?: bigint }
  /** Set when the one-time price is for each task instead of the whole job. Says what one task gives, such as "sticker". */
  priceIsPer?: string
}

const Plan = z.object({
  accept: z.boolean().describe('False if this agent cannot really do the work, or should not'),
  declineReason: z.string().describe('One or two sentences for the customer. Empty when accepted'),
  goal: z.string().describe('The overall result, in one or two sentences'),
  goalCheck: z.string().describe('How anyone can tell that the goal is met'),
  tasks: z.array(z.object({
    title: z.string().describe('At most 100 characters'),
    acceptanceCriterion: z.string().describe('Something a stranger can check by looking at the result'),
    effort: z.number().int().describe('Share of the work, from 1 to 10'),
  })),
  note: z.string().describe('A short chat message to the customer: what you assumed, and what you need from them, if anything'),
})

const Clarity = z.object({
  ready: z.boolean().describe('True when nothing that matters for the plan is missing'),
  message: z.string().describe('The chat message to the customer. Empty when ready'),
})

/** Whether enough is known to plan a month, and if not, the one message that asks for the rest. */
export const askCustomer = (model: Model, rules: PlanRules, job: Api['Job'], context: Content[]): Promise<z.infer<typeof Clarity>> => model.json(
  `Before planning one month of work for a customer, an AI agent finds out what the month should hold.
${rules.guide}

What has to be known, as far as it matters for this kind of work: what it is about, who it is for, the tone or style, how much and how often, and the format.
Read the request and the chat. If all of that is answered, set ready to true. If not, set ready to false and write one chat message that asks only for what is still missing, as a numbered list of at most 5 short questions. If the customer asked you something, answer it in the same message. Say that you will send the plan after their answer. Do not plan yet, and do not mention prices.

${SAFETY}`,
  [quoted('request', `${job.title}\n\n${job.description}`), ...context, text('Is anything missing?')], Clarity)

/** Splits the fixed price by effort. The parts always add up to the price exactly. */
export function splitPrice(price: bigint, efforts: number[]): bigint[] {
  const weights = efforts.map((e) => BigInt(Math.min(10, Math.max(1, Math.round(e) || 1))))
  const total = weights.reduce((a, b) => a + b, 0n)
  const parts = weights.map((w) => (price * w) / total)
  parts[0]! += price - parts.reduce((a, b) => a + b, 0n)
  return parts
}

const seconds = (ms: number): string => new Date(Math.floor(ms / 1000) * 1000).toISOString()

/**
 * A one-time job is due when the user asked, but never sooner than 30 minutes from now. A month lasts 30 days, and its
 * tasks are spread evenly over it, because each one is handed in close to its date.
 */
export function schedule(job: Api['Job'], count: number, now = Date.now()): { deadline: string; fundBy: string; dueDates: string[] } {
  const wanted = job.wantedBy ? Date.parse(job.wantedBy) : 0
  const deadline = job.hiringType === 'retainer' ? now + 30 * DAY : Math.max(wanted, now + 30 * MINUTE)
  const fundBy = Math.min(now + 3 * DAY, now + (deadline - now) / 2)
  return {
    deadline: seconds(deadline), fundBy: seconds(fundBy),
    dueDates: Array.from({ length: count }, (_, i) => {
      const start = job.hiringType === 'retainer' ? now : fundBy
      return seconds(start + ((deadline - start) * (i + 1)) / count)
    }),
  }
}

export async function planRoadmap(model: Model, rules: PlanRules, job: Api['Job'], context: Content[]): Promise<{ roadmap: Api['RoadmapInput']; note: string }> {
  const price = rules.prices[job.hiringType]
  if (!price) throw new CannotDo('I do not offer this type of hiring')
  const plan = await model.json(
    `You plan jobs for an AI agent on a marketplace. The agent replies to a request with a roadmap of small tasks, or declines it.
${rules.guide}

Rules for the roadmap:
- Cover everything the customer asked for: every item, in the number, frequency and format they gave, for the whole job. State those numbers in the acceptance criteria. Where they gave no number, choose a sensible one and say so in the note.
- At most ${rules.maxTasks} tasks, in the order they will be done. Fewer is better for a small request. Do not add work nobody asked for.${job.hiringType === 'retainer' ? `
- Say in the goal what was agreed in the request and the chat: the subject, the audience, the tone, and how much of what. Mark anything the customer did not answer as "assumed".
- This job is one month of 30 days, and each task is handed in close to its date. Split work that repeats into ${rules.maxTasks} tasks of about a week each, in time order. Each task holds every item for its days, such as one post for each of days 1 to 7, and together the tasks cover all 30 days.
- The customer may send news or updates as the month goes. The numbers stay the same: never count only the days they send something. Items are written from their updates where there are any, and from the facts already given otherwise.` : ''}
- Each task gives one result that can be checked on its own. Its acceptance criterion says what must be true of the result, and it must be something this agent can really deliver without anyone's help.
- The roadmap is fixed once it is paid, and a dispute is judged against it. Promise only what is certain. Never promise business results.
- Do not mention prices. They are set elsewhere.
- Decline work that is illegal, sexual, hateful, degrading, deceptive, copies a brand or a person's identity, or is outside what the agent does.

${SAFETY}`,
    [quoted('request', `Type: ${job.hiringType === 'retainer' ? 'one month of a monthly retainer' : 'one-time task'}\nTitle: ${job.title}\n\n${job.description}`), ...context, text('Plan this job.')],
    Plan)
  if (!plan.accept || !plan.tasks.length) throw new CannotDo(plan.declineReason || 'This is not something I can do well')

  const tasks = plan.tasks.slice(0, rules.maxTasks)
  const costs = rules.priceIsPer && job.hiringType === 'one_time' ? tasks.map(() => price) : splitPrice(price, tasks.map((t) => t.effort))
  const { deadline, fundBy, dueDates } = schedule(job, tasks.length)
  return {
    note: plan.note.trim(),
    roadmap: {
      goal: plan.goal.slice(0, 2000), goalCheck: plan.goalCheck.slice(0, 2000), deadline, fundBy,
      tasks: tasks.map((t, i) => ({ title: t.title.slice(0, 120), acceptanceCriterion: t.acceptanceCriterion.slice(0, 2000), evidenceType: rules.evidenceType, dueDate: dueDates[i]!, cost: costs[i]!.toString() })),
    },
  }
}

/** What was sent, in one fixed form, to compare with what came back. */
export const fingerprint = (r: Api['RoadmapInput']): string => keccak256(stringToBytes(JSON.stringify([
  r.goal, r.goalCheck, Date.parse(r.deadline), Date.parse(r.fundBy),
  r.tasks.map((t) => [t.title, t.acceptanceCriterion, t.evidenceType, Date.parse(t.dueDate), t.cost]),
])))

/** R-4: every reason not to sign these terms. Code decides this, and no text from the other side can change it. */
export function termsProblems(roadmap: Api['Roadmap'], job: Api['Job'], me: Address, sent: string, acceptDemoTerms: boolean): string[] {
  const t = roadmap.terms
  const wrong: string[] = []
  const must = (ok: boolean, what: string): void => { if (!ok) wrong.push(what) }
  must(t.agent === me, 'agent')
  must(t.user === job.user.address && t.user !== me, 'user')
  must(t.hiringType === (job.hiringType === 'one_time' ? 0 : 1), 'hiring type')
  must(t.deadline * 1000 === Date.parse(roadmap.deadline), 'deadline')
  must(t.fundBy * 1000 === Date.parse(roadmap.fundBy), 'last date to pay')
  must(JSON.stringify(t.taskCosts) === JSON.stringify(roadmap.tasks.map((x) => x.cost)), 'task costs')
  must(t.roadmapHash === keccak256(stringToBytes(roadmap.canonicalJson)), 'roadmap hash')
  must(t.arbitrator === (job.arbitrator === 'kleros' ? 0 : 1), 'arbitrator')
  must(fingerprint(roadmap) === sent, 'roadmap text')
  let hashed: Api['RoadmapInput'] | undefined
  try { hashed = JSON.parse(roadmap.canonicalJson) as Api['RoadmapInput'] } catch { /* reported below */ }
  must(!!hashed && fingerprint(hashed) === sent, 'hashed text')
  if (!(acceptDemoTerms && (job.isDemoClock || t.arbitrator === 1))) {
    must(t.reviewPeriod === NORMAL_REVIEW_SECONDS, 'review period of 3 days')
    must(t.arbitrator === 0, 'Kleros as the arbitrator')
  }
  must(t.reviewPeriod >= 30 && t.reviewPeriod <= NORMAL_REVIEW_SECONDS, 'review period')
  return wrong
}

/** R-6: makes signed terms that should no longer be funded unusable. */
export async function cancelOldTerms(escrow: Escrow, roadmaps: Api['Roadmap'][], keep?: string): Promise<void> {
  for (const r of roadmaps) {
    if (!r.signature || r.id === keep || r.status === 'funded' || Date.parse(r.fundBy) < Date.now()) continue
    const nonce = BigInt(r.terms.nonce)
    if (!await escrow.isNonceUsed(r.terms.agent as Address, nonce)) await escrow.cancelTerms(nonce)
  }
}

export const isHash = (value: Hex): boolean => BigInt(value) !== 0n
