"use client";

import { LOCAL_COPY } from "@/lib/network";
import { useState } from "react";
import { MockRuling, useIsMockArbitrator } from "@/components/MockRuling";
import { ActionStatus, ErrorState, Field, LoadingState, OutLink } from "@/components/ui";
import { Modal } from "@/components/Modal";
import { SplitBar } from "@/components/Split";
import type { Dispute, Job, RulingChoice, Sprint } from "@/lib/api/types";
import { coin, dateTime, duration, money, safeUrl, sameAddress } from "@/lib/format";
import { useAction, useDispute, useNow } from "@/lib/hooks";
import { NO_ANSWER_NOTE, roleIn } from "@/lib/rules";
import { useServices } from "@/lib/services";
import { DisputeModal } from "./DisputeModal";

function AddEvidence({ dispute, sprint }: { dispute: Dispute; sprint: Sprint }) {
  const { api, address } = useServices();
  const action = useAction();
  const [text, setText] = useState("");
  const [links, setLinks] = useState("");
  const list = links.split(/\s+/).filter(Boolean);
  const bad = list.find((l) => !safeUrl(l));
  const unsent = dispute.evidence.filter((e) => e.status === "prepared" && sameAddress(e.sender, address));

  const isSent = (id: string) => async () =>
    (await api.getDispute(sprint.id))?.evidence.find((e) => e.id === id)?.status === "submitted";

  return (
    <div className="form-stack">
      {unsent.map((e) => (
        <div className="notice warm" key={e.id}>
          This evidence is saved but not sent yet: “{e.explanation.slice(0, 80)}”{" "}
          <button
            className="btn-ghost"
            disabled={action.pending}
            onClick={() =>
              action.run(async ({ chain, on, untilSeen }) => {
                await chain.submitEvidence(sprint.onchainId!, e.evidenceUri, on);
                await untilSeen(isSent(e.id));
              }, "Your evidence was sent")
            }
          >
            {action.pending ? action.label : "send it"}
          </button>
        </div>
      ))}
      <Field label="ADD YOUR SIDE" hint="public">
        <textarea className="input" rows={3} maxLength={5000} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      <Field label="LINKS" hint="optional, one per line" error={bad && `This is not a web link: ${bad}`}>
        <textarea className="input" rows={2} value={links} onChange={(e) => setLinks(e.target.value)} />
      </Field>
      <div className="small">
        The task history is already included.
        You then send your evidence from your own wallet.
      </div>
      <ActionStatus action={action} />
      <div>
        <button
          className="btn-primary"
          disabled={action.pending || !text.trim() || !!bad || list.length > 20}
          onClick={async () => {
            const ok = await action.run(async ({ chain, on, untilSeen }) => {
              const evidence = await api.addDisputeEvidence(sprint.id, text.trim(), list);
              // Saved now, so clear the form even if the wallet step is declined. It can be sent again above.
              setText("");
              setLinks("");
              await chain.submitEvidence(sprint.onchainId!, evidence.evidenceUri, on);
              await untilSeen(isSent(evidence.id));
            }, "Your evidence was added");
            return ok;
          }}
        >
          {action.pending ? action.label : "add evidence"}
        </button>
      </div>
    </div>
  );
}

/** Both proposals side by side. The juror chooses one of them. */
function Splits({ job, dispute }: { job: Job; dispute: Dispute }) {
  const accepted = dispute.result?.choice === null;
  const chosen = accepted ? 1 : dispute.result?.choice;
  const side = (who: "user" | "agent", choice: RulingChoice) => {
    const split = dispute.splits[who];
    return (
      <div className={`split-card${chosen === choice ? " chosen" : ""}`}>
        <div className="split-head">
          {job[who].displayName} proposes
          {chosen === choice && <span className="pill ok">{accepted ? "Accepted" : "Chosen"}</span>}
        </div>
        {split ? (
          <>
            <SplitBar
              amount={dispute.amount}
              toAgent={split.toAgent}
              agentName={job.agent.displayName}
              userName={job.user.displayName}
            />
            <div className="small prewrap">{split.reason}</div>
          </>
        ) : (
          <div className="small">
            {accepted
              ? `${job.agent.displayName} accepted the other split.`
              : dispute.disputeId
                ? `No answer.${dispute.result ? "" : " If the juror sides with the agent, it is paid in full."}`
                : "No split yet."}
          </div>
        )}
      </div>
    );
  };
  return (
    <div className="splits">
      {side("user", 1)}
      {side("agent", 2)}
    </div>
  );
}

