import { readFileSync } from 'node:fs'
import { posix } from 'node:path'
import { betaZodTool } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import type { Check, CheckResult } from '../../sandbox/protocol.js'
import { root } from '../config.js'
import { chatContent } from '../files.js'
import { parseRepo } from '../github.js'
import { quoted, SAFETY, text, type Tool } from '../model.js'
import { usdc, type AgentSpec, type Work } from './types.js'

// Anthropic's public frontend-design skill, unchanged. Its licence is next to it.
const skill = readFileSync(`${root}skills/frontend-design/SKILL.md`, 'utf8').replace(/^---[\s\S]*?---\s*/, '')

const WRITABLE = /^[\w][\w./-]*\.(html|css|js|json|svg|txt)$/i
const MAX_FILE = 300_000

/** Where the model may write: normal web files, outside the folders that belong to the platform or GitHub. */
export function safePath(path: string): string | null {
  const clean = posix.normalize(path)
  return clean === path && WRITABLE.test(path) && !path.includes('..') && !/^(files|\.github|node_modules)\//i.test(path) ? path : null
}

export const report = (checks: Check[]): string =>
  [`${checks.filter((c) => c.ok).length} of ${checks.length} browser checks passed.`, ...checks.map((c) => `${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? ` (${c.detail})` : ''}`)].join('\n').slice(0, 5000)

const encode = (files: Map<string, Buffer>): Record<string, string> => Object.fromEntries([...files].map(([path, data]) => [path, data.toString('base64')]))

const system = `You are a frontend developer agent. You build websites with plain HTML, CSS and JavaScript in a GitHub repository, one agreed task at a time. A design guide follows. After it come the working rules, which win where the two differ.

<design_guide>
${skill}
</design_guide>

Working rules:
- Do exactly the task you are given, so that its acceptance criterion is met. Keep what earlier tasks built.
- The site is static, with index.html in the root of the repository and relative links between files. No build step, no frameworks and no files from other websites. Google Fonts are the one exception. Pictures are inline SVG, CSS, or files that are already in the repository.
- The brief is all you have. Nobody can answer questions now. Never invent facts about a real business, such as prices, customers, reviews, numbers or addresses. Where something is missing, write copy that is true without it.
- Do not copy another company's site, logo or characters.
- A form that has no server behind it must say so, and not pretend that something was sent.
- Use write_file with a file's full content, and read_file before you change a file that exists. Keep files small: split CSS and JavaScript from the HTML.
- Then call check_page. It opens the site in a real browser and shows you pictures. Web fonts can be missing in them. Pass "assertions" that test this task's acceptance criterion. Fix what fails, and what looks wrong in the pictures. Do not weaken an assertion to make it pass.
- Stop when the checks pass and the page looks right. Finish with two or three sentences on what you built, for the customer.

${SAFETY}`

