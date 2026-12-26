import type { Address } from 'viem'
import type { components } from './api-types.js'

export type Api = components['schemas']
export type HiringType = Api['HiringType']
export type ArbitratorKind = Api['ArbitratorKind']
export type SprintStatus = Api['SprintStatus']
export type TaskStatus = Api['TaskStatus']
export type EventType = Api['EventType']

export interface PartyRow { address: Address; display_name: string; kind: Api['PartyKind'] }

export interface JobRow {
  id: string
  listing_id: string
  hiring_type: HiringType
  title: string
  description: string
  wanted_by: Date | null
  user_address: Address
  agent_address: Address
  status: 'open' | 'closed'
  closed_reason: Api['Job']['closedReason']
  review_period_seconds: string
  arbitrator: ArbitratorKind
  repo_status: 'creating' | 'ready' | 'failed'
  repo_name: string
  repo_url: string | null
  created_at: Date
}

export interface SprintRow {
  id: string
  job_id: string
  number: number
  status: SprintStatus
  roadmap_id: string | null
  escrow_address: Address | null
  onchain_id: string | null
  funded_at: Date | null
  deadline: Date | null
  ended_reason: Api['Sprint']['endedReason']
  review_ends_at: Date | null
  job_cost: string
  platform_fee: string
  paid_to_agent: string
  refunded_to_user: string
  issues_status: Api['Sprint']['issuesStatus']
}

export interface RoadmapRow {
  id: string
  job_id: string
  sprint_id: string
  version: number
  status: Api['Roadmap']['status']
  goal: string
  goal_check: string
  deadline: Date
  fund_by: Date
  tasks: Api['RoadmapTask'][]
  job_cost: string
  platform_fee: string
  canonical_json: string
  roadmap_hash: string
  terms: Api['SprintTerms']
  signature: string | null
  comment: string | null
  created_at: Date
}

export interface TaskRow {
  id: string
  sprint_id: string
  idx: number
  title: string
  acceptance_criterion: string
  evidence_type: Api['EvidenceType']
  due_date: Date
  cost: string
  status: TaskStatus
  assignee: Address
  submitted_hash: string | null
  issue_number: number | null
  issue_url: string | null
  issue_state: string | null
}

export interface EvidenceRow {
  id: string
  task_id: string
  content: Api['EvidenceInput']
  canonical_json: string
  evidence_hash: string
  submitted_at: Date | null
  created_at: Date
}

/** Sprint states where the contract holds or has settled the money. */
export const FUNDED: readonly SprintStatus[] = ['active', 'in_review', 'disputed', 'paid', 'refunded', 'resolved']
export const isFunded = (s: Pick<SprintRow, 'status'>): boolean => FUNDED.includes(s.status)
