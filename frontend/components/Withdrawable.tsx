"use client";

import { useQuery } from "@tanstack/react-query";
import { ActionStatus } from "@/components/ui";
import { coin, money } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { useServices } from "@/lib/services";

/** Appears only if a direct transfer to this wallet failed and the money waits in the contract. */
export function Withdrawable() {
  const { chain, address } = useServices();
  const action = useAction();
  const waiting = useQuery({
    queryKey: ["withdrawable", address],
    queryFn: () => chain!.withdrawable(),
    enabled: !!chain,
  });
  if (!waiting.data) return null;
  const { token, coin: native } = waiting.data;
  if (!token && !native) return null;
  return (
    <div className="notice warm">
      {[token && money(token), native && coin(native)].filter(Boolean).join(" and ")} could not be sent to your wallet and waits for you in the escrow contract.{" "}
      <button
        className="btn-primary"
        disabled={action.pending}
        onClick={() => action.run(({ chain: c, on }) => c.withdraw(on), "The money is in your wallet")}
      >
        {action.pending ? action.label : "collect it"}
      </button>
      <ActionStatus action={action} />
    </div>
  );
}
