// SIMULATED. An in-browser stand-in for the backend, the contracts and the demo agents.
// It follows PRD.md and openapi.yaml so that every screen can be used before the real parts are connected.
import { keccak256, stringToBytes } from "viem";
import type { Api } from "@/lib/api/api";
import type {
  Address,
  Conversation,
  Dispute,
  ErrorCode,
  Evidence,
  EvidenceInput,
  Funding,
  Hex,
  InboxEvent,
  Job,
  JobFile,
  Listing,
  Message,
  Party,
  Roadmap,
  RoadmapInput,
  RulingChoice,
  Split,
  Sprint,
  Task,
} from "@/lib/api/types";
import type { Chain, OnStep, TxStep } from "@/lib/chain/chain";
import { coin, money, sameAddress, shortAddress } from "@/lib/format";
import { ApiError, awardToAgent, isFinal, isPreFunding, platformFee, roadmapProblems, sumCosts } from "@/lib/rules";
import { GET_TOKENS, TOKEN_GIFT } from "@/lib/network";
import { BOTS, DEMO_USER, DEMO_WORKER, HIRING_BOT, WORKER_LISTING } from "./seed";

const THREE_DAYS = 259_200;
const DAY = 86_400_000;
const BOT_DELAY = 5_000;
const MAX_FILE = 10 * 1024 * 1024;
export const SIM_ORIGIN = "https://simulated.invalid";
/** 0.75 xDAI, the fee for one juror in the cheapest Kleros court on Gnosis. The real stake comes from the contract. */
export const SIM_STAKE = 750_000_000_000_000_000n;
const USDC: Address = "0x00000000000000000000000000000000000005dC";
const ESCROW: Address = "0x00000000000000000000000000000000000E5C70";

interface SprintRow extends Sprint {
  reviewPeriod: number;
  /** When a bot last acted or the state last changed. Bots wait a moment after it. */
  touchedAt: number;
}

interface State {
  version: 6;
  parties: Record<string, Party>;
  listings: Listing[];
  jobs: (Omit<Job, "sprints"> & { reviewPeriod: number })[];
  sprints: SprintRow[];
  roadmaps: Roadmap[];
  conversations: Conversation[];
  messages: Message[];
  files: JobFile[];
  disputes: Dispute[];
  /** Splits the agent saved but has not staked for yet, by sprint. */
  answers: Record<string, Split>;
  inbox: { to: string; event: InboxEvent }[];
  /** Test USDC, and below it xDAI for stakes, both in their smallest units. */
  balances: Record<string, string>;
  coins: Record<string, string>;
  counter: number;
}

export interface SimStorage {
  read(): string | null;
  write(value: string): void;
}

const clone = <T>(v: T): T => structuredClone(v);
const fail = (code: ErrorCode, message: string, fields: string[] = []): never => {
  throw new ApiError(code, message, fields);
};
const hash = (text: string): Hex => keccak256(stringToBytes(text));
const key = (a: string) => a.toLowerCase();

export class Simulator {
  private s: State;

  constructor(
    private readonly storage: SimStorage,
    private readonly now: () => number = Date.now,
    private readonly walletDelay = 500,
  ) {
    this.s = this.load();
  }

  // ------------------------------------------------------------- storage

  private load(): State {
    try {
      const saved = JSON.parse(this.storage.read() ?? "null") as State | null;
      if (saved?.version === 6) return saved;
    } catch {
      // Unreadable saved data. Start again below.
    }
    return this.seed();
  }

  private seed(): State {
    this.s = {
      version: 6,
      parties: {},
      listings: [],
      jobs: [],
      sprints: [],
      roadmaps: [],
      conversations: [],
      messages: [],
      files: [],
      disputes: [],
      answers: {},
      inbox: [],
      balances: {},
      coins: {},
      counter: 0,
    };
    for (const p of [DEMO_USER, DEMO_WORKER, HIRING_BOT, ...BOTS.map((b) => b.party)]) {
      this.s.parties[key(p.address)] = p;
      this.s.balances[key(p.address)] = "1000000000";
      this.s.coins[key(p.address)] = (10n ** 19n).toString();
    }
    const add = (party: Party, input: Listing | (typeof BOTS)[number]["listing"]) =>
      this.s.listings.push({ ...input, id: this.id(), owner: party.address, createdAt: this.iso() });
    BOTS.forEach((b) => add(b.party, b.listing));
    add(DEMO_WORKER, WORKER_LISTING);
    this.createJob(HIRING_BOT.address, {
      listingId: this.s.listings[this.s.listings.length - 1].id,
      hiringType: "one_time",
      title: "Icon set for a weather app",
      description: "Twelve line icons in one style, as SVG files. Sent by a simulated AI agent.",
      wantedBy: this.iso(this.now() + 3 * DAY),
      demo: { reviewPeriodSeconds: 120, arbitrator: "mock" },
    });
    return this.s;
  }

  reset(): void {
    this.seed();
    this.save();
  }

  private save(): void {
    this.storage.write(JSON.stringify(this.s));
  }

  /** Every call reads the latest saved state first, so two tabs can act as the two sides. */
  private run<T>(work: () => T): T {
    this.s = this.load();
    this.tick();
    try {
      const result = clone(work());
      this.save();
      return result;
    } catch (e) {
      // Leave nothing half done.
      this.s = this.load();
      throw e;
    }
  }

  // ------------------------------------------------------------- helpers

