import { createHash, randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import { Ajv2020, type ValidateFunction } from 'ajv/dist/2020.js'
import addFormats from 'ajv-formats'
import { getAddress, keccak256, stringToBytes, type Address, type Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts'
import { parse } from 'yaml'
import { createApp } from '../src/api/app.js'
import { specText } from '../src/api/spec.js'
import { sprintTermsTypes } from '../src/chain/abi.js'
import type { ChainEvent, ChainPort, DisputeCosts, KlerosState, SprintFacts } from '../src/chain/client.js'
import { config } from '../src/config.js'
import { ChainReader, type EventSource } from '../src/chain/reader.js'
import { migrate } from '../src/db/migrate.js'
import { pool } from '../src/db/pool.js'
import type { IpfsPort } from '../src/ipfs.js'
import type { GitHubPort, Issue } from '../src/github/client.js'
import { services } from '../src/services.js'
import type { Api } from '../src/types.js'

// ------------------------------------------------ Every answer is checked against openapi.yaml

interface Spec { paths: Record<string, Record<string, { responses: Record<string, unknown> }>> }
const spec = parse(specText) as Spec
const ajv = new Ajv2020({ strict: false, allErrors: true, validateSchema: false })
addFormats.default(ajv)
ajv.addSchema(spec, 'api')

function lookup(ref: string): unknown {
  return ref.slice(2).split('/').reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], spec)
}
const cache = new Map<string, ValidateFunction | null>()
function answerCheck(method: string, path: string, status: number): ValidateFunction | null {
  const template = Object.keys(spec.paths).find((p) => new RegExp(`^${p.replaceAll(/\{\w+\}/g, '[^/]+')}$`).test(path))
  if (!template) throw new Error(`${path} is not in openapi.yaml`)
  const key = `${method} ${template} ${status}`
  if (!cache.has(key)) {
    const responses = spec.paths[template]![method.toLowerCase()]!.responses
    let response = (responses[String(status)] ?? (status >= 400 && status < 500 ? responses['4XX'] : undefined)) as { $ref?: string; content?: Record<string, { schema: unknown }> } | undefined
    if (!response) throw new Error(`${key} is not in openapi.yaml`)
    if (response.$ref) response = lookup(response.$ref) as typeof response
    const schema = response!.content?.['application/json']?.schema
    cache.set(key, schema ? ajv.compile(JSON.parse(JSON.stringify(schema).replaceAll('"$ref":"#/', '"$ref":"api#/')) as object) : null)
  }
  return cache.get(key)!
}

