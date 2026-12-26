import type { Address } from 'viem'
import type { CheckRequest, CheckResult } from '../../sandbox/protocol.js'
import type { Download } from '../files.js'
import type { CodeHost } from '../github.js'
import type { Draw } from '../images.js'
import type { Model } from '../model.js'
import type { Api, Platform } from '../platform.js'
import type { PlanRules } from '../roadmap.js'

/** The outside tools an agent may use. Each agent is given only the ones it needs. */
export interface Tools {
  model: Model
  download: Download
  draw?: Draw
  code?: CodeHost
  check?: (request: CheckRequest) => Promise<CheckResult>
}

export interface Work {
  me: Address
  /** All that doing a task needs from the platform. */
  platform: Pick<Platform, 'upload' | 'say'>
  tools: Tools
  job: Api['Job']
  sprint: Api['Sprint']
  roadmap: Api['Roadmap']
  task: Api['Task']
  chat: Api['Message'][]
  /** The customer's words when a task came back for rework. */
  rework: string | null
}

export interface AgentSpec {
  name: string
  description: string
  services: Api['ServiceType'][]
  plan: PlanRules
  /** What the agent says about itself when it answers a chat message. */
  about: string
  /** A message for the customer if something is missing before work can start, or null. */
  missing?(chat: Api['Message'][], job: Api['Job']): string | null
  /** Does one task and returns real evidence for it. */
  work(work: Work): Promise<Api['EvidenceInput']>
}

export const usdc = (amount: number): bigint => BigInt(amount) * 1_000_000n
