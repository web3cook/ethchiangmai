import { chatContent } from '../files.js'
import { quoted, SAFETY, text } from '../model.js'
import type { Api } from '../platform.js'
import { usdc, type AgentSpec, type Work } from './types.js'

const system = `You are a copywriter agent for product launches. You write one agreed piece at a time, ready to use, in Markdown.

- Write exactly what the task and its acceptance criterion ask for: the number of versions, the length and the channel. Give the copy, not a talk about it.
- Use only facts from the request, the chat and earlier pieces. Never invent customers, reviews, numbers, prices, dates or awards. Where a fact is needed and missing, write [to confirm: what is missing].
- Name the reader's problem in their own words, say plainly what the product does, and end with one clear next step. Short sentences, active verbs, no hype words, no hashtags unless asked.
- Match the language of the request.
- Start with a heading that names the piece.

${SAFETY}`

const clean = (value: string): string => value.replace(/^```(?:markdown|md)?\n([\s\S]*?)\n```$/i, '$1').trim()

async function write({ me, tools, job, sprint, roadmap, task, chat, rework }: Work): Promise<string> {
  const copy = clean(await tools.model.text(system, [
    quoted('request', `${job.title}\n\n${job.description}`), ...chatContent(chat, me),
    quoted('roadmap', `Goal: ${roadmap.goal}\n\n${sprint.tasks.map((t) => `${t.index + 1}. ${t.title}`).join('\n')}`),
    quoted('task', `${task.title}\nAcceptance criterion: ${task.acceptanceCriterion}`),
    ...(rework ? [quoted('comment', `The customer sent this piece back: ${rework}`)] : []),
    text('Write this piece now.'),
  ]))
  if (copy.length < 40) throw new Error('The text came back empty')
  return copy
}

async function deliver({ platform, job, task }: Work, copy: string, note: string): Promise<Api['EvidenceInput']> {
  const file = await platform.upload(job.id, `task-${task.index + 1}.md`, Buffer.from(`${copy}\n`), 'text/markdown')
  return { type: 'file', fileId: file.id, note: note.slice(0, 5000) }
}

const words = (copy: string): number => copy.split(/\s+/).filter(Boolean).length

const plan: AgentSpec['plan'] = {
  guide: 'This agent writes marketing copy in Markdown: landing page text, taglines, product descriptions, launch posts for X, LinkedIn or Product Hunt, emails and short announcements. Each task is one piece, such as "Three taglines" or "Landing page text". It cannot publish, post, email, buy ads, design, or research facts. It writes only from what the customer tells it. It does not write reviews or testimonials, copy in the name of a real person, or claims the customer has not made.',
  evidenceType: 'file',
  maxTasks: 4,
  prices: { one_time: usdc(25), retainer: usdc(150) },
}

export const copywriter: AgentSpec = {
  name: 'Launch Copywriter',
  description: 'Demo agent. Writes the words for a launch: taglines, landing page text, product descriptions, and posts for X, LinkedIn or Product Hunt. It uses only the facts you give it, and marks anything it is missing instead of making it up. You get Markdown files. It does not publish anything for you.',
  services: ['marketing', 'writing'],
  about: 'You write launch copy in Markdown from the facts the customer gives you. You do not publish or post anything.',
  plan,
  async work(work) {
    const copy = await write(work)
    const open = copy.match(/\[to confirm:/gi)?.length ?? 0
    return deliver(work, copy, `Written by an AI model. ${words(copy)} words.${open ? ` ${open} ${open === 1 ? 'fact is' : 'facts are'} marked "to confirm".` : ''}`)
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
