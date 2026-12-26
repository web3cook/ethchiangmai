import { afterEach, describe, expect, it, vi } from "vitest";

const FORK = "1000100";
const NODE = "http://localhost:8545";

async function load(env: Record<string, string>) {
  vi.resetModules();
  for (const key of ["DATA_MODE", "CHAIN_ID", "RPC_URL"]) vi.stubEnv(`NEXT_PUBLIC_${key}`, env[key] ?? "");
  return import("@/lib/network");
}
afterEach(() => vi.unstubAllEnvs());

describe("arbitrator the hire form starts on", () => {
  it.each([
    ["Gnosis", { DATA_MODE: "live", CHAIN_ID: "100" }, "kleros"],
    ["the local copy", { DATA_MODE: "live", CHAIN_ID: FORK, RPC_URL: NODE }, "mock"],
    ["the simulation", { DATA_MODE: "simulated" }, "mock"],
  ])("on %s", async (_name, env, expected) => {
    expect((await load(env)).DEFAULT_ARBITRATOR).toBe(expected);
  });
});

describe("network setting", () => {
  it.each(["", "100"])("uses Gnosis and warns about real money for %j", async (CHAIN_ID) => {
    const n = await load({ DATA_MODE: "live", CHAIN_ID });
    expect([n.NETWORK.id, n.NETWORK_NAME, n.LOCAL_COPY]).toEqual([100, "Gnosis", false]);
    expect(n.REAL_MONEY).toMatch(/real money/);
    expect(n.MONEY_NOTE).toMatch(/real money/);
    expect(n.topUp()).not.toMatch(/docker/);
  });
  it("uses only the given node for the local copy, and never speaks of real money", async () => {
    const n = await load({ DATA_MODE: "live", CHAIN_ID: FORK, RPC_URL: NODE });
    expect(n.NETWORK).toMatchObject({ id: 1_000_100, name: "Gnosis fork (local test copy)", testnet: true });
    expect(n.NETWORK.nativeCurrency).toMatchObject({ name: "xDAI", decimals: 18 });
    expect(n.NETWORK.blockExplorers).toBeUndefined();
    expect(n.NETWORK.rpcUrls).toEqual({ default: { http: [NODE] } });
    expect(n.LOCAL_COPY).toBe(true);
    expect(n.topUp("0xabc")).toContain("docker compose exec gnosis-fork fork fund 0xabc");
    for (const text of [n.REAL_MONEY, n.MONEY_NOTE]) {
      expect(text).toMatch(/local copy of Gnosis.*no value/);
      expect(text).not.toMatch(/real money/);
    }
  });
  it("refuses the local copy without its node's address", async () => {
    await expect(load({ DATA_MODE: "live", CHAIN_ID: FORK })).rejects.toThrow(/NEXT_PUBLIC_RPC_URL is missing/);
  });
  it.each(["1", "10200", "abc", "0x64"])("refuses %j", async (CHAIN_ID) => {
    await expect(load({ DATA_MODE: "live", CHAIN_ID, RPC_URL: NODE })).rejects.toThrow(/NEXT_PUBLIC_CHAIN_ID/);
  });
});