  private id(): string {
    const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
    let n = BigInt(this.now()) * 1_000_000n + BigInt(this.s.counter++);
    let out = "";
    for (let i = 0; i < 26; i++) {
      out = alphabet[Number(n % 32n)] + out;
      n /= 32n;
    }
    return out;
  }
  private iso(ms = this.now()): string {
    return new Date(ms).toISOString();
  }
  private party(address: string): Party {
    return (
      this.s.parties[key(address)] ?? {
        address: address as Address,
        displayName: shortAddress(address),
        kind: "person",
      }
    );
  }
  private find<T extends { id: string }>(rows: T[], id: string, what: string): T {
    return rows.find((r) => r.id === id) ?? fail("NOT_FOUND", `This ${what} does not exist.`);
  }
  private jobRow(id: string) {
    return this.find(this.s.jobs, id, "job");
  }
  private side(jobId: string, me: string): "user" | "agent" {
    const job = this.jobRow(jobId);
    if (sameAddress(job.user.address, me)) return "user";
    if (sameAddress(job.agent.address, me)) return "agent";
    return fail("NOT_ALLOWED", "Only the two sides of this job can see or change it.");
  }
  private only(jobId: string, me: string, side: "user" | "agent"): void {
    if (this.side(jobId, me) !== side) fail("NOT_ALLOWED", `Only the ${side} of this job can do this.`);
  }
  private jobView(job: State["jobs"][number]): Job {
    const { reviewPeriod: _reviewPeriod, ...rest } = job;
    void _reviewPeriod;
    return {
      ...rest,
      user: this.party(job.user.address),
      agent: this.party(job.agent.address),
      sprints: this.s.sprints
        .filter((x) => x.jobId === job.id)
        .map((x) => ({ id: x.id, number: x.number, status: x.status })),
    };
  }
  private sprintView(row: SprintRow): Sprint {
    const { reviewPeriod: _reviewPeriod, touchedAt: _touchedAt, ...rest } = row;
    void _reviewPeriod;
    void _touchedAt;
    return { ...rest, tasks: row.tasks.map((t) => this.taskView(t)) };
  }
  private taskView(t: Task): Task {
    return { ...t, isOverdue: t.status !== "done" && !t.isSubmitted && Date.parse(t.dueDate) < this.now() };
  }
  private latest(jobId: string): SprintRow {
    return this.s.sprints.filter((x) => x.jobId === jobId).at(-1)!;
  }
  private notify(
    to: string[],
    type: InboxEvent["type"],
    ids: Partial<Omit<InboxEvent, "eventId" | "type" | "createdAt">>,
  ): void {
    for (const address of to)
      this.s.inbox.push({
        to: key(address),
        event: {
          eventId: this.id(),
          type,
          jobId: null,
          sprintId: null,
          roadmapId: null,
          taskId: null,
          conversationId: null,
          ...ids,
          createdAt: this.iso(),
        },
      });
  }
  private tx(row: SprintRow, type: Sprint["transactions"][number]["type"]): void {
    const h = hash(this.id());
    row.transactions.push({ type, hash: h, url: `${SIM_ORIGIN}/tx/${h}`, at: this.iso() });
    row.touchedAt = this.now();
  }
  private move(address: string, amount: bigint): void {
    this.s.balances[key(address)] = (BigInt(this.s.balances[key(address)] ?? "0") + amount).toString();
  }
  private moveCoins(address: string, amount: bigint): void {
    this.s.coins[key(address)] = (BigInt(this.s.coins[key(address)] ?? "0") + amount).toString();
  }
  private sprintByChainId(onchainId: string): SprintRow {
    return this.s.sprints.find((x) => x.onchainId === onchainId) ?? fail("NOT_FOUND", "The contract does not know this sprint.");
  }
  private newSprint(jobId: string, number: number): SprintRow {
    const row: SprintRow = {
      id: this.id(),
      jobId,
      number,
      status: "requested",
      onchainId: null,
      roadmapId: null,
      deadline: null,
      endedReason: null,
      reviewEndsAt: null,
      amounts: { jobCost: "0", platformFee: "0", submitted: "0", paidToAgent: "0", refundedToUser: "0" },
      issuesStatus: "not_started",
      tasks: [],
      transactions: [],
      reviewPeriod: this.jobRow(jobId).reviewPeriod,
      touchedAt: this.now(),
    };
    this.s.sprints.push(row);
    return row;
  }
  private close(jobId: string, reason: NonNullable<Job["closedReason"]>): void {
    const job = this.jobRow(jobId);
    job.status = "closed";
    job.closedReason ??= reason;
  }
  private required(values: Record<string, string>): void {
    const missing = Object.entries(values)
      .filter(([, v]) => !v.trim())
      .map(([k]) => k);
    if (missing.length) fail("INVALID_INPUT", `Fill in: ${missing.join(", ")}.`, missing);
  }

  // ------------------------------------------------------------- jobs and roadmaps

  private createJob(me: string, input: Parameters<Api["createJob"]>[0]): Job {
    const listing = this.find(this.s.listings, input.listingId, "listing");
    this.required({ title: input.title, description: input.description });
    if (input.hiringType === "one_time" && !input.wantedBy)
      fail("INVALID_INPUT", "Fill in: wantedBy.", ["wantedBy"]);
    if (!listing.guidePrices[input.hiringType]) fail("INVALID_INPUT", "This agent does not offer that type of work.");
    if (sameAddress(listing.owner, me)) fail("NOT_ALLOWED", "You cannot hire yourself.");
    const reviewPeriod = input.demo?.reviewPeriodSeconds ?? THREE_DAYS;
    const jobId = this.id();
    const conversationId = this.id();
    const job: State["jobs"][number] = {
      id: jobId,
      listingId: listing.id,
      hiringType: input.hiringType,
      title: input.title,
      description: input.description,
      wantedBy: input.wantedBy ?? null,
      user: this.party(me),
      agent: this.party(listing.owner),
      status: "open",
      closedReason: null,
      isDemoClock: reviewPeriod !== THREE_DAYS,
      arbitrator: input.demo?.arbitrator ?? "kleros",
      repository: { status: "ready", url: `${SIM_ORIGIN}/repo/${jobId}`, isPublic: true },
      conversationId,
      createdAt: this.iso(),
      reviewPeriod,
    };
    this.s.jobs.push(job);
    this.s.conversations.push({
      id: conversationId,
      listingId: listing.id,
      jobId,
      user: job.user,
      agent: job.agent,
      lastMessageAt: null,
    });
    this.newSprint(jobId, 1);
    this.notify([listing.owner], "job.requested", { jobId, conversationId });
    return this.jobView(job);
  }

  private createRoadmap(me: string, jobId: string, input: RoadmapInput): Roadmap {
    this.only(jobId, me, "agent");
    const job = this.jobRow(jobId);
    if (job.status === "closed") fail("WRONG_STATUS", "This job is closed.");
    let sprint = this.latest(jobId);
    if (!isPreFunding(sprint.status)) {
      if (job.hiringType === "one_time") fail("WRONG_STATUS", "This job is already funded.");
      sprint = this.newSprint(jobId, sprint.number + 1);
    }
    const problems = roadmapProblems(input, this.now());
    if (problems.length) fail("INVALID_INPUT", problems.join(". ") + ".", problems);
    const id = this.id();
    const version = this.s.roadmaps.filter((r) => r.sprintId === sprint.id).length + 1;
    const canonicalJson = JSON.stringify({ roadmapId: id, version, ...input });
    const roadmapHash = hash(canonicalJson);
    const cost = sumCosts(input.tasks);
    const roadmap: Roadmap = {
      ...input,
      id,
      jobId,
      sprintId: sprint.id,
      version,
      status: "unsigned",
      jobCost: cost.toString(),
      platformFee: platformFee(job.hiringType, cost).toString(),
      canonicalJson,
      roadmapHash,
      terms: {
        user: job.user.address,
        agent: job.agent.address,
        hiringType: job.hiringType === "one_time" ? 0 : 1,
        arbitrator: job.arbitrator === "kleros" ? 0 : 1,
        deadline: Math.floor(Date.parse(input.deadline) / 1000),
        fundBy: Math.floor(Date.parse(input.fundBy) / 1000),
        reviewPeriod: job.reviewPeriod,
        roadmapHash,
        nonce: String(this.s.counter++),
        taskCosts: input.tasks.map((t) => t.cost),
      },
      signature: null,
      comment: null,
      createdAt: this.iso(),
    };
    this.s.roadmaps.push(roadmap);
    return roadmap;
  }