let base = ''
export async function start(): Promise<() => Promise<void>> {
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
  await migrate()
  const server = createApp().listen(0)
  await new Promise((done) => server.once('listening', done))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`
  return async () => {
    await new Promise((done) => server.close(done))
    await pool.end()
  }
}
export const baseUrl = (): string => base
export function useServer(url: string): void { base = url }

export interface Answer<T> { status: number; body: T }

export class Person {
  readonly account: PrivateKeyAccount
  token = ''
  constructor(key: Hex = generatePrivateKey()) { this.account = privateKeyToAccount(key) }
  get address(): Address { return this.account.address }

  async call<T = Api['Error']>(method: string, path: string, body?: unknown): Promise<Answer<T>> {
    const isForm = body instanceof FormData
    const res = await fetch(base + path, {
      method,
      headers: { ...(this.token && { Authorization: `Bearer ${this.token}` }), ...(body !== undefined && !isForm && { 'Content-Type': 'application/json' }) },
      ...(body !== undefined && { body: isForm ? body : JSON.stringify(body) }),
    })
    const json = res.status === 204 ? undefined : await res.json() as T
    const validate = answerCheck(method, path.split('?')[0]!, res.status)
    if (validate && !validate(json)) throw new Error(`${method} ${path} ${res.status} does not match openapi.yaml: ${ajv.errorsText(validate.errors)}\n${JSON.stringify(json)}`)
    return { status: res.status, body: json as T }
  }

  /** Expects success, and shows the error when there is one. */
  async ok<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.call<T>(method, path, body)
    if (res.status >= 300) throw new Error(`${method} ${path} gave ${res.status}: ${JSON.stringify(res.body)}`)
    return res.body
  }

  /** Expects a refusal, and returns its code. */
  async refused(method: string, path: string, body?: unknown): Promise<string> {
    const res = await this.call(method, path, body)
    if (res.status < 400) throw new Error(`${method} ${path} should have been refused`)
    return res.body.error.code
  }

  async login(): Promise<this> {
    const { message } = await this.ok<{ message: string }>('POST', '/auth/nonce', { address: this.address })
    const signature = await this.account.signMessage({ message })
    this.token = (await this.ok<{ token: string }>('POST', '/auth/verify', { message, signature })).token
    return this
  }

  sign(terms: Api['SprintTerms'], escrow: Address, chainId = config.chainId): Promise<Hex> {
    return this.account.signTypedData({
      domain: { name: 'SprintEscrow', version: '1', chainId, verifyingContract: escrow },
      types: sprintTermsTypes, primaryType: 'SprintTerms',
      message: {
        ...terms, user: terms.user as Address, agent: terms.agent as Address, roadmapHash: terms.roadmapHash as Hex,
        deadline: BigInt(terms.deadline), fundBy: BigInt(terms.fundBy), nonce: BigInt(terms.nonce), taskCosts: terms.taskCosts.map(BigInt),
      },
    })
  }

  async events(): Promise<string[]> {
    return (await this.ok<{ items: Api['InboxEvent'][] }>('GET', '/inbox?limit=100')).items.map((e) => e.type)
  }
}

// ------------------------------------------------ Stand-ins for the chain and GitHub

type Emit = { [N in ChainEvent['name']]: [N, Extract<ChainEvent, { name: N }>['args']] }[ChainEvent['name']]

/** Plays back events we write by hand. The real contract is used in e2e.test.ts. */
export class FakeChain implements ChainPort, EventSource {
  escrow = getAddress('0x00000000000000000000000000000000000e5c20')
  usdc = getAddress('0x00000000000000000000000000000000000005dc')
  usedNonces = new Set<string>()
  facts = new Map<bigint, SprintFacts>()
  kleros: KlerosState = { stage: 'evidence', currentRuling: null }
  log: ChainEvent[][] = []
  reader = new ChainReader(this, { source: 'fake', startBlock: 1n, confirmations: 0n, range: 3n })

  disputeCosts = async (): Promise<DisputeCosts> => ({ fee: 750_000_000_000_000_000n, stake: 750_000_000_000_000_000n })
  isNonceUsed = async (_: Address, nonce: bigint): Promise<boolean> => this.usedNonces.has(nonce.toString())
  sprintFacts = async (id: bigint): Promise<SprintFacts> => this.facts.get(id)!
  klerosState = async (): Promise<KlerosState> => this.kleros
  blockNumber = async (): Promise<bigint> => BigInt(this.log.length)
  events = async (from: bigint, to: bigint): Promise<ChainEvent[]> => this.log.slice(Number(from) - 1, Number(to)).flat()

  /** Each call is one block with one transaction. */
  async emit(...events: Emit[]): Promise<void> {
    const txHash = `0x${randomBytes(32).toString('hex')}` as Hex
    this.log.push(events.map(([name, args], logIndex) => ({ name, args, txHash, logIndex, at: new Date() }) as ChainEvent))
    await this.reader.sync()
  }

  async fund(id: bigint, roadmap: Api['Roadmap'], change: { user?: Address; facts?: Partial<SprintFacts> } = {}): Promise<void> {
    this.facts.set(id, { arbitrator: roadmap.terms.arbitrator === 0 ? 'kleros' : 'mock', deadline: BigInt(roadmap.terms.deadline), reviewPeriod: roadmap.terms.reviewPeriod, ...change.facts })
    await this.emit(['SprintFunded', {
      sprintId: id, user: change.user ?? roadmap.terms.user as Address, agent: roadmap.terms.agent as Address, roadmapHash: roadmap.roadmapHash as Hex,
      jobCost: BigInt(roadmap.jobCost), platformFee: BigInt(roadmap.platformFee),
    }])
  }
}

export class FakeGitHub implements GitHubPort {
  org = 'DaemonAgents'
  repos = new Set<string>()
  files = new Map<string, Buffer>()
  issues: (Issue & { title: string; labels: string[]; state: string })[] = []
  merged = new Map<number, string>()
  failNext: string | null = null
  private guard(name: string): void {
    if (this.failNext === name) throw new Error('GitHub is down')
  }
  createRepository = async (name: string) => { this.guard('repo'); this.repos.add(name); return { url: `https://github.com/${this.org}/${name}` } }
  putFile = async (repo: string, path: string, data: Buffer) => { this.guard('file'); this.files.set(path, data); return { url: `https://github.com/${this.org}/${repo}/blob/abc/${encodeURI(path)}` } }
  listIssues = async () => this.issues
  createIssue = async (repo: string, issue: { title: string; body: string; labels: string[] }) => {
    if (this.issues.length === 1) this.guard('second issue')
    const number = this.issues.length + 1
    const made = { ...issue, number, url: `https://github.com/${this.org}/${repo}/issues/${number}`, state: 'open' }
    this.issues.push(made)
    return made
  }
  updateIssue = async (_: string, number: number, change: { labels: string[]; state: 'open' | 'closed' }) => { Object.assign(this.issues[number - 1]!, change) }
  mergedByPerson = async (_: string, pull: number) => { const login = this.merged.get(pull); return login ? { login } : null }
}

