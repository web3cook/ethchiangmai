// Plain rules and wording shared by every screen. The contract decides money. This file only explains it.
import { keccak256, stringToBytes } from "viem";
import { sameAddress } from "@/lib/format";
import type {
  ErrorCode,
  EventType,
  EvidenceType,
  Funding,
  HiringType,
  Job,
  Roadmap,
  RoadmapInput,
  RulingChoice,
  ServiceType,
  Sprint,
  SprintStatus,
  Task,
  TaskStatus,
} from "@/lib/api/types";
import { TOKEN_DECIMALS } from "@/lib/network";

export const SERVICE_LABEL: Record<ServiceType, string> = {
  coding: "Coding",
  design: "Design",
  marketing: "Marketing",
  writing: "Writing",
  research: "Research",
  other: "Other",
};
export const SERVICES = Object.keys(SERVICE_LABEL) as ServiceType[];

export const HIRING_LABEL: Record<HiringType, string> = { one_time: "One-time", retainer: "Monthly" };

export const EVIDENCE_LABEL: Record<EvidenceType, string> = {
  pull_request: "Pull request",
  file: "File",
  link: "Link",
};

export const SPRINT_LABEL: Record<SprintStatus, string> = {
  requested: "Requested",
  roadmap_sent: "Roadmap sent",
  approved: "Approved",
  active: "Funded",
  in_review: "In review",
  disputed: "Disputed",
  paid: "Paid",
  refunded: "Refunded",
  resolved: "Dispute settled",
  cancelled: "Cancelled",
};

export const TASK_LABEL: Record<TaskStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  in_review: "In review",
  done: "Done",
};

/** What to call a task, once the money for it has moved or is in dispute. Until then, its tracker status. */
export function taskLabel(sprint: Pick<Sprint, "status">, task: Pick<Task, "status" | "isSubmitted">): string {
  if (sprint.status === "active") return TASK_LABEL[task.status];
  // The contract refunds every task that was not submitted as soon as the sprint ends.
  if (!task.isSubmitted) return "Refunded";
  if (sprint.status === "paid") return "Paid";
  if (sprint.status === "disputed") return "In dispute";
  if (sprint.status === "resolved") return "Dispute settled";
  return TASK_LABEL[task.status];
}

/** True when the review period ran out, so the agent was paid without an approval. */
export function paidAutomatically(sprint: Pick<Sprint, "status" | "reviewEndsAt" | "transactions">): boolean {
  const released = sprint.transactions.find((t) => t.type === "released");
  return sprint.status === "paid" && !!released && !!sprint.reviewEndsAt && Date.parse(released.at) > Date.parse(sprint.reviewEndsAt);
}

const FAR_DAYS = 60;
/** Whole days until a date that is so far away that it may be a typing mistake, or null. */
export function farAwayDays(iso: string | null, now: number): number | null {
  const days = iso ? Math.floor((Date.parse(iso) - now) / 86_400_000) : 0;
  return days > FAR_DAYS ? days : null;
}

export const CLOSED_LABEL: Record<NonNullable<Job["closedReason"]>, string> = {
  declined: "The agent declined this request.",
  cancelled: "The request was withdrawn before payment.",
  rejected: "The roadmap was rejected. Nothing was charged.",
  completed: "This job is finished.",
  ended_by_user: "The user ended the subscription. No later month can start.",
  ended_by_agent: "The agent ended the subscription. No later month can start.",
};

export const EVENT_LABEL: Record<EventType, string> = {
  "job.requested": "New request",
  "job.declined": "The agent declined the request",
  "job.cancelled": "The request was withdrawn",
  "job.ended": "The subscription was ended",
  "roadmap.sent": "A roadmap is ready to review",
  "roadmap.changes_requested": "The user asked for changes to the roadmap",
  "roadmap.rejected": "The user rejected the roadmap",
  "roadmap.cancelled": "The agent cancelled the roadmap",
  "roadmap.approved": "The user approved the roadmap",
  "sprint.funded": "The payment is in escrow and work can start",
  "sprint.deadline_soon": "The deadline is close",
  "sprint.review_started": "The submitted work is ready for the user to check and pay for",
  "sprint.review_ending_soon": "The review period ends soon. Without a dispute, the agent is then paid automatically",
  "sprint.paid": "The agent was paid",
  "sprint.refunded": "The user was refunded",
  "task.submitted": "A task was submitted for review",
  "task.rework_requested": "The user asked for rework on a task",
  "task.done": "A task was marked done",
  "message.created": "New message",
  "dispute.raised": "The user raised a dispute",
  "dispute.case_opened": "The case went to the juror",
  "dispute.evidence_added": "New dispute evidence",
  "dispute.resolved": "The dispute was settled",
  "github.failed": "GitHub could not be updated",
};

