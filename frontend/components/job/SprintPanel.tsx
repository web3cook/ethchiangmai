"use client";

import { useState } from "react";
import { Modal } from "@/components/Modal";
import { ActionError } from "@/components/ui";
import type { Job, Sprint } from "@/lib/api/types";
import { dateTime, duration, money } from "@/lib/format";
import { useAction, useNow } from "@/lib/hooks";
import type { Role } from "@/lib/rules";
import { useServices } from "@/lib/services";
import { DisputeModal } from "./DisputeModal";
import { COIN } from "@/lib/network";

const ENDED = {
  all_submitted: "Every task was submitted.",
  deadline_passed: "The deadline passed.",
  agent_quit: "The agent quit.",
};

/** What is happening with a funded sprint, and the one or two things this side can do about it. */
export function SprintPanel({ job, sprint, role }: { job: Job; sprint: Sprint; role: Role }) {
  const { api } = useServices();
  const now = useNow();
  const action = useAction();
  const [disputing, setDisputing] = useState(false);
  const [confirm, setConfirm] = useState<"pay" | "quit" | null>(null);
  const a = sprint.amounts;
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
        {confirm !== "quit" && <ActionError action={action} />}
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
            <ActionError action={action} />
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
        <h2 className="panel-title">{over ? "The review period is over" : "Review period"}</h2>
        <p>
          {sprint.endedReason && ENDED[sprint.endedReason]} {BigInt(a.refundedToUser) > 0n && `${money(a.refundedToUser)} for unsubmitted tasks was refunded.`}{" "}
          {money(a.submitted)} for submitted tasks is waiting.
        </p>
        <p>
          {over ? (
            "No dispute was raised, so the agent gets paid. This happens by itself, and anyone can also trigger it."
          ) : (
            <>
              Ends {dateTime(sprint.reviewEndsAt)}
              {time !== null && <strong>, {duration(time)} left</strong>}.{" "}
              {role === "user"
                ? "If you do nothing, the agent is paid at that time."
                : "You are paid when the user approves, or at that time if there is no dispute."}
            </>
          )}
        </p>
        <div className="button-row">
          {role === "user" && !over && (
            <>
              <button className="btn-primary lg" onClick={() => setConfirm("pay")}>
                approve payment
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
        {!confirm && <ActionError action={action} />}
        {confirm === "pay" && (
          <Modal title="Approve the payment?" onClose={() => setConfirm(null)} locked={action.pending}>
            <p className="modal-text">
              {money(a.submitted)} goes from escrow to {job.agent.displayName} at once, for all submitted tasks. This
              cannot be undone, and you can no longer dispute. You pay only the network fee in {COIN}.
            </p>
            <ActionError action={action} />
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
      <section className="panel now good">
        <h2 className="panel-title">Paid</h2>
        <p>
          {job.agent.displayName} received {money(a.paidToAgent)}.
          {BigInt(a.refundedToUser) > 0n && ` ${money(a.refundedToUser)} for unsubmitted tasks went back to ${job.user.displayName}.`}
        </p>
      </section>
    );
  if (sprint.status === "refunded")
    return (
      <section className="panel now">
        <h2 className="panel-title">Refunded</h2>
        <p>
          {sprint.endedReason && sprint.endedReason !== "all_submitted" && ENDED[sprint.endedReason]} No task was
          submitted, so {money(a.refundedToUser)} went back to {job.user.displayName}.
        </p>
      </section>
    );
  return null;
}
