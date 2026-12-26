import { UserRejectedRequestError, type PublicClient, type WalletClient } from "viem";
import type { Funding } from "@/lib/api/types";
import type { TxStep } from "@/lib/chain/chain";
import { gnosis } from "viem/chains";
import { describe, expect, it, vi } from "vitest";
import { liveChain } from "@/lib/chain/live";
import { U, W } from "./helpers";

function wallet(balance: bigint) {
  const writeContract = vi.fn(async () => "0x1");
  const client = {
    getBalance: async () => balance,
    getBlock: async () => ({ baseFeePerGas: 1_000_000_000n }),
    estimateMaxPriorityFeePerGas: async () => 0n,
    simulateContract: async () => ({ request: {} }),
    waitForTransactionReceipt: async () => ({ status: "success" }),
  } as unknown as PublicClient;
  const signer = { getChainId: async () => gnosis.id, writeContract } as unknown as WalletClient;
  return { writeContract, chain: liveChain(client, async () => signer, U, { chain: gnosis, usdc: W }) };
}

describe("network fee", () => {
  it.each([
    [0n, /has no xDAI for the network fee/],
    [1_000n, /too little xDAI for the network fee/],
  ])("explains a balance of %s before the wallet opens", async (balance, message) => {
    const { chain, writeContract } = wallet(balance);
    await expect(chain.getTestUsdc(() => undefined)).rejects.toThrow(message);
    expect(writeContract).not.toHaveBeenCalled();
  });
  it("goes on when there is enough", async () => {
    const { chain, writeContract } = wallet(10n ** 16n);
    await chain.getTestUsdc(() => undefined);
    expect(writeContract).toHaveBeenCalledOnce();
  });
});

describe("steps shown while waiting", () => {
  const funding = {
    total: "100",
    agentSignature: "0x1",
    terms: { user: U, agent: W, hiringType: 0, arbitrator: 1, deadline: 1, fundBy: 1, reviewPeriod: 1, roadmapHash: "0x1", nonce: "1", taskCosts: ["100"] },
  } as unknown as Funding;

  function setup({ allowed = 0n, declineAt = 0, receipt = async (): Promise<unknown> => ({ status: "success" }) } = {}) {
    let allowance = allowed;
    let sent = 0;
    const steps: TxStep[] = [];
    const writeContract = vi.fn(async () => {
      if (++sent === declineAt) throw new UserRejectedRequestError(new Error("no"));
      allowance = 100n;
      return "0x1";
    });
    const client = {
      getBalance: async () => 10n ** 18n,
      getBlock: async () => ({ baseFeePerGas: 1n }),
      estimateMaxPriorityFeePerGas: async () => 0n,
      readContract: async ({ functionName }: { functionName: string }) => (functionName === "allowance" ? allowance : 1_000n),
      simulateContract: async () => ({ request: {} }),
      waitForTransactionReceipt: receipt,
    } as unknown as PublicClient;
    const signer = { getChainId: async () => gnosis.id, writeContract } as unknown as WalletClient;
    const chain = liveChain(client, async () => signer, U, { chain: gnosis, usdc: W, escrow: W });
    const on = (s: TxStep) => void (steps.at(-1) !== s && steps.push(s));
    return { steps, writeContract, pay: () => chain.fund(funding, on), mint: () => chain.getTestUsdc(on) };
  }

  it("covers both payment transactions and the wait between them", async () => {
    const t = setup();
    await t.pay();
    expect(t.steps).toEqual(["preparing", "allowing", "allowSent", "between", "paying", "paySent"]);
    expect(t.writeContract).toHaveBeenCalledTimes(2);
  });
  it("does not speak of two steps when the payment is already allowed", async () => {
    const t = setup({ allowed: 100n });
    await t.pay();
    expect(t.steps).toEqual(["preparing", "signing", "confirming"]);
  });
  it("says that nothing was charged when only the second step is declined", async () => {
    const t = setup({ declineAt: 2 });
    await expect(t.pay()).rejects.toThrow(/declined to pay. Nothing was charged/);
  });
  it.each([
    ["the network never confirms", async () => Promise.reject(new Error("timeout")), /Do not send it again/],
    ["the transaction fails", async () => ({ status: "reverted" }), /failed onchain/],
    [
      "the wallet cancels a sent transaction",
      async (o?: { onReplaced: (r: { reason: string }) => void }) => (o?.onReplaced({ reason: "cancelled" }), { status: "success" }),
      /cancelled or replaced/,
    ],
  ])("explains it when %s", async (_name, receipt, message) => {
    const t = setup({ receipt });
    await expect(t.mint()).rejects.toThrow(message);
    expect(t.writeContract).toHaveBeenCalledOnce();
  });
});