  private signRoadmap(me: string, id: string, signature: Hex): Roadmap {
    const roadmap = this.find(this.s.roadmaps, id, "roadmap");
    this.only(roadmap.jobId, me, "agent");
    const sprint = this.find(this.s.sprints, roadmap.sprintId, "sprint");
    if (roadmap.status !== "unsigned" || !isPreFunding(sprint.status))
      fail("WRONG_STATUS", "This roadmap can no longer be sent.");
    for (const r of this.s.roadmaps)
      if (r.sprintId === sprint.id && r.id !== id && r.status !== "unsigned") r.status = "replaced";
    roadmap.signature = signature;
    roadmap.status = "sent";
    sprint.status = "roadmap_sent";
    sprint.roadmapId = id;
    sprint.touchedAt = this.now();
    this.notify([this.jobRow(roadmap.jobId).user.address], "roadmap.sent", {
      jobId: roadmap.jobId,
      sprintId: sprint.id,
      roadmapId: id,
    });
    return roadmap;
  }

  private decide(me: string, id: string): { roadmap: Roadmap; sprint: SprintRow } {
    const roadmap = this.find(this.s.roadmaps, id, "roadmap");
    this.only(roadmap.jobId, me, "user");
    const sprint = this.find(this.s.sprints, roadmap.sprintId, "sprint");
    if (sprint.roadmapId !== id) fail("OUTDATED_ROADMAP", "The agent sent a newer version. Review that one.");
    if (!isPreFunding(sprint.status)) fail("WRONG_STATUS", "This roadmap is already closed.");
    sprint.touchedAt = this.now();
    return { roadmap, sprint };
  }

  private approveRoadmap(me: string, id: string): Funding {
    const { roadmap, sprint } = this.decide(me, id);
    if (roadmap.status !== "sent" && roadmap.status !== "approved")
      fail("WRONG_STATUS", "This roadmap cannot be approved now.");
    if (Date.parse(roadmap.fundBy) < this.now())
      fail("DEADLINE_PASSED", "The last date to pay has passed. Ask the agent for a new version.");
    if (roadmap.status === "sent")
      this.notify([this.jobRow(roadmap.jobId).agent.address], "roadmap.approved", {
        jobId: roadmap.jobId,
        sprintId: sprint.id,
        roadmapId: id,
      });
    roadmap.status = "approved";
    sprint.status = "approved";
    return {
      roadmapId: id,
      escrowAddress: ESCROW,
      usdcAddress: USDC,
      terms: roadmap.terms,
      agentSignature: roadmap.signature as Hex,
      jobCost: roadmap.jobCost,
      platformFee: roadmap.platformFee,
      total: (BigInt(roadmap.jobCost) + BigInt(roadmap.platformFee)).toString(),
    };
  }

  private cancelUnfunded(sprint: SprintRow): void {
    sprint.status = "cancelled";
    sprint.touchedAt = this.now();
  }

  private endRetainer(me: string, jobId: string): Job {
    const side = this.side(jobId, me);
    const job = this.jobRow(jobId);
    if (job.hiringType !== "retainer") fail("WRONG_STATUS", "Only a monthly job can be ended.");
    if (job.status === "closed") fail("WRONG_STATUS", "This subscription has already ended.");
    this.close(jobId, side === "user" ? "ended_by_user" : "ended_by_agent");
    const sprint = this.latest(jobId);
    if (isPreFunding(sprint.status)) this.cancelUnfunded(sprint);
    this.notify([side === "user" ? job.agent.address : job.user.address], "job.ended", { jobId });
    return this.jobView(job);
  }

  // ------------------------------------------------------------- the simulated contract

  private fund(me: string, funding: Funding): void {
    const { roadmap, sprint } = this.decide(me, funding.roadmapId);
    if (roadmap.status !== "approved") fail("WRONG_STATUS", "Approve the roadmap first.");
    if (Date.parse(roadmap.fundBy) < this.now()) fail("DEADLINE_PASSED", "The last date to pay has passed.");
    const total = BigInt(roadmap.jobCost) + BigInt(roadmap.platformFee);
    const held = BigInt(this.s.balances[key(me)] ?? "0");
    if (held < total)
      throw new Error(
        `Your wallet has ${money(held)} and this needs ${money(total)}. ${GET_TOKENS} Nothing was charged.`,
      );
    this.move(me, -total);
    roadmap.status = "funded";
    sprint.status = "active";
    sprint.onchainId = String(this.s.sprints.filter((x) => x.onchainId).length + 1);
    sprint.deadline = roadmap.deadline;
    sprint.amounts.jobCost = roadmap.jobCost;
    sprint.amounts.platformFee = roadmap.platformFee;
    sprint.issuesStatus = "ready";
    sprint.tasks = roadmap.tasks.map((t, index) => ({
      ...t,
      id: this.id(),
      sprintId: sprint.id,
      index,
      status: "todo",
      isOverdue: false,
      isSubmitted: false,
      assignee: roadmap.terms.agent,
      issueUrl: `${SIM_ORIGIN}/repo/${roadmap.jobId}/issues/${index + 1}`,
      evidence: null,
      history: [],
    }));
    this.tx(sprint, "funded");
    const ids = { jobId: sprint.jobId, sprintId: sprint.id };
    this.notify([roadmap.terms.agent, roadmap.terms.user], "sprint.funded", ids);
  }

  private endSprint(sprint: SprintRow, reason: NonNullable<Sprint["endedReason"]>): void {
    const job = this.jobRow(sprint.jobId);
    const open = sumCosts(sprint.tasks.filter((t) => !t.isSubmitted));
    const submitted = BigInt(sprint.amounts.submitted);
    const from = reason === "deadline_passed" ? Date.parse(sprint.deadline!) : this.now();
    sprint.endedReason = reason;
    sprint.amounts.refundedToUser = open.toString();
    this.move(job.user.address, open);
    this.tx(sprint, "ended");
    const ids = { jobId: job.id, sprintId: sprint.id };
    if (submitted === 0n) {
      sprint.status = "refunded";
      this.tx(sprint, "refunded");
      this.notify([job.user.address, job.agent.address], "sprint.refunded", ids);
      this.finish(job);
      return;
    }
    sprint.status = "in_review";
    // As in the contract: finishing early never shortens the user's time to check the work.
    sprint.reviewEndsAt = this.iso(Math.max(from + sprint.reviewPeriod * 1000, Date.parse(sprint.deadline!)));
    this.notify([job.user.address, job.agent.address], "sprint.review_started", ids);
  }