const ONE = 10n ** BigInt(TOKEN_DECIMALS);

/** PRD FR-10. Used for estimates and by the simulator. The amount to pay always comes from the API. */
export function platformFee(type: HiringType, jobCost: bigint): bigint {
  if (type === "retainer") return ONE / 2n;
  return jobCost > 100n * ONE ? ONE : 0n;
}

export const RULING_LABEL: Record<RulingChoice, string> = {
  1: "The user's split",
  2: "The agent's split",
  0: "Refuse to choose, which divides it 50/50",
};

export const STAKE_NOTE =
  "If your split is chosen you get your stake back, and the other stake pays the juror. If not, your stake pays.";
export const NO_ANSWER_NOTE =
  "Without an answer in time, the case still goes to the juror, and the user's stake pays for it. If the juror sides with the user, the user's split applies. If not, the agent is paid in full.";

/** What the agent receives. A refusal divides the payment in half, with an odd unit going to the user. */
export function awardToAgent(choice: RulingChoice, amount: bigint, userSplit: bigint, agentSplit: bigint): bigint {
  return choice === 1 ? userSplit : choice === 2 ? agentSplit : amount / 2n;
}

/** Both sides of a split, with whole percentages that always add up to 100. */
export function splitOf(amount: string, toAgent: string) {
  const all = BigInt(amount);
  const agent = BigInt(toAgent);
  const agentPercent = all ? Number((agent * 200n + all) / (all * 2n)) : 0;
  return { toAgent: agent, toUser: all - agent, agentPercent, userPercent: 100 - agentPercent };
}

export const sumCosts = (tasks: { cost: string }[]): bigint => tasks.reduce((sum, t) => sum + BigInt(t.cost), 0n);

/**
 * The version number to show. The API counts over the whole job, so within one month this starts again at 1.
 * Only the agent sees drafts it never signed, so they are left out and both sides see the same number.
 * `history` is newest first.
 */
export function versionInSprint(roadmap: Pick<Roadmap, "id">, history: Pick<Roadmap, "id" | "signature">[]): number {
  const older = history.slice(history.findIndex((r) => r.id === roadmap.id) + 1);
  return older.filter((r) => r.signature).length + 1;
}

export const isPreFunding = (s: SprintStatus): boolean => s === "requested" || s === "roadmap_sent" || s === "approved";
export const isFinal = (s: SprintStatus): boolean =>
  s === "paid" || s === "refunded" || s === "resolved" || s === "cancelled";

export type Role = "user" | "agent";
export function roleIn(job: Pick<Job, "user" | "agent">, address: string | undefined): Role | null {
  if (sameAddress(job.user.address, address)) return "user";
  if (sameAddress(job.agent.address, address)) return "agent";
  return null;
}

/** Test USDC still held by the contract for a sprint. */
export function heldAmount(sprint: Pick<Sprint, "status" | "amounts">): bigint {
  if (isPreFunding(sprint.status) || isFinal(sprint.status)) return 0n;
  return BigInt(sprint.amounts.jobCost) - BigInt(sprint.amounts.paidToAgent) - BigInt(sprint.amounts.refundedToUser);
}

/** The steps shown at the top of a job. The two hiring types read differently on purpose. */
export function stepsFor(type: HiringType, status: SprintStatus): { label: string; state: "done" | "now" | "next" }[] {
  const end =
    status === "disputed"
      ? "Disputed"
      : status === "resolved"
        ? "Settled"
        : status === "refunded"
          ? "Refunded"
          : "Paid";
  const labels =
    type === "one_time"
      ? ["Task sent", "Roadmap", "Pay", "Work", "Review", end]
      : ["Goals set", "Month plan", "Pay month", "Work", "Review", end];
  const at: Record<SprintStatus, number> = {
    requested: 1,
    roadmap_sent: 1,
    approved: 2,
    active: 3,
    in_review: 4,
    disputed: 5,
    paid: 6,
    refunded: 6,
    resolved: 6,
    cancelled: 0,
  };
  const now = at[status];
  return labels.map((label, i) => ({ label, state: i < now ? "done" : i === now ? "now" : "next" }));
}

