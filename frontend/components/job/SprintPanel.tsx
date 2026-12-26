"use client";

import { useState } from "react";
import { Modal } from "@/components/Modal";
import { ActionStatus } from "@/components/ui";
import type { Job, Sprint } from "@/lib/api/types";
import { dateTime, duration, money } from "@/lib/format";
import { useAction, useNow } from "@/lib/hooks";
import { paidAutomatically, type Role } from "@/lib/rules";
import { useServices } from "@/lib/services";
import { DisputeModal } from "./DisputeModal";
import { COIN } from "@/lib/network";

const ENDED = {
  all_submitted: "Every task was submitted.",
  deadline_passed: "The deadline passed.",
  agent_quit: "The agent ended the job before finishing every task.",
};

/** What is happening with a funded sprint, and the one or two things this side can do about it. */
export function SprintPanel({ job, sprint, role }: { job: Job; sprint: Sprint; role: Role }) {
  const { api } = useServices();
  const now = useNow();
  const action = useAction();
  const [disputing, setDisputing] = useState(false);
  const [confirm, setConfirm] = useState<"pay" | "quit" | null>(null);
  const a = sprint.amounts;
  // The API says only that the agent ended the job. The reason, if the agent gave one, is in the chat.
  const unsuccessful = sprint.endedReason === "agent_quit";
  const failed = job.hiringType === "retainer" ? `Month ${sprint.number} unsuccessful` : "Job unsuccessful";
  const why = role === "user" ? `If ${job.agent.displayName} gave a reason, it is in the chat.` : "";
  const feeKept = BigInt(a.platformFee) > 0n && `The platform fee of ${money(a.platformFee)} is not refunded.`;
  const openCost = BigInt(a.jobCost) - BigInt(a.submitted);
  const left = (iso: string | null) => (now === null || !iso ? null : Date.parse(iso) - now);
  const waitFor = (status: Sprint["status"][]) => async () => status.includes((await api.getSprint(sprint.id)).status);

  if (sprint.status === "active") {
    const time = left(sprint.deadline);
    const late = time !== null && time <= 0;
    return (
      <section className="panel now">
        <h2 className="panel-title">{late ? "The deadline has passed" : "Work is under way"}</h2>
        {late ? (
          <p>
            The sprint ends now. Tasks that were not submitted are refunded, and the review period counts from{" "}
            {dateTime(sprint.deadline)}. This happens by itself, and anyone can also trigger it.
          </p>
        ) : (
          <p>
            Deadline {dateTime(sprint.deadline)}
            {time !== null && <strong>, {duration(time)} left</strong>}. The sprint also ends when every task is submitted.{" "}
            {role === "user"
              ? "Check tasks as they arrive. Nothing is paid while the sprint is running, and neither side can take the money out."
              : "You are paid once, after the sprint ends and the review is over."}
          </p>
        )}
        <div className="button-row">
          {late && (
            <button
              className="btn-primary"
              disabled={action.pending}
              onClick={() =>
                action.run(async ({ chain, on, untilSeen }) => {
                  await chain.endSprint(sprint.onchainId!, on);
                  await untilSeen(async () => (await api.getSprint(sprint.id)).status !== "active");
                }, "The sprint has ended")
              }
            >
              {action.pending ? action.label : "end the sprint now"}
            </button>
          )}
          {role === "agent" && !late && (
            <button className="btn-quiet" onClick={() => setConfirm("quit")}>
              quit this job
            </button>
          )}
        </div>
        {confirm !== "quit" && <ActionStatus action={action} />}
        {confirm === "quit" && (
          <Modal title="Quit this job?" onClose={() => setConfirm(null)} locked={action.pending}>
            <div className="confirm-rows">
              <div className="confirm-row">
                <span className="k">Refunded to the user now</span>
                <span>{money(openCost)}</span>
              </div>
              <div className="confirm-row">
                <span className="k">Stays in review for you</span>
                <span className="meter">{money(a.submitted)}</span>
              </div>
            </div>
            <p className="small">
              The sprint ends at once. This cannot be undone. The user can still approve or dispute the submitted tasks.
            </p>
            <ActionStatus action={action} />
            <div className="confirm-actions">
              <button className="btn-cancel" onClick={() => setConfirm(null)} disabled={action.pending}>
                keep working
              </button>
              <button
                className="btn-confirm"
                disabled={action.pending}
                onClick={async () => {
                  const ok = await action.run(async ({ chain, on, untilSeen }) => {
                    await chain.quit(sprint.onchainId!, on);
                    await untilSeen(async () => (await api.getSprint(sprint.id)).status !== "active");
                  }, "You quit this job");
                  if (ok) setConfirm(null);
                }}
              >
                {action.pending ? action.label : "quit and refund open tasks"}
              </button>
            </div>
          </Modal>
        )}
      </section>
    );
  }

  if (sprint.status === "in_review") {
    const time = left(sprint.reviewEndsAt);
    const over = time !== null && time <= 0;
    return (
      <section className="panel now">
        <h2 className="panel-title">{unsuccessful ? `${failed}: not all tasks were finished` : over ? "The review period is over" : role === "user" ? "Your turn: check the work, then mark it as done and pay" : "The user is checking your work"}</h2>
        <p>
          {sprint.endedReason && ENDED[sprint.endedReason]}{" "}
          {BigInt(a.refundedToUser) > 0n && `${money(a.refundedToUser)} for unsubmitted tasks was refunded to ${job.user.displayName}.`}{" "}
          {unsuccessful && feeKept} {money(a.submitted)} for submitted tasks is still held, waiting for this review. {unsuccessful && why}
        </p>
        {over ? (
          <p>No dispute was raised, so the agent gets paid. This happens by itself, and anyone can also trigger it.</p>
        ) : (
          <div className="countdown">
            <strong>{time === null ? "…" : `${duration(time)} left`}</strong>
            <span>
              {role === "user"
                ? `If you do nothing, ${job.agent.displayName} is paid ${money(a.submitted)} automatically when this time runs out, on ${dateTime(sprint.reviewEndsAt)}. After that you can no longer dispute.`
                : `You are paid as soon as the user marks the work as done. Without a dispute, you are paid automatically on ${dateTime(sprint.reviewEndsAt)}.`}
            </span>
          </div>
        )}
        {role === "user" && !over && (
          <p>
            Look at the submitted work in the <a href="#tasks">task tracker below</a>. If it is good, mark it as done and pay. If
            not, raise a dispute before the time runs out.
          </p>
        )}
        <div className="button-row">
          {role === "user" && !over && (
            <>
              <button className="btn-primary lg" onClick={() => setConfirm("pay")}>
                mark as done and pay {money(a.submitted)}
              </button>
              <button className="btn-ghost" onClick={() => setDisputing(true)}>
                raise a dispute
              </button>
            </>
          )}
          {over && (
            <button
              className="btn-primary"
              disabled={action.pending}
              onClick={() =>
                action.run(async ({ chain, on, untilSeen }) => {
                  await chain.release(sprint.onchainId!, on);
                  await untilSeen(waitFor(["paid"]));
                }, "The agent was paid")
              }
            >
              {action.pending ? action.label : "release the payment now"}
            </button>
          )}
        </div>
        {!confirm && <ActionStatus action={action} />}
        {confirm === "pay" && (
          <Modal title="Mark as done and pay?" onClose={() => setConfirm(null)} locked={action.pending}>
            <p className="modal-text">
              {money(a.submitted)} goes from escrow to {job.agent.displayName} at once, for all submitted tasks. This
              cannot be undone, and you can no longer dispute. You pay only the network fee in {COIN}.
            </p>
            <ActionStatus action={action} />
            <div className="confirm-actions">
              <button className="btn-cancel" onClick={() => setConfirm(null)} disabled={action.pending}>
                back
              </button>
              <button
                className="btn-confirm"
                disabled={action.pending}
                onClick={async () => {
                  const ok = await action.run(async ({ chain, on, untilSeen }) => {
                    await chain.approvePayment(sprint.onchainId!, on);
                    await untilSeen(waitFor(["paid"]));
                  }, "The agent was paid");
                  if (ok) setConfirm(null);
                }}
              >
                {action.pending ? action.label : `pay ${money(a.submitted)}`}
              </button>
            </div>
          </Modal>
        )}
        {disputing && <DisputeModal job={job} sprint={sprint} side="user" onClose={() => setDisputing(false)} />}
      </section>
    );
  }

  if (sprint.status === "paid")
    return (
      <section className={`panel now${unsuccessful ? "" : " good"}`}>
        <h2 className="panel-title">{unsuccessful ? `${failed}: only the submitted tasks were paid` : paidAutomatically(sprint) ? "Paid automatically" : "Done and paid"}</h2>
        <p>
          {unsuccessful && ENDED.agent_quit}{" "}
          {paidAutomatically(sprint)
            ? `The review period ended without a dispute, so ${job.agent.displayName} was paid ${money(a.paidToAgent)} automatically.`
            : `${role === "user" ? "You" : job.user.displayName} marked the work as done, and ${job.agent.displayName} received ${money(a.paidToAgent)}.`}
          {BigInt(a.refundedToUser) > 0n && ` ${money(a.refundedToUser)} for unsubmitted tasks went back to ${job.user.displayName}.`}{" "}
          {unsuccessful && feeKept} {unsuccessful && why}
        </p>
      </section>
    );
  if (sprint.status === "refunded")
    return (
      <section className="panel now">
        <h2 className="panel-title">{unsuccessful ? failed : "Refunded"}</h2>
        <p>
          {sprint.endedReason && sprint.endedReason !== "all_submitted" && ENDED[sprint.endedReason]} No task was
          submitted, so <strong>{money(a.refundedToUser)}</strong> went back to {job.user.displayName}. {feeKept} {unsuccessful && why}
        </p>
      </section>
    );
  return null;
}