  private finish(job: State["jobs"][number]): void {
    if (job.hiringType === "one_time") this.close(job.id, "completed");
  }

  private pay(sprint: SprintRow): void {
    const job = this.jobRow(sprint.jobId);
    sprint.status = "paid";
    sprint.amounts.paidToAgent = sprint.amounts.submitted;
    this.move(job.agent.address, BigInt(sprint.amounts.submitted));
    this.tx(sprint, "released");
    this.notify([job.user.address, job.agent.address], "sprint.paid", { jobId: job.id, sprintId: sprint.id });
    this.finish(job);
  }

  private setTask(task: Task, status: Task["status"], by: string, comment: string | null = null): void {
    task.history.push({ change: "status", from: task.status, to: status, by: by as Address, comment, at: this.iso() });
    task.status = status;
  }

  private addEvidence(me: string, taskId: string, content: EvidenceInput): Evidence {
    const { task, sprint } = this.task(me, taskId, "agent");
    if (sprint.status !== "active") fail("WRONG_STATUS", "The sprint has ended, so evidence can no longer change.");
    if (content.type === "pull_request") {
      this.required({ pullRequestUrl: content.pullRequestUrl, commit: content.commit, testResult: content.testResult });
      if (!/^[0-9a-f]{40}$/.test(content.commit))
        fail("INVALID_INPUT", "The commit must be the full 40-character hash.", ["commit"]);
    } else if (content.type === "file") this.find(this.s.files, content.fileId, "file");
    else this.required({ url: content.url });
    const id = this.id();
    const canonicalJson = JSON.stringify({ evidenceId: id, taskId, content });
    const evidence: Evidence = {
      id,
      taskId,
      content,
      canonicalJson,
      evidenceHash: hash(canonicalJson),
      isSubmitted: false,
      createdAt: this.iso(),
    };
    task.evidence = evidence;
    return evidence;
  }

  private submitTask(me: string, onchainId: string, index: number, evidenceHash: string): void {
    const sprint = this.sprintByChainId(onchainId);
    this.only(sprint.jobId, me, "agent");
    if (sprint.status !== "active") fail("WRONG_STATUS", "The sprint has ended.");
    const task = sprint.tasks[index];
    if (task.evidence?.evidenceHash !== evidenceHash) fail("EVIDENCE_REQUIRED", "Add evidence before submitting.");
    task.evidence!.isSubmitted = true;
    if (!task.isSubmitted) {
      task.isSubmitted = true;
      sprint.amounts.submitted = (BigInt(sprint.amounts.submitted) + BigInt(task.cost)).toString();
    }
    this.setTask(task, "in_review", me);
    this.tx(sprint, "task_submitted");
    this.notify([this.jobRow(sprint.jobId).user.address], "task.submitted", {
      jobId: sprint.jobId,
      sprintId: sprint.id,
      taskId: task.id,
    });
    if (sprint.tasks.every((t) => t.isSubmitted)) this.endSprint(sprint, "all_submitted");
  }

  private task(me: string, taskId: string, side?: "user" | "agent"): { task: Task; sprint: SprintRow } {
    for (const sprint of this.s.sprints) {
      const task = sprint.tasks.find((t) => t.id === taskId);
      if (task) {
        if (side) this.only(sprint.jobId, me, side);
        else this.side(sprint.jobId, me);
        return { task, sprint };
      }
    }
    return fail("NOT_FOUND", "This task does not exist.");
  }

  /** The contract's limits: the user proposes less than the full amount, and the agent more than the user. */
  private share(toAgent: string, amount: string, userSplit?: string): void {
    const ok =
      /^\d+$/.test(toAgent) &&
      (userSplit === undefined
        ? BigInt(toAgent) < BigInt(amount)
        : BigInt(toAgent) > BigInt(userSplit) && BigInt(toAgent) <= BigInt(amount));
    if (!ok) fail("INVALID_INPUT", userSplit === undefined ? `Propose less than ${money(amount)}.` : `Propose more than ${money(userSplit)}, up to ${money(amount)}.`, ["toAgent"]);
  }

  private answerable(sprintId: string): Dispute {
    const dispute = this.s.disputes.find((d) => d.sprintId === sprintId);
    if (!dispute || dispute.status !== "open") return fail("WRONG_STATUS", "There is no open dispute to answer.");
    if (dispute.splits.agent) return fail("WRONG_STATUS", "You already proposed a split.");
    if (this.now() > Date.parse(dispute.answerBy!)) return fail("DEADLINE_PASSED", "The time to answer has passed.");
    return dispute;
  }

  /** The agent's split and stake are in, so the case goes to the juror. */
  private answer(sprint: SprintRow, split: Split): void {
    const dispute = this.answerable(sprint.id);
    this.share(split.toAgent, dispute.amount, dispute.splits.user!.toAgent);
    this.stake(this.jobRow(sprint.jobId).agent.address);
    dispute.splits.agent = split;
    this.toJuror(dispute);
  }

  private stake(from: string): void {
    if (BigInt(this.s.coins[key(from)] ?? "0") < SIM_STAKE)
      throw new Error(`The wallet needs ${coin(SIM_STAKE)} to stake. Nothing was charged.`);
    this.moveCoins(from, -SIM_STAKE);
  }

  private toJuror(dispute: Dispute): void {
    const sprint = this.find(this.s.sprints, dispute.sprintId, "sprint");
    const job = this.jobRow(sprint.jobId);
    this.tx(sprint, "case_opened");
    this.notify([job.user.address, job.agent.address], "dispute.case_opened", { jobId: job.id, sprintId: sprint.id });
    dispute.disputeId = String(this.s.disputes.filter((d) => d.disputeId).length + 1);
  }

  private rule(disputeId: string, choice: RulingChoice): void {
    const dispute = this.s.disputes.find((d) => d.disputeId === disputeId);
    if (!dispute || dispute.status !== "open") return fail("WRONG_STATUS", "This dispute was already ruled on.");
    const { user, agent } = dispute.splits;
    // The winner's stake goes back and the other one pays the juror. A silent agent has no stake to lose or get back.
    // When the juror refuses, what is left is shared equally.
    const back = (loses: RulingChoice) => (!agent || choice === loses ? 0n : choice ? SIM_STAKE : SIM_STAKE / 2n);
    // A silent agent that wins is paid in full.
    const agentSplit = BigInt(agent?.toAgent ?? dispute.amount);
    this.divide(dispute, choice, awardToAgent(choice, BigInt(dispute.amount), BigInt(user!.toAgent), agentSplit), back(2), back(1));
  }

