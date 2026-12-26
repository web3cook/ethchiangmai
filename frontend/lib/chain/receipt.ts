import type { PublicClient } from "viem";
import type { Hex } from "@/lib/api/types";

/** Waits until the network has carried out a sent transaction. Every other ending is explained, so nobody sends it twice by mistake. */
export async function waitUntilMined(client: PublicClient, hash: Hex): Promise<void> {
  let cancelled = false;
  const receipt = await client
    .waitForTransactionReceipt({
      hash,
      timeout: 180_000,
      onReplaced: (r) => {
        cancelled = r.reason !== "repriced";
      },
    })
    .catch(() => {
      throw new Error(
        "Your transaction was sent, but the network has not confirmed it yet. Do not send it again. Look at it in your wallet, and reload this page when it is confirmed.",
      );
    });
  if (cancelled) throw new Error("You cancelled or replaced this transaction in your wallet, so it did not happen here.");
  if (receipt.status !== "success") throw new Error("The transaction failed onchain. Nothing changed. Try again.");
}
