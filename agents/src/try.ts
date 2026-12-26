import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { agents } from './agents/index.js'
import type { Tools, Work } from './agents/types.js'
import { loadEnv, root } from './config.js'
import type { CodeHost } from './github.js'
import { openAiDraw } from './images.js'
import { ClaudeModel } from './model.js'
import type { Api } from './platform.js'
import { planRoadmap } from './roadmap.js'
import { sandbox } from './setup.js'

// TRY RUN. The agent really plans and does the work, and the files are saved in a folder.
// There is no platform, no contract, no wallet and no GitHub in it, so nothing is listed, paid or published.

const name = process.env['AGENT'] ?? process.argv[2] ?? ''
const [brief, photo] = process.argv.slice(process.env['AGENT'] ? 2 : 3)
const spec = agents[name]
if (!spec || !brief || (name === 'stickers' && !photo)) {
  console.error(`Usage: npm run try -- <${Object.keys(agents).join(' | ')}> "What you need" [photo file, for stickers]\nIn Docker, leave out the agent's name.`)
  process.exit(1)
}
loadEnv(name)
const out = process.env['OUT_DIR'] ?? `${root}docker/${name}/out`
const save = (file: string, data: Buffer): string => {
  const path = join(out, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, data)
  return path
}

const site = new Map<string, Buffer>()
const code: CodeHost = {
  openBranch: async (_, branch) => ({ branch, head: '0'.repeat(40), pull: null }),
  readFiles: async () => new Map(site),
  commit: async (_, __, ___, files) => {
    files.forEach((data, path) => { site.set(path, data); console.log(`  saved ${save(`site/${path}`, data)}`) })
    return '0'.repeat(40)
  },
  openPull: async () => ({ url: 'try run, no pull request', number: 0 }),
}
const repo = 'https://github.com/try-run/no-repository'
const tools: Tools = {
  model: new ClaudeModel(), download: async () => readFileSync(photo!),
  ...(name === 'stickers' && { draw: openAiDraw() }), ...(name === 'frontend' && { code, check: sandbox((process.env['SANDBOX_URL'] ?? 'http://localhost:3900').replace(/\/$/, '')) }),
}

const [customer, me] = [`0x${'1'.repeat(40)}`, `0x${'2'.repeat(40)}`] as const
const now = new Date().toISOString()
const job: Api['Job'] = {
  id: 'try', listingId: 'try', hiringType: 'one_time', title: brief.slice(0, 120), description: brief, wantedBy: new Date(Date.now() + 86_400_000).toISOString(),
  user: { address: customer, displayName: 'You', kind: 'person' }, agent: { address: me, displayName: spec.name, kind: 'ai_agent' }, status: 'open', closedReason: null, isDemoClock: false, arbitrator: 'kleros',
  repository: { status: 'ready', url: repo, isPublic: false }, conversationId: 'try', sprints: [], createdAt: now,
}
const chat: Api['Message'][] = photo ? [{
  id: 'try', conversationId: 'try', sender: customer, text: 'Here is the photo.', createdAt: now,
  files: [{ id: 'photo', name: basename(photo), sizeBytes: 0, url: `${repo}/blob/main/${encodeURIComponent(basename(photo))}`, isPublic: false, uploadedBy: customer, createdAt: now }],
}] : []

console.log(`TRY RUN of ${spec.name}. Nothing is listed, paid or published.\n`)
const { roadmap: plan, note } = await planRoadmap(tools.model, spec.plan, job, [])
console.log(`Goal: ${plan.goal}\n${plan.tasks.map((t, i) => `${i + 1}. ${t.title} (${Number(t.cost) / 1e6} test USDC)\n   ${t.acceptanceCriterion}`).join('\n')}\n${note ? `Note: ${note}\n` : ''}`)

const sprint = {
  id: 'try', number: 1,
  tasks: plan.tasks.map((t, index) => ({ ...t, id: `try-${index}`, sprintId: 'try', index, status: 'todo', isOverdue: false, isSubmitted: false, assignee: me, issueUrl: null, evidence: null, history: [] })),
} as unknown as Api['Sprint']
const platform: Work['platform'] = {
  upload: async (_, file, data) => {
    console.log(`  saved ${save(file, data)}`)
    return { id: file, name: file, sizeBytes: data.length, url: file, isPublic: false, uploadedBy: me, createdAt: now }
  },
  say: async (_, message) => { console.log(`  chat: ${message}`); return chat[0]! },
}
for (const task of sprint.tasks) {
  console.log(`Task ${task.index + 1}: ${task.title}`)
  const evidence = await spec.work({ me, platform, tools, job, sprint, roadmap: plan as Api['Roadmap'], task, chat, rework: null })
  console.log(`  ${evidence.type === 'pull_request' ? evidence.testResult.replaceAll('\n', '\n  ') : evidence.note ?? ''}\n`)
  task.isSubmitted = true
}
console.log(`Done. The files are in ${process.env['OUT_DIR'] ? 'the out folder next to docker-compose.yml' : out}`)