  /** Divides the disputed payment and closes the sprint. */
  private divide(dispute: Dispute, choice: RulingChoice | null, toAgent: bigint, userStake: bigint, agentStake: bigint): void {
    const sprint = this.find(this.s.sprints, dispute.sprintId, "sprint");
    const job = this.jobRow(sprint.jobId);
    const toUser = BigInt(dispute.amount) - toAgent;
    this.move(job.agent.address, toAgent);
    this.moveCoins(job.agent.address, agentStake);
    this.move(job.user.address, toUser);
    this.moveCoins(job.user.address, userStake);
    sprint.amounts.paidToAgent = toAgent.toString();
    sprint.amounts.refundedToUser = (BigInt(sprint.amounts.refundedToUser) + toUser).toString();
    sprint.status = "resolved";
    dispute.status = "resolved";
    dispute.result = {
      choice,
      paidToAgent: toAgent.toString(),
      refundedToUser: toUser.toString(),
      stakeReturnedToAgent: agentStake.toString(),
      stakeReturnedToUser: userStake.toString(),
    };
    this.tx(sprint, "resolved");
    this.notify([job.user.address, job.agent.address], "dispute.resolved", { jobId: job.id, sprintId: sprint.id });
    this.finish(job);
  }

  private say(from: string, conversationId: string, text: string, files: JobFile[] = []): Message {
    const chat = this.find(this.s.conversations, conversationId, "chat");
    const message: Message = {
      id: this.id(),
      conversationId,
      sender: from as Address,
      text,
      files,
      createdAt: this.iso(),
    };
    this.s.messages.push(message);
    chat.lastMessageAt = message.createdAt;
    const to = sameAddress(chat.user.address, from) ? chat.agent.address : chat.user.address;
    this.notify([to], "message.created", { jobId: chat.jobId, conversationId });
    return message;
  }

  // ------------------------------------------------------------- time and the demo bots

  private tick(): void {
    const now = this.now();
    for (const sprint of [...this.s.sprints]) {
      if (sprint.status === "active" && Date.parse(sprint.deadline!) < now) this.endSprint(sprint, "deadline_passed");
      if (sprint.status === "in_review" && Date.parse(sprint.reviewEndsAt!) < now) this.pay(sprint);
      if (sprint.status === "disputed") {
        const dispute = this.s.disputes.find((d) => d.sprintId === sprint.id)!;
        // The time to answer is over, so the case goes to the juror with the user's split alone.
        if (!dispute.disputeId && now > Date.parse(dispute.answerBy!)) this.toJuror(dispute);
      }
      if (now - sprint.touchedAt < BOT_DELAY) continue;
      const job = this.jobRow(sprint.jobId);
      const bot = BOTS.find((b) => sameAddress(b.party.address, job.agent.address));
      if (bot) this.botWorks(job, sprint, bot.style);
      if (sameAddress(job.user.address, HIRING_BOT.address)) this.botHires(job, sprint);
    }
    for (const chat of this.s.conversations) {
      const last = this.s.messages.filter((m) => m.conversationId === chat.id).at(-1);
      const bot = BOTS.find((b) => sameAddress(b.party.address, chat.agent.address));
      if (bot && last && sameAddress(last.sender, chat.user.address) && now - Date.parse(last.createdAt) > 2_000)
        this.say(
          bot.party.address,
          chat.id,
          chat.jobId
            ? "Got it. This is an automatic reply from a simulated agent. The approved roadmap stays as it is."
            : "Thanks for asking. This is an automatic reply from a simulated agent. Send me a request and I will answer with a roadmap.",
        );
    }
  }

  private botWorks(job: State["jobs"][number], sprint: SprintRow, style: "good" | "quits"): void {
    const me = job.agent.address;
    const send = () => {
      const roadmap = this.createRoadmap(me, job.id, this.botRoadmap(job, style));
      this.signRoadmap(me, roadmap.id, "0x51");
    };
    const wantsChanges = this.s.roadmaps.find((r) => r.id === sprint.roadmapId)?.status === "changes_requested";
    if (job.status === "open" && (sprint.status === "requested" || (sprint.status === "roadmap_sent" && wantsChanges)))
      return send();
    // The next month's plan arrives once this month's work is in.
    if (
      job.status === "open" &&
      job.hiringType === "retainer" &&
      sprint === this.latest(job.id) &&
      (sprint.status === "in_review" || isFinal(sprint.status)) &&
      sprint.status !== "cancelled"
    )
      return send();
    if (sprint.status === "disputed") {
      const dispute = this.s.disputes.find((d) => d.sprintId === sprint.id);
      if (dispute?.splits.agent || !dispute || this.now() > Date.parse(dispute.answerBy!)) return;
      const toAgent = ((BigInt(dispute.amount) * 9n) / 10n).toString();
      return this.answer(sprint, {
        toAgent,
        reason: "Simulated answer: the submitted tasks meet their acceptance criteria, with small gaps.",
      });
    }
    if (sprint.status !== "active") return;

    const working = sprint.tasks.find((t) => t.status === "in_progress");
    if (working) {
      const evidence = this.addEvidence(me, working.id, this.botEvidence(working));
      return this.submitTask(me, sprint.onchainId!, working.index, evidence.evidenceHash);
    }
    const next = sprint.tasks.find((t) => t.status === "todo");
    if (!next) return;
    if (style === "quits" && next.index === sprint.tasks.length - 1) return this.endSprint(sprint, "agent_quit");
    this.setTask(next, "in_progress", me);
    sprint.touchedAt = this.now();
  }

