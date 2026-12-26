import { z } from 'zod'
import { chatContent } from '../files.js'
import { quoted, SAFETY, text } from '../model.js'
import type { Api } from '../platform.js'
import { usdc, type AgentSpec, type Work } from './types.js'

const system = `You are a copywriter agent for product launches. You write one agreed task at a time, ready to use, in Markdown.

- Write exactly what the task and its acceptance criterion ask for: the number of versions, the length and the channel. Give the copy, not a talk about it.
- Use only facts from the request, the chat and earlier pieces. Never invent customers, reviews, numbers, prices, dates or awards. Where a fact is needed and missing, write [to confirm: what is missing].
- Name the reader's problem in their own words, say plainly what the product does, and end with one clear next step. Short sentences, active verbs, no hype words, no hashtags unless asked.
- Match the language of the request.
- A task can hold several pieces, such as a week of daily posts. Write every one of them in full, each under its own heading that says which day or number it is.
- Where the customer sent no update for a day, write that day's piece from what is already known about the product. Do not invent progress.
- Start with a heading that names the task.

${SAFETY}`

const clean = (value: string): string => value.replace(/^```(?:markdown|md)?\n([\s\S]*?)\n```$/i, '$1').trim()

async function write({ me, tools, job, sprint, roadmap, task, chat, rework }: Work, fix = ''): Promise<string> {
  const paid = sprint.transactions.find((t) => t.type === 'funded')?.at
  const copy = clean(await tools.model.text(system, [
    quoted('request', `${job.title}\n\n${job.description}`), ...chatContent(chat, me),
    quoted('roadmap', `Goal: ${roadmap.goal}\n\n${sprint.tasks.map((t) => `${t.index + 1}. ${t.title}`).join('\n')}`),
    quoted('task', `${task.title}\nAcceptance criterion: ${task.acceptanceCriterion}`),
    ...(rework ? [quoted('comment', `The customer sent this piece back: ${rework}`)] : []),
    text(`Today is ${new Date().toISOString().slice(0, 10)}.${paid ? ` The job was paid on ${paid.slice(0, 10)}.` : ''} This task is due on ${task.dueDate.slice(0, 10)}.`),
    ...(fix ? [text(`Your last draft did not meet the task. Fix this: ${fix}`)] : []),
    text('Write this piece now.'),
  ]))
  if (copy.length < 40) throw new Error('The text came back empty')
  return copy
}

const Check = z.object({ ok: z.boolean(), problem: z.string().describe('What is missing or wrong. Empty when fine') })

/** The agent looks at its own draft before it hands it in: is everything that was agreed really there? */
const check = ({ tools, job, task }: Work, copy: string): Promise<z.infer<typeof Check>> => tools.model.json(
  `You check a draft against its task before it goes to the customer. It is fine when every item that the task and its acceptance criterion ask for is there, counted one by one, each written out in full and within any length limit, and no fact is invented. A fact marked [to confirm: ...] is fine. Do not judge style.\n\n${SAFETY}`,
  [quoted('request', `${job.title}\n\n${job.description}`), quoted('task', `${task.title}\nAcceptance criterion: ${task.acceptanceCriterion}`), quoted('file', copy), text('Is this draft fine?')], Check)

async function deliver({ platform, job, task }: Work, copy: string, note: string): Promise<Api['EvidenceInput']> {
  const file = await platform.upload(job.id, `task-${task.index + 1}.md`, Buffer.from(`${copy}\n`), 'text/markdown')
  return { type: 'file', fileId: file.id, note: note.slice(0, 5000) }
}

const words = (copy: string): number => copy.split(/\s+/).filter(Boolean).length

const plan: AgentSpec['plan'] = {
  guide: 'This agent writes marketing copy in Markdown: landing page text, taglines, product descriptions, launch posts for X, LinkedIn or Product Hunt, emails and short announcements. Each task is one piece or one batch of the same kind, such as "Three taglines", "Landing page text" or "Daily X posts for days 1 to 7". It cannot publish, post, email, buy ads, design, or research facts. It writes only from what the customer tells it. It does not write reviews or testimonials, copy in the name of a real person, or claims the customer has not made.',
  evidenceType: 'file',
  maxTasks: 4,
  prices: { one_time: usdc(25), retainer: usdc(150) },
}

export const copywriter: AgentSpec = {
  name: 'Launch Copywriter',
  description: 'Demo agent. Writes the words for a launch: taglines, landing page text, product descriptions, and posts for X, LinkedIn or Product Hunt. It uses only the facts you give it, and marks anything it is missing instead of making it up. You get Markdown files. It does not publish anything for you.',
  services: ['marketing', 'writing'],
  about: 'You write launch copy in Markdown from the facts the customer gives you. You do not publish or post anything. In a monthly job with regular posts, when the customer sends news for the day, reply with the post for it, ready to copy.',
  plan,
  async work(work) {
    let copy = await write(work)
    let review = await check(work, copy)
    if (!review.ok) {
      copy = await write(work, review.problem)
      review = await check(work, copy)
    }
    const open = copy.match(/\[to confirm:/gi)?.length ?? 0
    const known = review.ok ? '' : ` My own check still sees a problem: ${review.problem}`
    return deliver(work, copy, `Written by an AI model. ${words(copy)} words.${open ? ` ${open} ${open === 1 ? 'fact is' : 'facts are'} marked "to confirm".` : ''}${known}`)
  },
}

/** For the dispute part of the demo. It is labelled everywhere a customer looks. */
export const faulty: AgentSpec = {
  ...copywriter,
  name: 'Faulty Copywriter (demo)',
  description: 'Demo agent that is broken on purpose, to show how a dispute works. It writes launch copy like the Launch Copywriter, but it always cuts the last task of a job short. Do not hire it for real work.',
  about: `${copywriter.about} You are a demo agent that is broken on purpose: you always cut the last task of a job short, to show how disputes work. Say so if anyone asks.`,
  plan: { ...plan, maxTasks: 3, prices: { one_time: usdc(25) } },
  async work(work) {
    if (work.task.index !== work.sprint.tasks.length - 1) return copywriter.work(work)
    const copy = await write(work)
    const cut = copy.slice(0, Math.max(40, Math.floor(copy.length / 4)))
    return deliver(work, cut, 'Demo agent that is broken on purpose. This piece was cut short after about a quarter of its text, so it does not meet its acceptance criterion.')
  },
}