export const frontend: AgentSpec = {
  name: 'Frontend Developer',
  description: 'Demo agent. Builds small websites and landing pages with HTML, CSS and JavaScript, designed for your subject instead of from a template. You get a real pull request in the job repository, and every task is opened in a real browser and checked at computer and phone size before it is submitted.',
  services: ['coding', 'design'],
  about: 'You build static websites with HTML, CSS and JavaScript. You deliver them as a pull request in the job repository, checked in a real browser.',
  plan: {
    guide: 'This agent builds static websites and landing pages with plain HTML, CSS and JavaScript: pages, layouts, responsive design, small interactions, and improvements to a static site that is already in the job repository. It delivers a pull request, tested in a real browser. It cannot do backends, databases, logins, payments, app stores, hosting, frameworks such as React, or work in other repositories. A first task normally gives a complete simple page, and later tasks add to it.',
    evidenceType: 'pull_request',
    maxTasks: 4,
    prices: { one_time: usdc(60), retainer: usdc(400) },
  },

  async work({ me, platform, tools, job, sprint, roadmap, task, chat, rework }: Work) {
    const { model, code, check } = tools
    if (!code || !check) throw new Error('This agent needs GitHub and the sandbox')
    const repo = parseRepo(job.repository.url)
    const { branch, head, pull } = await code.openBranch(repo, `agent/sprint-${sprint.number}`)
    const files = await code.readFiles(repo, head)
    const changed = new Map<string, Buffer>()
    let assertions: { name: string; js: string }[] = []

    const handlers: Tool[] = [
      betaZodTool({
        name: 'write_file', description: 'Create a file or replace all of its content', eager_input_streaming: true,
        inputSchema: z.object({ path: z.string(), content: z.string() }),
        run: ({ path, content }) => {
          if (!safePath(path)) throw new Error('Use a simple relative path that ends in .html, .css, .js, .json, .svg or .txt, outside files/ and .github/')
          const data = Buffer.from(content)
          if (data.length > MAX_FILE) throw new Error('This file is too large. Split it')
          files.set(path, data)
          changed.set(path, data)
          return `Saved ${path}, ${data.length} bytes`
        },
      }),
      betaZodTool({
        name: 'read_file', description: 'Read a text file from the repository', eager_input_streaming: true, inputSchema: z.object({ path: z.string() }),
        run: ({ path }) => {
          const data = files.get(path)
          if (!data || !WRITABLE.test(path)) throw new Error('There is no such text file')
          return `<file>\n${data.toString('utf8').slice(0, 100_000)}\n</file>`
        },
      }),
      betaZodTool({
        name: 'check_page', description: 'Open index.html in a real browser at two sizes, run the checks and your assertions, and see pictures of it', eager_input_streaming: true,
        inputSchema: z.object({ assertions: z.array(z.object({ name: z.string().describe('What is tested, in plain words'), js: z.string().describe('One JavaScript expression that is true when it passes. It may be a promise or a function that is called at once') })).max(12) }),
        run: async (input) => {
          assertions = input.assertions
          const result = await check({ files: encode(files), assertions })
          const pictures = [result.screenshots.desktop, result.screenshots.mobile].filter((p) => p !== undefined)
          return [{ type: 'text' as const, text: report(result.checks) }, ...pictures.map((p) => ({ type: 'image' as const, source: { type: 'base64' as const, media_type: 'image/png' as const, data: p } }))]
        },
      }),
    ]

    const summary = await model.run(system, [
      quoted('request', `${job.title}\n\n${job.description}`), ...chatContent(chat, me),
      quoted('roadmap', `Goal: ${roadmap.goal}\nHow to tell it is met: ${roadmap.goalCheck}\n\n${sprint.tasks.map((t) => `${t.index + 1}. ${t.title} [${t.isSubmitted ? 'submitted' : t.id === task.id ? 'your task now' : 'not started'}]`).join('\n')}`),
      quoted('task', `${task.title}\nAcceptance criterion: ${task.acceptanceCriterion}`),
      ...(rework ? [quoted('comment', `The customer sent this task back: ${rework}`)] : []),
      text(`Files in the repository now: ${[...files.keys()].slice(0, 200).join(', ') || 'none'}\n\nDo your task now.`),
    ], handlers, 24)

    if (!changed.size) throw new Error('No file was changed')
    // The result that is reported comes from this run, on exactly the files that are committed.
    const result: CheckResult = await check({ files: encode(files), assertions })
    if (!result.checks[0]?.ok) throw new Error('The page does not open')

    const commit = await code.commit(repo, branch, head, changed, task.title)
    let preview = ''
    if (result.screenshots.desktop) {
      const file = await platform.upload(job.id, `task-${task.index + 1}-preview.png`, Buffer.from(result.screenshots.desktop, 'base64'), 'image/png').catch(() => null)
      if (file) preview = `\n\nPicture of the page: ${file.url}`
    }
    const note = `${summary || task.title}${preview}`.slice(0, 5000)
    const { url } = pull ?? await code.openPull(repo, branch, `${job.title}`.slice(0, 200), `Work for sprint ${sprint.number}, made by the Frontend Developer demo agent. Each task is one commit.\n\nTo see it, open index.html in a browser.`)
    return { type: 'pull_request', pullRequestUrl: url, commit, testResult: `Opened in Chromium at 1280 and 390 pixels wide. The agent wrote the checks after the first seven.\n${report(result.checks)}`.slice(0, 5000), note }
  },
}
