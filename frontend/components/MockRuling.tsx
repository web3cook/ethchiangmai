"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ActionStatus, Field } from "@/components/ui";
import type { RulingChoice } from "@/lib/api/types";
import { useAction } from "@/lib/hooks";
import { RULING_LABEL } from "@/lib/rules";
import { useServices } from "@/lib/services";

export function useIsMockArbitrator(enabled = true) {
  const { chain, address } = useServices();
  return useQuery({
    queryKey: ["mock-arbitrator", address],
    queryFn: () => chain!.isMockArbitrator(),
    enabled: enabled && !!chain,
  });
}

const CHOICES: RulingChoice[] = [1, 2, 0];

/** The demo ruling. Only the mock arbitrator's own wallet can send it. */
export function MockRuling({ disputeId, isDone }: { disputeId: string; isDone?: () => Promise<boolean> }) {
  const action = useAction();
  const [choice, setChoice] = useState<RulingChoice>(1);
  return (
    <div className="demo-box">
      <div>
        <span className="pill demo">Mock</span> You are the mock arbitrator. This is a demo ruling, not a Kleros one.
      </div>
      <Field label="WHICH SPLIT IS FAIRER?">
        <select className="input" value={choice} onChange={(e) => setChoice(Number(e.target.value) as RulingChoice)}>
          {CHOICES.map((c) => (
            <option key={c} value={c}>
              {RULING_LABEL[c]}
            </option>
          ))}
        </select>
      </Field>
      <ActionStatus action={action} />
      <div>
        <button
          className="btn-primary"
          disabled={action.pending || !/^\d+$/.test(disputeId)}
          onClick={() =>
            action.run(async ({ chain, on, untilSeen }) => {
              await chain.giveMockRuling(disputeId, choice, on);
              if (isDone) await untilSeen(isDone);
            }, "The mock ruling was carried out")
          }
        >
          {action.pending ? action.label : "give mock ruling"}
        </button>
      </div>
    </div>
  );
}