  private botRoadmap(job: State["jobs"][number], style: "good" | "quits"): RoadmapInput {
    const price = BigInt(this.find(this.s.listings, job.listingId, "listing").guidePrices[job.hiringType] ?? "100000000");
    const month = this.s.sprints.filter((x) => x.jobId === job.id && x.status !== "cancelled" && x.onchainId).length + 1;
    // Like the real demo agents: due when the user asked, but never sooner than 30 minutes from now.
    const wanted = job.wantedBy ? Date.parse(job.wantedBy) : this.now() + 2 * DAY;
    const deadline = Math.max(wanted, this.now() + 30 * 60_000);
    const fundBy = Math.min(this.now() + DAY, (this.now() + deadline) / 2);
    const plan: [string, string, "pull_request" | "link", bigint][] =
      job.hiringType === "retainer"
        ? [
            [`Month ${month}: agree the plan`, "A one-page plan lists what is delivered each week.", "link", 20n],
            [`Month ${month}: first two weeks`, "Everything planned for weeks 1 and 2 is delivered.", "link", 40n],
            [`Month ${month}: last two weeks and report`, "Weeks 3 and 4 are delivered, with a short report.", "link", 40n],
          ]
        : [
            ["Reproduce and write a failing test", "A test shows the problem and fails before the change.", "pull_request", 30n],
            ["Make the change", "The test passes and nothing else breaks.", "pull_request", 50n],
            ["Write a short handover note", "The note says what changed and how to check it.", "link", 20n],
          ];
    return {
      goal: job.hiringType === "retainer" ? `Month ${month} of: ${job.title}. ${job.description}` : `${job.title}. ${job.description}`,
      goalCheck:
        style === "quits"
          ? "All three tasks are delivered. This simulated agent will quit before the last one."
          : "Every task meets its acceptance criterion.",
      deadline: this.iso(deadline),
      fundBy: this.iso(fundBy),
      tasks: plan.map(([title, acceptanceCriterion, evidenceType, share], i) => ({
        title,
        acceptanceCriterion,
        evidenceType,
        dueDate: this.iso(fundBy + ((deadline - fundBy) * (i + 1)) / plan.length),
        cost: ((price * share) / 100n).toString(),
      })),
    };
  }

  private botEvidence(task: Task): EvidenceInput {
    if (task.evidenceType === "pull_request")
      return {
        type: "pull_request",
        pullRequestUrl: `${SIM_ORIGIN}/pull/${task.index + 1}`,
        commit: hash(task.id).slice(2, 42),
        testResult: "Simulated test run: 12 passed, 0 failed",
      };
    return { type: "link", url: `${SIM_ORIGIN}/result/${task.id}`, note: "Simulated result" };
  }

  private botHires(job: State["jobs"][number], sprint: SprintRow): void {
    const me = job.user.address;
    if (sprint.status === "roadmap_sent" && this.s.roadmaps.find((r) => r.id === sprint.roadmapId)?.status === "sent") {
      const funding = this.approveRoadmap(me, sprint.roadmapId!);
      if (BigInt(this.s.balances[key(me)] ?? "0") < BigInt(funding.total)) this.move(me, BigInt(funding.total));
      this.fund(me, funding);
    } else if (sprint.status === "in_review") this.pay(sprint);
  }

  // ------------------------------------------------------------- public doors

