import { describe, expect, it } from "vitest";
import { paidAutomatically } from "@/lib/rules";
import { usd, world } from "./helpers";

describe("one-time job", () => {
  it("runs from request to payment, and every unit is accounted for", async () => {
    const w = world();
    const before = [await w.userChain.balance(), await w.agentChain.balance()];
    const job = await w.request();
    expect(job.sprints[0].status).toBe("requested");
    const roadmap = await w.offer(job.id, 90, 60);
    const funding = await w.fund(roadmap.id);
    expect(funding.platformFee).toBe(usd(1));
    const id = job.sprints[0].id;
    await w.submit(id, 0);
    expect((await w.user.getSprint(id)).status).toBe("active");
    await w.submit(id, 1);
    const review = await w.user.getSprint(id);
    expect(review.status).toBe("in_review");
    expect(await w.agentChain.balance()).toBe(before[1]);
    await w.userChain.approvePayment(review.onchainId!, w.on);
    expect((await w.user.getSprint(id)).status).toBe("paid");
    expect((await w.user.getJob(job.id)).closedReason).toBe("completed");
    expect(await w.agentChain.balance()).toBe(before[1] + BigInt(usd(150)));
    expect(await w.userChain.balance()).toBe(before[0] - BigInt(usd(151)));
  });

  it("pays by itself when the review period ends, and never before the deadline", async () => {
    const w = world();
    const job = await w.request();
    const roadmap = await w.offer(job.id, 40);
    await w.fund(roadmap.id);
    await w.submit(job.sprints[0].id, 0);
    w.forward(121_000);
    const early = await w.user.getSprint(job.sprints[0].id);
    expect(early).toMatchObject({ status: "in_review", reviewEndsAt: roadmap.deadline });
    w.forward(Date.parse(roadmap.deadline) - w.now() + 1_000);
    const paid = await w.user.getSprint(job.sprints[0].id);
    expect(paid.status).toBe("paid");
    expect(paidAutomatically(paid)).toBe(true);
  });

  it("gives the full review period when the work ends close to the deadline", async () => {
    const w = world();
    const job = await w.request();
    const roadmap = await w.offer(job.id, 40);
    await w.fund(roadmap.id);
    w.forward(Date.parse(roadmap.deadline) - w.now() - 60_000);
    const from = w.now();
    await w.submit(job.sprints[0].id, 0);
    expect(Date.parse((await w.user.getSprint(job.sprints[0].id)).reviewEndsAt!)).toBeGreaterThanOrEqual(from + 120_000);
  });

  it("refunds unsubmitted tasks at the deadline and counts the review from the deadline", async () => {
    const w = world();
    const job = await w.request();
    const roadmap = await w.offer(job.id, 80, 20);
    await w.fund(roadmap.id);
    await w.submit(job.sprints[0].id, 0);
    w.forward(Date.parse(roadmap.deadline) - w.now() + 30_000);
    const s = await w.user.getSprint(job.sprints[0].id);
    expect(s).toMatchObject({ status: "in_review", endedReason: "deadline_passed" });
    expect(s.amounts.refundedToUser).toBe(usd(20));
    expect(Date.parse(s.reviewEndsAt!)).toBe(Date.parse(roadmap.deadline) + 120_000);
  });

  it("refunds everything when nothing was submitted", async () => {
    const w = world();
    const job = await w.request();
    await w.fund((await w.offer(job.id, 50)).id);
    const s = await w.user.getSprint(job.sprints[0].id);
    await w.agentChain.quit(s.onchainId!, w.on);
    expect(await w.user.getSprint(s.id)).toMatchObject({ status: "refunded", amounts: { refundedToUser: usd(50) } });
  });

  /** 80 submitted and 20 refunded, with the user proposing 30 for the agent. */
  async function disputed(w: ReturnType<typeof world>) {
    const job = await w.request();
    await w.fund((await w.offer(job.id, 80, 20)).id);
    const id = job.sprints[0].id;
    await w.submit(id, 0);
    const chainId = (await w.user.getSprint(id)).onchainId!;
    await w.agentChain.quit(chainId, w.on);
    const d = await w.user.prepareDispute(id, "The icons are the wrong size", usd(30));
    const stake = await w.userChain.requiredStake(chainId);
    await w.userChain.raiseDispute(chainId, BigInt(d.splits.user!.toAgent), d.evidenceUri, stake, w.on);
    const answer = async (toAgent: number) => {
      await w.agent.prepareAnswer(id, usd(toAgent), "The sizes match the request");
      await w.agentChain.answerDispute(chainId, BigInt(usd(toAgent)), d.evidenceUri, stake, w.on);
      return (await w.user.getDispute(id))!.disputeId!;
    };
    return { id, chainId, stake, answer };
  }

  it.each([
    [1, 30, 70],
    [2, 70, 30],
    [0, 40, 60],
  ] as const)("ruling %i pays the agent %i and the user %i in all", async (choice, agent, user) => {
    const w = world();
    const start = [await w.userChain.balance(), await w.agentChain.balance()];
    const coins = [await w.userChain.coinBalance(), await w.agentChain.coinBalance()];
    const { id, stake, answer } = await disputed(w);
    const disputeId = await answer(70);
    await w.userChain.giveMockRuling(disputeId, choice, w.on);
    expect((await w.user.getSprint(id)).amounts).toMatchObject({ paidToAgent: usd(agent), refundedToUser: usd(user) });
    expect((await w.agent.getDispute(id))!.result).toMatchObject({ choice });
    // Exactly one stake pays the juror: the loser's, or half of each when the juror refuses.
    const lost = { 0: [stake / 2n, stake / 2n], 1: [0n, stake], 2: [stake, 0n] }[choice];
    expect(await w.agentChain.balance()).toBe(start[1] + BigInt(usd(agent)));
    expect(await w.userChain.balance()).toBe(start[0] - BigInt(usd(agent)));
    expect(await w.agentChain.coinBalance()).toBe(coins[1] - lost[1]);
    expect(await w.userChain.coinBalance()).toBe(coins[0] - lost[0]);
    await expect(w.userChain.giveMockRuling(disputeId, 2, w.on)).rejects.toThrow(/already/);
  });

  it("lets the agent accept the user's split without a juror", async () => {
    const w = world();
    const start = [await w.userChain.balance(), await w.agentChain.balance()];
    const { id, chainId, stake } = await disputed(w);
    await expect(w.userChain.acceptSplit(chainId, w.on)).rejects.toThrow(/agent/);
    await w.agentChain.acceptSplit(chainId, w.on);
    expect(await w.user.getDispute(id)).toMatchObject({ status: "resolved", disputeId: null, result: { choice: null, paidToAgent: usd(30), stakeReturnedToUser: String(stake) } });
    expect(await w.userChain.balance()).toBe(start[0] - BigInt(usd(30)));
    expect(await w.agentChain.balance()).toBe(start[1] + BigInt(usd(30)));
  });

  it("takes evidence only from a side that staked, once the case is open", async () => {
    const w = world();
    const { id } = await disputed(w);
    await expect(w.user.addDisputeEvidence(id, "x", [])).rejects.toThrow(/with the juror/);
    w.forward(121_000);
    await w.user.addDisputeEvidence(id, "x", []);
    await expect(w.agent.addDisputeEvidence(id, "x", [])).rejects.toThrow(/staked/);
  });

  it("accepts one answer from the agent, in time and with a valid split", async () => {
    const w = world();
    const { id, chainId, stake, answer } = await disputed(w);
    expect((await w.agent.getDispute(id))!.disputeId).toBeNull();
    await expect(w.agent.prepareAnswer(id, usd(81), "x")).rejects.toThrow(/more than 30/);
    await expect(w.agent.prepareAnswer(id, usd(30), "x")).rejects.toThrow(/more than 30/);
    await expect(w.user.prepareAnswer(id, usd(10), "x")).rejects.toThrow(/agent/);
    await expect(w.userChain.answerDispute(chainId, 1n, "", stake, w.on)).rejects.toThrow(/agent/);
    await answer(70);
    await expect(answer(75)).rejects.toThrow(/already proposed/);

    const late = world();
    const second = await disputed(late);
    late.forward(121_000);
    await expect(second.answer(70)).rejects.toThrow(/time to answer/);
  });

  it.each([
    [1, 30, 70],
    [2, 80, 20],
  ] as const)("a silent agent still gets a ruling: %i pays the agent %i", async (choice, agent, user) => {
    const w = world();
    const start = await w.userChain.balance();
    const coins = await w.userChain.coinBalance();
    const { id, stake } = await disputed(w);
    w.forward(121_000);
    const d = (await w.user.getDispute(id))!;
    expect(d).toMatchObject({ status: "open", splits: { agent: null } });
    await w.userChain.giveMockRuling(d.disputeId!, choice, w.on);
    expect((await w.user.getSprint(id)).amounts).toMatchObject({ paidToAgent: usd(agent), refundedToUser: usd(user) });
    expect(await w.userChain.balance()).toBe(start - BigInt(usd(agent)));
    expect(await w.userChain.coinBalance()).toBe(coins - stake);
  });

  it("a new version clears the old approval, and a cancelled one cannot be paid", async () => {
    const w = world();
    const job = await w.request();
    const first = await w.offer(job.id, 10);
    const oldFunding = await w.user.approveRoadmap(first.id);
    const second = await w.offer(job.id, 12);
    await expect(w.userChain.fund(oldFunding, w.on)).rejects.toThrow(/newer version/);
    await w.agentChain.cancelTerms(second.terms.nonce, w.on);
    await expect(w.user.approveRoadmap(second.id)).rejects.toThrow();
    expect((await w.user.getJob(job.id)).sprints[0].status).toBe("requested");
  });

  it("keeps rework counted as submitted and stops the wrong side from acting", async () => {
    const w = world();
    const job = await w.request();
    await w.fund((await w.offer(job.id, 10, 10)).id);
    const id = job.sprints[0].id;
    await w.submit(id, 0);
    const task = (await w.user.getSprint(id)).tasks[0];
    await expect(w.agent.updateTask(task.id, { status: "done" })).rejects.toThrow(/Only the user/);
    expect(await w.user.requestRework(task.id, "Bigger")).toMatchObject({ status: "in_progress", isSubmitted: true });
    await expect(w.agent.prepareDispute(id, "x", "0")).rejects.toThrow(/Only the user/);
  });
});