export class FakeIpfs implements IpfsPort {
  files = new Map<string, Record<string, unknown>>()
  down = false
  add = async (name: string, content: string): Promise<string> => {
    if (this.down) throw new Error('IPFS is down')
    const uri = `/ipfs/bafy${createHash('sha256').update(name + content).digest('hex')}`
    this.files.set(uri, JSON.parse(content) as Record<string, unknown>)
    return uri
  }
}

export function useFakes(github = false): { chain: FakeChain; github: FakeGitHub } {
  const fakes = { chain: new FakeChain(), github: new FakeGitHub() }
  services.chain = fakes.chain
  services.ipfs = null
  services.github = github ? fakes.github : null
  return fakes
}

// ------------------------------------------------ Common steps

export const inFuture = (seconds: number): string => new Date(Date.now() + seconds * 1000).toISOString()
export const listingInput = { name: 'Test coder', kind: 'ai_agent', description: 'Writes code', services: ['coding'], guidePrices: { one_time: '50000000', retainer: '90000000' }, visible: true }

export function roadmapInput(costs: string[], change: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    goal: 'A working page', goalCheck: 'It opens', deadline: inFuture(3600), fundBy: inFuture(1800),
    tasks: costs.map((cost, i) => ({ title: `Task ${i}`, acceptanceCriterion: `Criterion ${i}`, evidenceType: 'link', dueDate: inFuture(3000), cost })), ...change,
  }
}

export interface Hired { user: Person; agent: Person; listing: Api['Listing']; job: Api['Job'] }

export async function hire(change: Record<string, unknown> = {}): Promise<Hired> {
  const user = await new Person().login()
  const agent = await new Person().login()
  const listing = await agent.ok<Api['Listing']>('POST', '/listings', listingInput)
  const job = await user.ok<Api['Job']>('POST', '/jobs', {
    listingId: listing.id, hiringType: 'one_time', title: 'Build a page', description: 'Please', wantedBy: inFuture(86400), demo: { arbitrator: 'mock', reviewPeriodSeconds: 60 }, ...change,
  })
  return { user, agent, listing, job }
}

export async function sendRoadmap(agent: Person, jobId: string, escrow: Address, input: Record<string, unknown>): Promise<Api['Roadmap']> {
  const draft = await agent.ok<Api['Roadmap']>('POST', `/jobs/${jobId}/roadmaps`, input)
  return agent.ok<Api['Roadmap']>('POST', `/roadmaps/${draft.id}/signature`, { signature: await agent.sign(draft.terms, escrow) })
}

export async function hireAndFund(chain: FakeChain, id: bigint, costs: string[], jobChange?: Record<string, unknown>, roadmapChange?: Record<string, unknown>): Promise<Hired & { roadmap: Api['Roadmap']; sprint: () => Promise<Api['Sprint']> }> {
  const hired = await hire(jobChange)
  const roadmap = await sendRoadmap(hired.agent, hired.job.id, chain.escrow, roadmapInput(costs, roadmapChange))
  await hired.user.ok('POST', `/roadmaps/${roadmap.id}/approve`)
  await chain.fund(id, roadmap)
  return { ...hired, roadmap, sprint: () => hired.user.ok<Api['Sprint']>('GET', `/sprints/${roadmap.sprintId}`) }
}

export async function submit(chain: FakeChain, id: bigint, agent: Person, task: Api['Task']): Promise<Api['Evidence']> {
  const e = await agent.ok<Api['Evidence']>('POST', `/tasks/${task.id}/evidence`, { type: 'link', url: 'https://example.com/result' })
  await chain.emit(['TaskSubmitted', { sprintId: id, taskIndex: BigInt(task.index), evidenceHash: e.evidenceHash as Hex }])
  return e
}

export const hashOf = (text: string): Hex => keccak256(stringToBytes(text))
