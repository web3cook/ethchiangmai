import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { toFunctionSelector, type Abi, type AbiFunction } from "viem";
import { describe, expect, it } from "vitest";
import { escrowAbi, mockArbitratorAbi, usdcAbi } from "@/lib/chain/abi";

// CONTRACTS_ABI_DIR points at another copy of the contracts, if needed.
const dir = process.env.CONTRACTS_ABI_DIR ?? path.resolve(import.meta.dirname, "../../contracts/abi");
const signature = (i: Pick<AbiFunction, "name" | "inputs">) =>
  toFunctionSelector({ outputs: [], stateMutability: "view", ...i, type: "function" });

describe.skipIf(!existsSync(dir))("our ABI matches the published contracts", () => {
  it.each([
    ["SprintEscrow", escrowAbi],
    ["MockArbitrator", mockArbitratorAbi],
    ["TestUSDC", usdcAbi],
  ] as [string, Abi][])("%s", (name, ours) => {
    const published = JSON.parse(readFileSync(path.join(dir, `${name}.json`), "utf8")) as Abi;
    for (const item of ours) {
      if (item.type !== "function" && item.type !== "error") continue;
      const match = published.find((p) => p.type === item.type && signature(p) === signature(item));
      expect(match, `${item.type} ${item.name}`).toBeDefined();
      if (item.type === "function")
        expect((match as AbiFunction | undefined)?.stateMutability, item.name).toBe(item.stateMutability);
    }
  });
});