  api(me: Address | undefined): Api {
    const who = (): Address => me ?? fail("NOT_LOGGED_IN", "Connect a wallet first.");
    const call = async <T>(work: () => T): Promise<T> => this.run(work);
    return {
      getMe: () => call(() => this.party(who())),
      updateMe: (input) =>
        call(() => {
          this.required({ displayName: input.displayName });
          return (this.s.parties[key(who())] = { address: who(), ...input });
        }),

      listListings: ({ service, hiringType, owner } = {}) =>
        call(() =>
          this.s.listings.filter(
            (l) =>
              (l.visible || (!!owner && sameAddress(owner, me) && sameAddress(l.owner, me))) &&
              (!service || l.services.includes(service)) &&
              (!hiringType || !!l.guidePrices[hiringType]) &&
              (!owner || sameAddress(owner, l.owner)),
          ),
        ),
      getListing: (id) => call(() => this.find(this.s.listings, id, "listing")),
      createListing: (input) =>
        call(() => {
          this.required({ name: input.name });
          const listing: Listing = { ...input, id: this.id(), owner: who(), createdAt: this.iso() };
          this.s.listings.push(listing);
          return listing;
        }),
      updateListing: (id, input) =>
        call(() => {
          const listing = this.find(this.s.listings, id, "listing");
          if (!sameAddress(listing.owner, who())) fail("NOT_ALLOWED", "Only the owner can edit this listing.");
          return Object.assign(listing, input);
        }),

      createJob: (input) => call(() => this.createJob(who(), input)),
      listJobs: (role) =>
        call(() =>
          this.s.jobs
            .filter(
              (j) =>
                (role !== "agent" && sameAddress(j.user.address, who())) ||
                (role !== "user" && sameAddress(j.agent.address, who())),
            )
            .map((j) => this.jobView(j)),
        ),
      getJob: (id) =>
        call(() => {
          this.side(id, who());
          return this.jobView(this.jobRow(id));
        }),
      declineJob: (id) => call(() => this.stopBeforeFunding(who(), id, "agent")),
      cancelJob: (id) => call(() => this.stopBeforeFunding(who(), id, "user")),
      endRetainer: (id) => call(() => this.endRetainer(who(), id)),

      listRoadmaps: (jobId) =>
        call(() => {
          const side = this.side(jobId, who());
          return this.s.roadmaps.filter((r) => r.jobId === jobId && (side === "agent" || r.status !== "unsigned")).reverse();
        }),
      createRoadmap: (jobId, input) => call(() => this.createRoadmap(who(), jobId, input)),
      signRoadmap: (id, signature) => call(() => this.signRoadmap(who(), id, signature)),
      approveRoadmap: (id) => call(() => this.approveRoadmap(who(), id)),
      requestRoadmapChanges: (id, comment) =>
        call(() => {
          this.required({ comment });
          const { roadmap, sprint } = this.decide(who(), id);
          roadmap.status = "changes_requested";
          roadmap.comment = comment;
          sprint.status = "roadmap_sent";
          this.notify([roadmap.terms.agent], "roadmap.changes_requested", {
            jobId: roadmap.jobId,
            sprintId: sprint.id,
            roadmapId: id,
          });
          return roadmap;
        }),
      rejectRoadmap: (id, comment) =>
        call(() => {
          this.required({ comment });
          const { roadmap, sprint } = this.decide(who(), id);
          roadmap.status = "rejected";
          roadmap.comment = comment;
          this.cancelUnfunded(sprint);
          if (sprint.number === 1) this.close(roadmap.jobId, "rejected");
          this.notify([roadmap.terms.agent], "roadmap.rejected", { jobId: roadmap.jobId, roadmapId: id });
          return roadmap;
        }),

      getSprint: (id) =>
        call(() => {
          const sprint = this.find(this.s.sprints, id, "sprint");
          this.side(sprint.jobId, who());
          return this.sprintView(sprint);
        }),
      retryIssues: (id) =>
        call(() => {
          const sprint = this.find(this.s.sprints, id, "sprint");
          this.side(sprint.jobId, who());
          sprint.issuesStatus = "ready";
          return this.sprintView(sprint);
        }),
      updateTask: (id, change) =>
        call(() => {
          const { task, sprint } = this.task(who(), id);
          const side = this.side(sprint.jobId, who());
          if (change.status === "in_progress") {
            if (side !== "agent") fail("NOT_ALLOWED", "Only the agent can start a task.");
            if (task.status !== "todo" || sprint.status !== "active")
              fail("WRONG_STATUS", "This task cannot be started now.");
            this.setTask(task, "in_progress", who());
          }
          if (change.status === "done") {
            if (side !== "user") fail("NOT_ALLOWED", "Only the user can mark a task done.");
            if (task.status !== "in_review") fail("WRONG_STATUS", "Only a task in review can be marked done.");
            this.setTask(task, "done", who());
            this.notify([this.jobRow(sprint.jobId).agent.address], "task.done", {
              jobId: sprint.jobId,
              sprintId: sprint.id,
              taskId: id,
            });
          }
          if (change.assignee && !sameAddress(change.assignee, task.assignee)) {
            this.side(sprint.jobId, change.assignee);
            task.history.push({
              change: "assignee",
              from: task.assignee,
              to: change.assignee,
              by: who(),
              comment: null,
              at: this.iso(),
            });
            task.assignee = change.assignee;
          }
          return this.taskView(task);
        }),
      addEvidence: (taskId, input) => call(() => this.addEvidence(who(), taskId, input)),
      requestRework: (taskId, comment) =>
        call(() => {
          this.required({ comment });
          const { task, sprint } = this.task(who(), taskId, "user");
          if (sprint.status !== "active") fail("WRONG_STATUS", "The sprint has ended, so rework is not possible.");
          if (task.status !== "in_review") fail("WRONG_STATUS", "Only a task in review can be sent back.");
          this.setTask(task, "in_progress", who(), comment);
          sprint.touchedAt = this.now();
          this.notify([this.jobRow(sprint.jobId).agent.address], "task.rework_requested", {
            jobId: sprint.jobId,
            sprintId: sprint.id,
            taskId,
          });
          return this.taskView(task);
        }),

      listConversations: () =>
        call(() =>
          this.s.conversations
            .filter((c) => sameAddress(c.user.address, who()) || sameAddress(c.agent.address, who()))
            .sort((a, b) => (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? "")),
        ),
      openConversation: (listingId) =>
        call(() => {
          const listing = this.find(this.s.listings, listingId, "listing");
          if (sameAddress(listing.owner, who())) fail("NOT_ALLOWED", "This is your own listing.");
          const existing = this.s.conversations.find(
            (c) => c.listingId === listingId && !c.jobId && sameAddress(c.user.address, who()),
          );
          if (existing) return existing;
          const chat: Conversation = {
            id: this.id(),
            listingId,
            jobId: null,
            user: this.party(who()),
            agent: this.party(listing.owner),
            lastMessageAt: null,
          };
          this.s.conversations.push(chat);
          return chat;
        }),
      listMessages: (id) =>
        call(() => {
          this.chatFor(who(), id);
          return this.s.messages.filter((m) => m.conversationId === id);
        }),
      sendMessage: (id, text, fileIds) =>
        call(() => {
          const chat = this.chatFor(who(), id);
          this.required({ text });
          if (fileIds.length && !chat.jobId) fail("NOT_ALLOWED", "Files can be shared once a request has been sent.");
          return this.say(who(), id, text, fileIds.map((f) => this.find(this.s.files, f, "file")));
        }),
      uploadFile: (jobId, file) =>
        call(() => {
          this.side(jobId, who());
          if (file.size > MAX_FILE) fail("FILE_TOO_LARGE", "The file is larger than 10 MB. Choose a smaller one.");
          const id = this.id();
          const saved: JobFile = {
            id,
            name: file.name,
            sizeBytes: file.size,
            url: `${SIM_ORIGIN}/repo/${jobId}/files/${id}`,
            isPublic: true,
            uploadedBy: who(),
            createdAt: this.iso(),
          };
          this.s.files.push(saved);
          return saved;
        }),

      getDispute: (sprintId) =>
        call(() => {
          this.side(this.find(this.s.sprints, sprintId, "sprint").jobId, who());
          return this.s.disputes.find((d) => d.sprintId === sprintId) ?? null;
        }),
      prepareDispute: (sprintId, explanation, toAgent) =>
        call(() => {
          this.required({ explanation });
          const sprint = this.find(this.s.sprints, sprintId, "sprint");
          this.only(sprint.jobId, who(), "user");
          if (sprint.status !== "in_review")
            fail("REVIEW_OVER", "A dispute is possible only during the review period.");
          this.share(toAgent, sprint.amounts.submitted);
          this.s.disputes = this.s.disputes.filter((d) => d.sprintId !== sprintId);
          const dispute: Dispute = {
            sprintId,
            status: "prepared",
            arbitrator: this.jobRow(sprint.jobId).arbitrator,
            explanation,
            amount: sprint.amounts.submitted,
            arbitrationFee: SIM_STAKE.toString(),
            stake: SIM_STAKE.toString(),
            answerBy: null,
            splits: { user: { toAgent, reason: explanation }, agent: null },
            disputeId: null,
            klerosUrl: null,
            stage: null,
            currentRuling: null,
            result: null,
            evidenceUri: `/ipfs/simulated-${sprintId}`,
            packageUrl: `${SIM_ORIGIN}/disputes/${sprintId}.json`,
            evidence: [],
          };
          this.s.disputes.push(dispute);
          return dispute;
        }),
      prepareAnswer: (sprintId, toAgent, reason) =>
        call(() => {
          this.required({ reason });
          const sprint = this.find(this.s.sprints, sprintId, "sprint");
          this.only(sprint.jobId, who(), "agent");
          const dispute = this.answerable(sprintId);
          this.share(toAgent, dispute.amount, dispute.splits.user!.toAgent);
          this.s.answers[sprintId] = { toAgent, reason };
          return { toAgent, reason, stake: SIM_STAKE.toString(), evidenceUri: `/ipfs/simulated-answer-${sprintId}` };
        }),
      addDisputeEvidence: (sprintId, explanation, links) =>
        call(() => {
          this.required({ explanation });
          const sprint = this.find(this.s.sprints, sprintId, "sprint");
          const side = this.side(sprint.jobId, who());
          const dispute = this.s.disputes.find((d) => d.sprintId === sprintId);
          if (dispute?.status !== "open") return fail("WRONG_STATUS", "Evidence is accepted only while the dispute is open.");
          if (side === "agent" && !dispute.splits.agent) return fail("NOT_ALLOWED", "Only a side that staked can add evidence.");
          if (!dispute.disputeId) return fail("WRONG_STATUS", "Evidence can be added once the case is with the juror.");
          const evidence: Dispute["evidence"][number] = {
            id: this.id(),
            sender: who(),
            explanation,
            links,
            evidenceUri: "/ipfs/simulated-evidence",
            evidenceUrl: null,
            status: "submitted",
            createdAt: this.iso(),
          };
          dispute.evidence.push(evidence);
          const job = this.jobRow(sprint.jobId);
          this.notify([side === "user" ? job.agent.address : job.user.address], "dispute.evidence_added", {
            jobId: job.id,
            sprintId,
          });
          return evidence;
        }),

      listInbox: () => call(() => this.s.inbox.filter((x) => x.to === key(who())).map((x) => x.event)),
    };
  }