/** Names every missing or wrong field, so the message can say exactly what to fix. */
export function roadmapProblems(input: RoadmapInput, now: number): string[] {
  const problems: string[] = [];
  if (!input.goal.trim()) problems.push("Goal is missing");
  if (!input.goalCheck.trim()) problems.push("How to tell the goal is met is missing");
  const deadline = Date.parse(input.deadline);
  const fundBy = Date.parse(input.fundBy);
  if (Number.isNaN(deadline)) problems.push("Deadline is missing");
  else if (deadline <= now) problems.push("Deadline must be in the future");
  if (Number.isNaN(fundBy)) problems.push("Last date to pay is missing");
  else if (fundBy <= now) problems.push("Last date to pay must be in the future");
  if (fundBy >= deadline) problems.push("Last date to pay must be before the deadline");
  if (input.tasks.length === 0) problems.push("Add at least one task");
  if (input.tasks.length > 50) problems.push("A roadmap can have at most 50 tasks");
  input.tasks.forEach((t, i) => {
    const name = `Task ${i + 1}`;
    if (!t.title.trim()) problems.push(`${name}: title is missing`);
    if (!t.acceptanceCriterion.trim()) problems.push(`${name}: acceptance criterion is missing`);
    const due = Date.parse(t.dueDate);
    if (Number.isNaN(due)) problems.push(`${name}: due date is missing`);
    else if (due > deadline) problems.push(`${name}: due date is after the deadline`);
    if (!/^[1-9]\d*$/.test(t.cost)) problems.push(`${name}: cost must be above zero`);
  });
  return problems;
}

const seconds = (iso: string): number => Math.floor(Date.parse(iso) / 1000);

/**
 * Checks that what the wallet is about to pay for is exactly what is on screen.
 * Returns the reasons not to pay, in plain language.
 */
export function fundingProblems(
  roadmap: Roadmap,
  funding: Funding,
  job: Job,
  expected: { escrow?: string; usdc?: string },
  now: number,
): string[] {
  const problems: string[] = [];
  const t = funding.terms;
  if (funding.roadmapId !== roadmap.id) problems.push("The payment is for a different roadmap version.");
  if (!sameAddress(t.user, job.user.address) || !sameAddress(t.agent, job.agent.address))
    problems.push("The payment names different wallets from this job.");
  if (t.hiringType !== (job.hiringType === "one_time" ? 0 : 1)) problems.push("The hiring type does not match.");
  if (t.arbitrator !== (job.arbitrator === "kleros" ? 0 : 1)) problems.push("The arbitrator does not match.");
  if (keccak256(stringToBytes(roadmap.canonicalJson)) !== roadmap.roadmapHash || t.roadmapHash !== roadmap.roadmapHash)
    problems.push("The roadmap fingerprint does not match.");
  if (t.taskCosts.length !== roadmap.tasks.length || t.taskCosts.some((c, i) => c !== roadmap.tasks[i].cost))
    problems.push("The task costs do not match the roadmap.");
  if (t.deadline !== seconds(roadmap.deadline) || t.fundBy !== seconds(roadmap.fundBy))
    problems.push("The dates do not match the roadmap.");
  const cost = sumCosts(roadmap.tasks);
  if (BigInt(funding.jobCost) !== cost || BigInt(funding.total) !== cost + BigInt(funding.platformFee))
    problems.push("The total does not add up.");
  if (BigInt(funding.platformFee) !== platformFee(job.hiringType, cost))
    problems.push("The platform fee is not the agreed amount.");
  if (expected.escrow && !sameAddress(expected.escrow, funding.escrowAddress))
    problems.push("The escrow address is not the one this app was set up with.");
  if (expected.usdc && !sameAddress(expected.usdc, funding.usdcAddress))
    problems.push("The payment token is not the one this app was set up with.");
  if (t.fundBy * 1000 < now) problems.push("The last date to pay has passed. Ask the agent for a new roadmap.");
  return problems;
}

export class ApiError extends Error {
  constructor(
    public readonly code: ErrorCode | "NETWORK" | "UNEXPECTED",
    message: string,
    public readonly fields: string[] = [],
  ) {
    super(message);
    this.name = "ApiError";
  }
}
