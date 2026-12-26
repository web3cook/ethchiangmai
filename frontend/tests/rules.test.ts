import { UserRejectedRequestError } from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import { httpApi } from "@/lib/api/http";
import { explainError } from "@/lib/chain/errors";
import { coin, money, parseMoney, safeUrl } from "@/lib/format";
import { readShare } from "@/components/Split";
import { awardToAgent, fundingProblems, platformFee, roadmapProblems, splitOf } from "@/lib/rules";
import { usd, world } from "./helpers";

const ONE = 10n ** 6n;

describe("money", () => {
  it("follows the agreed fees", () => {
    expect(platformFee("one_time", 100n * ONE)).toBe(0n);
    expect(platformFee("one_time", 100n * ONE + 1n)).toBe(ONE);
    expect(platformFee("retainer", 1n)).toBe(ONE / 2n);
  });
  it("pays exactly the split that was chosen, and half when the juror refuses", () => {
    expect(([1, 2, 0] as const).map((c) => awardToAgent(c, 81n, 30n, 70n))).toEqual([30n, 70n, 40n]);
  });
  it("shows a split without losing a unit, and percentages that add up", () => {
    expect(splitOf("80000001", "26666667")).toEqual({ toAgent: 26666667n, toUser: 53333334n, agentPercent: 33, userPercent: 67 });
    expect(splitOf("0", "0")).toMatchObject({ agentPercent: 0, userPercent: 100 });
  });
  it("accepts only the shares the contract allows", () => {
    expect(["0", "79", "80", "-1", "", "x"].map((t) => readShare(t, "80000000"))).toEqual(["0", "79000000", null, null, null, null]);
    const user = "30000000";
    expect(["30", "31", "80", "81"].map((t) => readShare(t, "80000000", user) !== null)).toEqual([false, true, true, false]);
  });
  it("reads and writes amounts without rounding", () => {
    expect(money("1234500000")).toBe("1,234.50 test USDC");
    expect(money("50000")).toBe("0.05 test USDC");
    expect(coin("750000000000000000")).toBe("0.75 xDAI");
    expect(coin("1234567890000000000", 4)).toBe("1.2345 xDAI");
    expect(parseMoney("25.5")).toBe("25500000");
    for (const bad of ["", "-1", "1e3", "1.1234567", "abc"]) expect(parseMoney(bad)).toBeNull();
  });
  it("opens web links only", () => {
    expect(safeUrl("javascript:alert(1)")).toBeNull();
    expect(safeUrl("https://example.com/a")).toBe("https://example.com/a");
  });
});

describe("before paying", () => {
  it("accepts honest terms and names every tampered field", async () => {
    const w = world();
    const job = await w.request();
    const roadmap = await w.offer(job.id, 70, 60);
    const funding = await w.user.approveRoadmap(roadmap.id);
    const check = (change: (f: typeof funding) => void, expected = {}) => {
      const copy = structuredClone(funding);
      change(copy);
      return fundingProblems(roadmap, copy, job, expected, w.now()).join(" ");
    };
    expect(check(() => undefined)).toBe("");
    expect(check((f) => (f.terms.taskCosts[0] = usd(700)))).toMatch(/task costs/);
    expect(check((f) => (f.total = usd(900)))).toMatch(/add up/);
    expect(check((f) => (f.terms.agent = job.user.address))).toMatch(/wallets/);
    expect(check((f) => (f.terms.roadmapHash = `0x${"0".repeat(64)}`))).toMatch(/fingerprint/);
    expect(check((f) => f.terms.deadline++)).toMatch(/dates/);
    expect(check(() => undefined, { escrow: job.user.address })).toMatch(/escrow address/);
    expect(check(() => undefined, { usdc: job.user.address })).toMatch(/payment token/);
  });
  it("names each missing roadmap field", () => {
    const w = world();
    const input = w.plan(10);
    expect(roadmapProblems(input, w.now())).toEqual([]);
    input.goal = " ";
    input.tasks[0].cost = "0";
    input.tasks[0].acceptanceCriterion = "";
    expect(roadmapProblems(input, w.now())).toEqual([
      "Goal is missing",
      "Task 1: acceptance criterion is missing",
      "Task 1: cost must be above zero",
    ]);
  });
});

describe("errors", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("says when the wallet declined", () => {
    expect(explainError(new UserRejectedRequestError(new Error("no")))).toMatch(/declined/);
  });
  it("passes on the server's plain message and logs out on an old session", async () => {
    vi.stubGlobal("fetch", async () =>
      Response.json({ error: { code: "NOT_LOGGED_IN", message: "Sign in again." } }, { status: 401 }),
    );
    const loggedOut = vi.fn();
    await expect(httpApi("http://x", () => "old", loggedOut).getMe()).rejects.toThrow("Sign in again.");
    expect(loggedOut).toHaveBeenCalledOnce();
  });
  it("reads every page of a list", async () => {
    const pages = [100, 100, 3];
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url);
      const n = pages[asked.length - 1];
      return Response.json({ items: Array(n).fill({}), nextCursor: `c${asked.length}` });
    });
    expect(await httpApi("http://x", () => "t", () => undefined).listInbox()).toHaveLength(203);
    expect(asked[2]).toContain("after=c2");
  });
});