/** Shown until the case is with the juror. The agent can accept, or propose its own split and stake. */
function WaitingForAnswer({ job, sprint, dispute }: { job: Job; sprint: Sprint; dispute: Dispute }) {
  const { api, address } = useServices();
  const action = useAction();
  const now = useNow();
  const [answering, setAnswering] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const isAgent = roleIn(job, address) === "agent";
  const left = dispute.answerBy && now ? Date.parse(dispute.answerBy) - now : null;
  const late = left !== null && left <= 0;
  const userSplit = dispute.splits.user!.toAgent;

  const accept = async () => {
    const ok = await action.run(async ({ chain, on, untilSeen }) => {
      await chain.acceptSplit(sprint.onchainId!, on);
      await untilSeen(async () => (await api.getSprint(sprint.id)).status === "resolved");
    }, "You accepted the split, and it was paid out");
    if (ok) setAccepting(false);
  };
  const open = () =>
    action.run(async ({ chain, on, untilSeen }) => {
      await chain.openCase(sprint.onchainId!, on);
      await untilSeen(async () => !!(await api.getDispute(sprint.id))?.disputeId);
    }, "The case is with the juror");

  return (
    <div className="notice warm">
      {late ? (
        `${job.agent.displayName} did not answer in time, so the juror decides without its split. The case is sent by itself, and anyone can also send it.`
      ) : (
        <>
          {isAgent ? "Accept the user's split, or propose your own and stake," : `${job.agent.displayName} can accept your split, or propose its own and stake,`}{" "}
          until {dateTime(dispute.answerBy)}
          {left !== null && <strong>, {duration(left)} left</strong>}. {NO_ANSWER_NOTE}
        </>
      )}
      <div className="button-row">
        {isAgent && !late && (
          <button className="btn-primary" onClick={() => setAnswering(true)} disabled={action.pending}>
            propose my split
          </button>
        )}
        {isAgent && (
          <button className="btn-ghost" onClick={() => setAccepting(true)} disabled={action.pending}>
            accept {money(userSplit)}
          </button>
        )}
        {late && (
          <button className="btn-ghost" onClick={open} disabled={action.pending}>
            {action.pending ? action.label : "send to the juror"}
          </button>
        )}
      </div>
      {!accepting && <ActionStatus action={action} />}
      {accepting && (
        <Modal title="Accept the user's split?" onClose={() => setAccepting(false)} locked={action.pending}>
          <p>
            You get {money(userSplit)} of {money(dispute.amount)} at once, and {job.user.displayName} gets the rest. The
            dispute ends without a juror. This cannot be undone.
          </p>
          <ActionStatus action={action} />
          <div className="confirm-actions">
            <button className="btn-cancel" onClick={() => setAccepting(false)} disabled={action.pending}>
              back
            </button>
            <button className="btn-confirm" onClick={accept} disabled={action.pending}>
              {action.pending ? action.label : `accept ${money(userSplit)}`}
            </button>
          </div>
        </Modal>
      )}
      {answering && (
        <DisputeModal job={job} sprint={sprint} side="agent" userSplit={userSplit} onClose={() => setAnswering(false)} />
      )}
    </div>
  );
}

