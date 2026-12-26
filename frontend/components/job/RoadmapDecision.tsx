"use client";

import { useState } from "react";
import { ActionStatus, Field } from "@/components/ui";
import type { Funding, Job, Roadmap } from "@/lib/api/types";
import { money } from "@/lib/format";
import { useAction, useNow } from "@/lib/hooks";
import { useServices } from "@/lib/services";
import { PayModal } from "./PayModal";

/** The user's choices on a roadmap: approve and pay, ask for changes, or reject. */
export function RoadmapDecision({ job, roadmap, month }: { job: Job; roadmap: Roadmap; month: number }) {
  const { api } = useServices();
  const action = useAction();
  const now = useNow();
  const [mode, setMode] = useState<"changes" | "reject" | null>(null);
  const [comment, setComment] = useState("");
  const [funding, setFunding] = useState<Funding | null>(null);
  const retainer = job.hiringType === "retainer";
  const expired = now !== null && Date.parse(roadmap.fundBy) < now;

  if (roadmap.status === "changes_requested")
    return (
      <div className="notice">
        You asked for changes: “{roadmap.comment}”. The agent can now send a new version. Nothing has been charged.
      </div>
    );
  if (roadmap.status !== "sent" && roadmap.status !== "approved") return null;

  const send = async () => {
    const ok = await action.run(async () => {
      if (mode === "reject") await api.rejectRoadmap(roadmap.id, comment.trim());
      else await api.requestRoadmapChanges(roadmap.id, comment.trim());
    });
    if (ok) setMode(null);
  };

  return (
    <div className="decision">
      {expired ? (
        <div className="notice bad">The last date to pay has passed. Ask for changes to get a new version.</div>
      ) : (
        <p className="small">
          {roadmap.status === "approved"
            ? "You approved this version. The work starts once you pay into escrow."
            : `Approving costs nothing by itself. The next step shows the full price before you pay${retainer ? ` for month ${month}` : ""}.`}
        </p>
      )}
      {mode ? (
        <div className="form-stack">
          <Field label={mode === "reject" ? "WHY ARE YOU REJECTING IT?" : "WHAT SHOULD CHANGE?"}>
            <textarea className="input" rows={3} maxLength={5000} value={comment} onChange={(e) => setComment(e.target.value)} />
          </Field>
          {mode === "reject" && (
            <div className="small">
              {retainer && month > 1
                ? "This cancels month " + month + " only. Nothing is charged."
                : "This closes the job. Nothing is charged."}
            </div>
          )}
          <div className="button-row">
            <button className="btn-primary" disabled={action.pending || !comment.trim()} onClick={send}>
              {action.pending ? "sending…" : mode === "reject" ? "reject roadmap" : "ask for changes"}
            </button>
            <button className="btn-ghost" disabled={action.pending} onClick={() => setMode(null)}>
              back
            </button>
          </div>
        </div>
      ) : (
        <div className="button-row">
          <button
            className="btn-primary lg"
            disabled={action.pending || expired}
            onClick={() => action.run(async () => setFunding(await api.approveRoadmap(roadmap.id)))}
          >
            {action.pending
              ? "checking…"
              : roadmap.status === "approved"
                ? `pay ${money(BigInt(roadmap.jobCost) + BigInt(roadmap.platformFee))}`
                : "approve and go to payment"}
          </button>
          <button className="btn-ghost" onClick={() => setMode("changes")}>
            ask for changes
          </button>
          <button className="btn-quiet" onClick={() => setMode("reject")}>
            reject
          </button>
        </div>
      )}
      <ActionStatus action={action} />
      {funding && <PayModal job={job} roadmap={roadmap} funding={funding} month={month} onClose={() => setFunding(null)} />}
    </div>
  );
}
