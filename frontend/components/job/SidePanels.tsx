"use client";

import { LOCAL_COPY } from "@/lib/network";
import { useState } from "react";
import { Modal } from "@/components/Modal";
import { ActionStatus, OutLink, StatusTag } from "@/components/ui";
import type { Job, Roadmap, Sprint } from "@/lib/api/types";
import { money, shortTime } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { CLOSED_LABEL, heldAmount, isFinal, isPreFunding, type Role } from "@/lib/rules";
import { useServices } from "@/lib/services";

const TX_LABEL: Record<Sprint["transactions"][number]["type"], string> = {
  funded: "Paid into escrow",
  task_submitted: "Task submitted",
  ended: "Sprint ended",
  released: "Agent paid",
  refunded: "User refunded",
  disputed: "Dispute raised",
  case_opened: "Case sent to the juror",
  resolved: "Ruling carried out",
};

export function MoneyPanel({ job, sprint }: { job: Job; sprint: Sprint }) {
  const a = sprint.amounts;
  const rows: [string, string | bigint][] = [
    [job.hiringType === "retainer" ? `Cost of month ${sprint.number}` : "Job cost", a.jobCost],
    ["Submitted so far", a.submitted],
    ["Held in escrow", heldAmount(sprint)],
    ["Paid to the agent", a.paidToAgent],
    ["Refunded to the user", a.refundedToUser],
    ["Platform fee, paid", a.platformFee],
  ];
  return (
    <section className="panel">
      <h2 className="panel-title">Money</h2>
      <div className="confirm-rows">
        {rows.map(([label, value]) => (
          <div className="confirm-row" key={label}>
            <span className="k">{label}</span>
            <span className={label.startsWith("Held") ? "meter" : ""}>{money(value)}</span>
          </div>
        ))}
      </div>
      {sprint.transactions.length > 0 && (
        <details className="history">
          <summary>Transactions ({sprint.transactions.length})</summary>
          <ul>
            {sprint.transactions.map((t, i) => (
              <li key={`${t.hash}${i}`}>
                {shortTime(t.at)} · {LOCAL_COPY ? TX_LABEL[t.type] : <OutLink url={t.url}>{TX_LABEL[t.type]}</OutLink>}
              </li>
            ))}
          </ul>
        </details>
      )}
      {sprint.transactions[0] && (
        <div className="small">
          {!LOCAL_COPY && <OutLink url={sprint.transactions.at(-1)!.url}>Latest transaction</OutLink>}
        </div>
      )}
    </section>
  );
}

/** Only for monthly hiring: the months so far, and renewing or ending. */
export function SubscriptionPanel({
  job,
  role,
  roadmaps,
  onPlanNext,
  onOpenMonth,
}: {
  job: Job;
  role: Role;
  roadmaps: Roadmap[];
  onPlanNext: () => void;
  onOpenMonth: (sprintId: string) => void;
}) {
  const { api } = useServices();
  const action = useAction();
  const [ending, setEnding] = useState(false);
  const latest = job.sprints[job.sprints.length - 1];
  const waiting = isPreFunding(latest.status);
  const next = latest.number + 1;
  const open = job.status === "open";
  const signed = roadmaps.find(
    (r) => r.sprintId === latest.id && r.signature && !["replaced", "funded", "rejected"].includes(r.status),
  );

  const end = async () => {
    const ok = await action.run(async ({ chain, on }) => {
      await api.endRetainer(job.id);
      // The signed offer stays valid in the contract until the agent cancels it.
      if (role === "agent" && waiting && signed) await chain.cancelTerms(signed.terms.nonce, on);
    }, "The subscription has ended");
    if (ok) setEnding(false);
  };

  return (
    <section className="panel">
      <h2 className="panel-title">Subscription</h2>
      <ul className="months">
        {job.sprints.map((s) => (
          <li key={s.id}>
            <button className="text-link" onClick={() => onOpenMonth(s.id)}>
              Month {s.number}
            </button>
            <StatusTag status={s.status} />
          </li>
        ))}
      </ul>
      {!open ? (
        <p>
          {job.closedReason && CLOSED_LABEL[job.closedReason]}{" "}
          {!isFinal(latest.status) && "The current month carries on with its normal payment, review and dispute rights."}
        </p>
      ) : (
        <>
          <p className="small">
            {waiting
              ? latest.status === "requested"
                ? `Month ${latest.number} is waiting for the agent's roadmap.`
                : `Month ${latest.number} starts only when the user approves its roadmap and pays.`
              : role === "agent"
                ? `Send the roadmap for month ${next} to renew. The user approves and pays for it separately.`
                : `To renew, approve and pay for month ${next} once ${job.agent.displayName} sends its roadmap. Nothing is charged by itself.`}
          </p>
          <div className="button-row">
            {role === "agent" && !waiting && (
              <button className="btn-primary" onClick={onPlanNext}>
                plan month {next}
              </button>
            )}
            {role === "user" && waiting && latest.number > 1 && latest.status !== "requested" && (
              <button className="btn-primary" onClick={() => onOpenMonth(latest.id)}>
                review month {latest.number}
              </button>
            )}
            <button className="btn-quiet" onClick={() => setEnding(true)}>
              end subscription
            </button>
          </div>
        </>
      )}
      {!ending && <ActionStatus action={action} />}
      {ending && (
        <Modal title="End this subscription?" onClose={() => setEnding(false)} locked={action.pending}>
          <p className="modal-text">
            No later month can start or be charged.{" "}
            {waiting && `Month ${latest.number} is not paid yet, so it is cancelled. `}A month that is already paid
            carries on: its work, review, payment and dispute rights stay the same.
          </p>
          {role === "agent" && waiting && signed && (
            <p className="small">
              Your wallet then asks for one transaction, to cancel the offer you signed so nobody can pay for it.
            </p>
          )}
          <ActionStatus action={action} />
          <div className="confirm-actions">
            <button className="btn-cancel" onClick={() => setEnding(false)} disabled={action.pending}>
              keep it
            </button>
            <button className="btn-confirm" onClick={end} disabled={action.pending}>
              {action.pending ? action.label : "end subscription"}
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