describe("monthly subscription", () => {
  it("renews only with a new roadmap and payment, and ending keeps the paid month", async () => {
    const w = world();
    const job = await w.request("retainer");
    const funding = await w.fund((await w.offer(job.id, 200)).id);
    expect(funding.platformFee).toBe("500000");
    const next = await w.offer(job.id, 210);
    let now = await w.user.getJob(job.id);
    expect(now.sprints.map((s) => s.status)).toEqual(["active", "roadmap_sent"]);

    await w.submit(now.sprints[0].id, 0);
    const first = await w.user.getSprint(now.sprints[0].id);
    await w.userChain.approvePayment(first.onchainId!, w.on);
    expect((await w.user.getJob(job.id)).status).toBe("open");

    await w.fund(next.id);
    await w.offer(job.id, 220);
    await w.user.endRetainer(job.id);
    now = await w.user.getJob(job.id);
    expect(now).toMatchObject({ status: "closed", closedReason: "ended_by_user" });
    expect(now.sprints.map((s) => s.status)).toEqual(["paid", "active", "cancelled"]);
    await expect(w.offer(job.id, 1)).rejects.toThrow(/closed/);
    await w.submit(now.sprints[1].id, 0);
    expect((await w.user.getSprint(now.sprints[1].id)).status).toBe("in_review");
  });
});

describe("chat", () => {
  it("reaches the other side, and nobody else", async () => {
    const w = world();
    const job = await w.request();
    await w.user.sendMessage(job.conversationId, "Hello", []);
    expect((await w.agent.listMessages(job.conversationId)).map((m) => m.text)).toEqual(["Hello"]);
    expect((await w.agent.listInbox()).some((e) => e.type === "message.created")).toBe(true);
    await expect(w.sim.api("0x9999999999999999999999999999999999999999").listMessages(job.conversationId)).rejects.toThrow(
      /two sides/,
    );
  });
  it("allows files only once there is a job", async () => {
    const w = world();
    const [listing] = await w.user.listListings({ service: "design" });
    const chat = await w.user.openConversation(listing.id);
    const job = await w.request();
    const file = await w.user.uploadFile(job.id, new File(["x"], "brief.txt"));
    await expect(w.user.sendMessage(chat.id, "See file", [file.id])).rejects.toThrow(/request/);
    expect((await w.user.sendMessage(job.conversationId, "See file", [file.id])).files[0].name).toBe("brief.txt");
  });
});
