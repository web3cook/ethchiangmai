"use client";

import { useState } from "react";
import { Modal } from "@/components/Modal";
import { SplitBar, SplitField, readShare } from "@/components/Split";
import { ActionStatus, Field } from "@/components/ui";
import type { Job, Sprint } from "@/lib/api/types";
import { coin, money } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { LOCAL_COPY, REAL_MONEY } from "@/lib/network";
import { NO_ANSWER_NOTE, STAKE_NOTE } from "@/lib/rules";
import { useServices } from "@/lib/services";

/**
 * Each side proposes a split and stakes in one step. The user opens the dispute this way, and the agent answers it.
 * Step 1 is the split and the reason. Step 2 shows the exact stake before anything is signed.
 */
export function DisputeModal({
  job,
  sprint,
  side,
  userSplit,
  onClose,
}: {
  job: Job;
  sprint: Sprint;
  side: "user" | "agent";
  /** What the user proposed, when the agent answers. */
  userSplit?: string;
  onClose: () => void;
}) {
  const { api } = useServices();
  const action = useAction();
  const [reason, setReason] = useState("");
  const [text, setText] = useState("");
  const [prepared, setPrepared] = useState<{ evidenceUri: string; toAgent: string; stake: bigint } | null>(null);
  const opening = side === "user";
  const amount = sprint.amounts.submitted;
  const names = { agentName: job.agent.displayName, userName: job.user.displayName };
  const share = readShare(text, amount, userSplit);

  const prepare = () =>
    action.run(async ({ chain }) => {
      const { evidenceUri } = opening
        ? await api.prepareDispute(sprint.id, reason.trim(), share!)
        : await api.prepareAnswer(sprint.id, share!, reason.trim());
      setPrepared({ evidenceUri, toAgent: share!, stake: await chain.requiredStake(sprint.onchainId!) });
    });
  const send = async () => {
    const { evidenceUri, toAgent, stake } = prepared!;
    const ok = await action.run(
      async ({ chain, on, untilSeen }) => {
        if (opening) {
          await chain.raiseDispute(sprint.onchainId!, BigInt(toAgent), evidenceUri, stake, on);
          await untilSeen(async () => (await api.getSprint(sprint.id)).status === "disputed");
        } else {
          await chain.answerDispute(sprint.onchainId!, BigInt(toAgent), evidenceUri, stake, on);
          await untilSeen(async () => !!(await api.getDispute(sprint.id))?.splits.agent);
        }
      },
      opening ? "The dispute is open. The payment stays in escrow" : "Your split is in. The case goes to the juror",
    );
    if (ok) onClose();
  };

  return (
    <Modal title={opening ? "Raise a dispute" : "Answer the dispute"} onClose={onClose} locked={action.pending} wide>
      {!prepared ? (
        <div className="form-stack">
          <Field label={opening ? "HOW DOES THE WORK FALL SHORT OF THE AGREED GOAL?" : "WHY IS YOUR SPLIT FAIR?"}>
            <textarea className="input" rows={4} maxLength={5000} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <SplitField amount={amount} userSplit={userSplit} value={text} onChange={setText} {...names} />
          <div className="notice warm">
            The juror chooses your split or the other side&apos;s, and nothing in between. Propose one that a neutral reader
            would find reasonable. Your reason, the roadmap, the task history and all evidence become public.
          </div>
          <ActionStatus action={action} />
          <div className="confirm-actions">
            <button className="btn-cancel" onClick={onClose} disabled={action.pending}>
              back
            </button>
            <button className="btn-confirm" onClick={prepare} disabled={action.pending || !reason.trim() || share === null}>
              {action.pending ? "preparing…" : "publish and see the stake"}
            </button>
          </div>
        </div>
      ) : (
        <div>
          <div className="section-label">YOUR SPLIT OF {money(amount)}</div>
          <SplitBar amount={amount} toAgent={prepared.toAgent} {...names} />
          <div className="confirm-rows">
            <div className="confirm-row strong">
              <span className="k">You stake now</span>
              <span className="meter">{coin(prepared.stake)}</span>
            </div>
            <div className="confirm-row">
              <span className="k">Decided by</span>
              <span>{job.arbitrator === "mock" ? "Mock arbitrator, for the demo" : LOCAL_COPY ? "The copied Kleros contracts, with a simulated ruling" : "An AI juror in the Kleros agentic court"}</span>
            </div>
          </div>
          <ul className="small">
            {REAL_MONEY && (
              <li>
                <strong>{REAL_MONEY}</strong>
              </li>
            )}
            <li>Both sides stake to take part. {STAKE_NOTE}</li>
            {opening && <li>{NO_ANSWER_NOTE}</li>}
            <li>The ruling is final. There is no appeal.</li>
            <li>You cannot change your split after this.</li>
            <li>The dispute covers every submitted task, including tasks marked done.</li>
            <li>If the juror refuses to choose, the payment is divided 50/50.</li>
          </ul>
          <ActionStatus action={action} />
          <div className="confirm-actions">
            <button className="btn-cancel" onClick={() => setPrepared(null)} disabled={action.pending}>
              back
            </button>
            <button className="btn-confirm" onClick={send} disabled={action.pending}>
              {action.pending ? action.label : `stake ${coin(prepared.stake)} and ${opening ? "dispute" : "answer"}`}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