export function DisputePanel({ job, sprint }: { job: Job; sprint: Sprint }) {
  const { api, address } = useServices();
  const query = useDispute(sprint.id, true);
  const isMock = job.arbitrator === "mock";
  const arbitrator = useIsMockArbitrator(isMock && sprint.status === "disputed");
  if (query.isLoading) return <LoadingState label="loading dispute…" />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  const d = query.data;
  if (!d || d.status === "prepared") return null;

  return (
    <section className="panel">
      <div className="panel-head">
        <h2 className="panel-title">Dispute {d.disputeId ? `number ${d.disputeId}` : ""}</h2>
        {isMock ? <span className="pill demo">Mock</span> : LOCAL_COPY ? <span className="pill demo">Simulated Kleros ruling</span> : d.klerosUrl && <OutLink url={d.klerosUrl}>See it on Kleros</OutLink>}
      </div>

      {d.result ? (
        <div className="notice good">
          {d.result.choice === null
            ? `${job.agent.displayName} accepted ${job.user.displayName}'s split, so no juror was needed.`
            : d.result.choice === 0
            ? "The juror refused to choose, so the payment was divided 50/50."
            : d.result.choice === 2 && !d.splits.agent
              ? `The juror sided with ${job.agent.displayName}, who had not proposed a split and is paid in full.`
              : `The juror chose ${job[d.result.choice === 1 ? "user" : "agent"].displayName}'s split.`}{" "}
          The agent received {money(d.result.paidToAgent)} and the user got back {money(d.result.refundedToUser)}.
          {BigInt(d.result.stakeReturnedToAgent) > 0n && ` ${job.agent.displayName} got ${coin(d.result.stakeReturnedToAgent)} of its stake back.`}
          {BigInt(d.result.stakeReturnedToUser) > 0n && ` ${job.user.displayName} got ${coin(d.result.stakeReturnedToUser)} of the stake back.`}
        </div>
      ) : (
        <div className="notice">
          {money(d.amount)} stays in escrow until the ruling. The ruling is carried out automatically.
          {d.stage && <> Kleros stage: {d.stage}.</>}
          {d.currentRuling !== null && (
            <>
              {" "}
              <strong>Not final:</strong> the vote so far is for{" "}
              {d.currentRuling === 0 ? "neither split" : `${job[d.currentRuling === 1 ? "user" : "agent"].displayName}'s split`}.
            </>
          )}
        </div>
      )}

      <Splits job={job} dispute={d} />
      {d.status === "open" && !d.disputeId && <WaitingForAnswer job={job} sprint={sprint} dispute={d} />}
      {d.packageUrl && (
        <p className="small">
          <OutLink url={d.packageUrl}>Public case file</OutLink> with the roadmap, task history and evidence
        </p>
      )}

      <div className="section-label">EVIDENCE FROM BOTH SIDES</div>
      {d.evidence.length === 0 && <p className="small">Nobody has added more evidence yet.</p>}
      <ul className="evidence-list">
        {d.evidence.map((e) => (
          <li key={e.id}>
            <div className="small">
              {sameAddress(e.sender, job.user.address) ? `${job.user.displayName}, user` : `${job.agent.displayName}, agent`} ·{" "}
              {dateTime(e.createdAt)}
              {e.status === "prepared" && " · not sent yet"}
            </div>
            <div className="prewrap">{e.explanation}</div>
            {e.evidenceUrl && <OutLink url={e.evidenceUrl}>Evidence file</OutLink>}
            {e.links.map((l) => (
              <div key={l}>
                <OutLink url={l}>{l}</OutLink>
              </div>
            ))}
          </li>
        ))}
      </ul>

      {d.status === "open" && d.disputeId && (roleIn(job, address) === "user" || (roleIn(job, address) === "agent" && d.splits.agent)) && (
        <AddEvidence dispute={d} sprint={sprint} />
      )}
      {d.status === "open" && d.disputeId && arbitrator.data && (
        <MockRuling disputeId={d.disputeId} isDone={async () => (await api.getSprint(sprint.id)).status === "resolved"} />
      )}
    </section>
  );
}
