import type { Address, Funding, Hex, HiringType, RoadmapInput } from "@/lib/api/types";
import type { Chain } from "@/lib/chain/chain";
import { Simulator } from "@/lib/sim/engine";
import { DEMO_USER, DEMO_WORKER } from "@/lib/sim/seed";

export const U = DEMO_USER.address as Address;
export const W = DEMO_WORKER.address as Address;
const DAY = 86_400_000;
export const usd = (n: number) => String(BigInt(n) * 10n ** 18n);
const on = () => undefined;

/** Two wallets, a clock that can be moved, and helpers that act like the screens do. */
export function world() {
  let time = Date.parse("2026-12-27T00:00:00Z");
  let saved: string | null = null;
  const sim = new Simulator({ read: () => saved, write: (v) => (saved = v) }, () => time, 0);
  const user = sim.api(U);
  const agent = sim.api(W);
  const userChain: Chain = sim.chain(U);
  const agentChain: Chain = sim.chain(W);

  const plan = (...costs: number[]): RoadmapInput => ({
    goal: "Icons",
    goalCheck: "All icons delivered",
    deadline: new Date(time + 2 * DAY).toISOString(),
    fundBy: new Date(time + DAY).toISOString(),
    tasks: costs.map((c, i) => ({
      title: `Task ${i + 1}`,
      acceptanceCriterion: "It is there",
      evidenceType: "link",
      dueDate: new Date(time + DAY).toISOString(),
      cost: usd(c),
    })),
  });

  return {
    sim,
    user,
    agent,
    userChain,
    agentChain,
    plan,
    on,
    now: () => time,
    forward: (ms: number) => (time += ms),
    async request(hiringType: HiringType = "one_time") {
      const [listing] = await user.listListings({ owner: W });
      return user.createJob({
        listingId: listing.id,
        hiringType,
        title: "Icons",
        description: "Some icons",
        ...(hiringType === "one_time" && { wantedBy: new Date(time + DAY).toISOString() }),
        demo: { reviewPeriodSeconds: 120, arbitrator: "mock" },
      });
    },
    async offer(jobId: string, ...costs: number[]) {
      const roadmap = await agent.createRoadmap(jobId, plan(...costs));
      return agent.signRoadmap(roadmap.id, await agentChain.signTerms(roadmap.terms));
    },
    async fund(roadmapId: string): Promise<Funding> {
      const funding = await user.approveRoadmap(roadmapId);
      await userChain.fund(funding, on);
      return funding;
    },
    async submit(sprintId: string, index: number) {
      const sprint = await agent.getSprint(sprintId);
      const evidence = await agent.addEvidence(sprint.tasks[index].id, { type: "link", url: "https://example.com" });
      await agentChain.submitTask(sprint.onchainId!, index, evidence.evidenceHash as Hex, on);
    },
  };
}