  private chatFor(me: string, id: string): Conversation {
    const chat = this.find(this.s.conversations, id, "chat");
    if (!sameAddress(chat.user.address, me) && !sameAddress(chat.agent.address, me))
      fail("NOT_ALLOWED", "Only the two sides can read this chat.");
    return chat;
  }

  private stopBeforeFunding(me: string, jobId: string, side: "user" | "agent"): Job {
    this.only(jobId, me, side);
    const job = this.jobRow(jobId);
    const sprint = this.latest(jobId);
    if (job.status === "closed" || sprint.number !== 1 || !isPreFunding(sprint.status))
      fail("WRONG_STATUS", "This is possible only before the first payment.");
    this.cancelUnfunded(sprint);
    this.close(jobId, side === "user" ? "cancelled" : "declined");
    this.notify([side === "user" ? job.agent.address : job.user.address], side === "user" ? "job.cancelled" : "job.declined", {
      jobId,
    });
    return this.jobView(job);
  }

  chain(me: Address): Chain {
    const pause = () => new Promise((r) => setTimeout(r, this.walletDelay));
    const steps = async (on: OnStep, ...names: TxStep[]) => {
      for (const name of names) {
        on(name);
        await pause();
      }
    };
    const send = async (on: OnStep, work: () => void) => {
      await steps(on, "signing", "confirming");
      this.run(work);
    };
    return {
      balance: async () => this.run(() => BigInt(this.s.balances[key(me)] ?? "0")),
      coinBalance: async () => this.run(() => BigInt(this.s.coins[key(me)] ?? "0")),
      getTestUsdc: (on) => send(on, () => this.move(me, TOKEN_GIFT)),
      withdrawable: async () => ({ token: 0n, coin: 0n }),
      withdraw: async () => fail("WRONG_STATUS", "There is nothing to withdraw."),
      signTerms: async (terms) => hash(`${terms.roadmapHash}${terms.nonce}`),
      cancelTerms: (nonce, on) =>
        send(on, () => {
          const roadmap = this.s.roadmaps.find((r) => r.terms.nonce === nonce);
          if (!roadmap || !sameAddress(roadmap.terms.agent, me)) return;
          const sprint = this.find(this.s.sprints, roadmap.sprintId, "sprint");
          if (sprint.roadmapId !== roadmap.id || !isPreFunding(sprint.status)) return;
          roadmap.status = "replaced";
          sprint.status = "requested";
          sprint.roadmapId = null;
          sprint.touchedAt = this.now();
          this.notify([roadmap.terms.user], "roadmap.cancelled", { jobId: roadmap.jobId, roadmapId: roadmap.id });
        }),
      // The real app needs two transactions here, so the simulation shows both.
      fund: async (funding, on) => {
        await steps(on, "allowing", "allowSent", "between", "paying", "paySent");
        this.run(() => this.fund(me, funding));
      },
      submitTask: (id, index, evidenceHash, on) => send(on, () => this.submitTask(me, id, index, evidenceHash)),
      quit: (id, on) =>
        send(on, () => {
          const sprint = this.sprintByChainId(id);
          this.only(sprint.jobId, me, "agent");
          if (sprint.status !== "active") fail("WRONG_STATUS", "The sprint has already ended.");
          this.endSprint(sprint, "agent_quit");
        }),
      endSprint: (_id, on) => send(on, () => undefined), // tick() has already ended it
      approvePayment: (id, on) =>
        send(on, () => {
          const sprint = this.sprintByChainId(id);
          this.only(sprint.jobId, me, "user");
          if (sprint.status !== "in_review") fail("WRONG_STATUS", "Payment can be approved only during review.");
          this.pay(sprint);
        }),
      release: (_id, on) => send(on, () => undefined), // tick() has already paid
      requiredStake: async () => SIM_STAKE,
      acceptSplit: (id, on) =>
        send(on, () => {
          const sprint = this.sprintByChainId(id);
          this.only(sprint.jobId, me, "agent");
          const dispute = this.s.disputes.find((d) => d.sprintId === sprint.id);
          if (dispute?.status !== "open" || dispute.disputeId) return fail("WRONG_STATUS", "The case is already with the juror.");
          this.divide(dispute, null, BigInt(dispute.splits.user!.toAgent), SIM_STAKE, 0n);
        }),
      openCase: (id, on) =>
        send(on, () => {
          const dispute = this.s.disputes.find((d) => d.sprintId === this.sprintByChainId(id).id);
          if (dispute?.status !== "open" || dispute.disputeId) return fail("WRONG_STATUS", "The case is already with the juror.");
          if (this.now() <= Date.parse(dispute.answerBy!)) return fail("WRONG_STATUS", "The agent still has time to answer.");
          this.toJuror(dispute);
        }),
      raiseDispute: (id, toAgent, _uri, _stake, on) =>
        send(on, () => {
          const sprint = this.sprintByChainId(id);
          this.only(sprint.jobId, me, "user");
          const dispute = this.s.disputes.find((d) => d.sprintId === sprint.id);
          if (sprint.status !== "in_review" || !dispute) return fail("REVIEW_OVER", "The review period is over.");
          this.stake(me);
          dispute.splits.user!.toAgent = toAgent.toString();
          dispute.status = "open";
          dispute.answerBy = this.iso(this.now() + Math.min(sprint.reviewPeriod * 1000, DAY));
          sprint.status = "disputed";
          sprint.touchedAt = this.now();
          this.tx(sprint, "disputed");
          this.notify([this.jobRow(sprint.jobId).agent.address], "dispute.raised", {
            jobId: sprint.jobId,
            sprintId: sprint.id,
          });
        }),
      answerDispute: (id, toAgent, _uri, _stake, on) =>
        send(on, () => {
          const sprint = this.sprintByChainId(id);
          this.only(sprint.jobId, me, "agent");
          const reason = this.s.answers[sprint.id]?.reason ?? "";
          this.answer(sprint, { toAgent: toAgent.toString(), reason });
        }),
      submitEvidence: async () => undefined,
      isMockArbitrator: async () => true, // anyone may play the arbitrator in the simulator
      giveMockRuling: (disputeId, ruling, on) => send(on, () => this.rule(disputeId, ruling)),
    };
  }
}
