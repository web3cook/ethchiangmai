"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { Chat } from "@/components/Chat";
import { DisputePanel } from "@/components/job/DisputePanel";
import { RoadmapDecision } from "@/components/job/RoadmapDecision";
import { RoadmapForm } from "@/components/job/RoadmapForm";
import { RoadmapView } from "@/components/job/RoadmapView";
import { MoneyPanel, SubscriptionPanel } from "@/components/job/SidePanels";
import { SprintPanel } from "@/components/job/SprintPanel";
import { Tracker } from "@/components/job/Tracker";
import { ActionStatus, ErrorState, KindTag, LoadingState, OutLink, SignedIn, StatusTag } from "@/components/ui";
import type { Job, Roadmap, Sprint } from "@/lib/api/types";
import { dateTime, sameAddress } from "@/lib/format";
import { useAction, useJob, useMessages, useRoadmaps, useSprint } from "@/lib/hooks";
import { CLOSED_LABEL, isPreFunding, roleIn, stepsFor, type Role, versionInSprint } from "@/lib/rules";
import { useServices } from "@/lib/services";

export default function JobPage() {
  return (
    <SignedIn why="Only the two sides of a job can open it.">
      <JobLoader />
    </SignedIn>
  );
}

function JobLoader() {
  const { id } = useParams<{ id: string }>();
  const { address } = useServices();
  const job = useJob(id);
  if (job.isLoading) return <LoadingState label="loading job…" />;
  if (!job.data) return <ErrorState error={job.error} onRetry={() => job.refetch()} />;
  const role = roleIn(job.data, address);
  if (!role) return <ErrorState error={new Error("This wallet is not part of this job. Switch wallet to open it.")} />;
  return <JobView key={job.data.id} job={job.data} role={role} />;
}

/** Before a month is planned, the agent may ask for details in the chat, and it waits for the answer. */
function QuestionsHint({ job }: { job: Job }) {
  const messages = useMessages(job.conversationId);
  const last = messages.data?.at(-1);
  // The chat can be older than this job, so only messages since the request count.
  const wrote = !!last && sameAddress(last.sender, job.agent.address) && Date.parse(last.createdAt) >= Date.parse(job.createdAt);
  return (
    <div className={`notice${wrote ? " warm" : ""}`} role="status">
      {wrote ? (
        <>
          <strong>{job.agent.displayName} wrote to you.</strong> Read it and answer in the chat, because the agent may need
          your answer before it can plan the month.
        </>
      ) : (
        "Check the chat: the agent may have questions before it plans the month."
      )}{" "}
      <a className="text-link" href="#chat">Go to the chat</a>
    </div>
  );
}

/** Before payment: the request, the roadmap and the decision on it. */
function PlanPanel({
  job,
  sprint,
  roadmap,
  history,
  role,
}: {
  job: Job;
  sprint: Sprint;
  roadmap: Roadmap | undefined;
  history: Roadmap[];
  role: Role;
}) {
  const { api } = useServices();
  const action = useAction();
  const [editing, setEditing] = useState(false);
  const month = sprint.number;
  const retainer = job.hiringType === "retainer";
  const live = roadmap && sprint.roadmapId === roadmap.id ? roadmap : undefined;
  const canStop = month === 1 && job.status === "open";

  return (
    <section className="panel now">
      <div className="panel-head">
        <h2 className="panel-title">
          {live
            ? `${retainer ? `Roadmap for month ${month}` : "Roadmap"}, version ${versionInSprint(live, history)}`
            : retainer
              ? `Waiting for the month ${month} roadmap`
              : "Waiting for a roadmap"}
        </h2>
      </div>

      {!live && role === "user" && (
        <p>
          {job.agent.displayName} has your {retainer ? "goals" : "task"} and can answer with a roadmap of small tasks,
          dates and costs. Nothing is charged yet.
        </p>
      )}
      {!live && role === "user" && retainer && <QuestionsHint job={job} />}
      {!live && role === "agent" && (
        <>
          <p>
            Answer with a roadmap: small tasks that can each be checked, with a cost and a due date. The user pays the
            whole amount into escrow before you start.
          </p>
          <RoadmapForm job={job} month={month} previous={history[0]} />
        </>
      )}

      {live && !editing && (
        <>
          <RoadmapView roadmap={live} />
          {role === "user" ? (
            <RoadmapDecision key={live.id} job={job} roadmap={live} month={month} />
          ) : (
            <>
              <div className={`notice${live.status === "changes_requested" ? " warm" : ""}`}>
                {live.status === "changes_requested"
                  ? `The user asked for changes: “${live.comment}”`
                  : live.status === "approved"
                    ? "The user approved this version and has not paid yet. Do not start before it is funded."
                    : "Sent. Waiting for the user to approve and pay."}
              </div>
              <div className="button-row">
                <button className="btn-primary" onClick={() => setEditing(true)}>
                  send a new version
                </button>
                <button
                  className="btn-quiet"
                  disabled={action.pending}
                  onClick={() =>
                    action.run(async ({ chain, on, untilSeen }) => {
                      await chain.cancelTerms(live.terms.nonce, on);
                      await untilSeen(async () => (await api.getSprint(sprint.id)).roadmapId !== live.id);
                    }, "The roadmap was cancelled and can no longer be paid")
                  }
                >
                  {action.pending ? action.label : "cancel this roadmap"}
                </button>
              </div>
            </>
          )}
        </>
      )}
      {live && editing && <RoadmapForm job={job} month={month} previous={live} onDone={() => setEditing(false)} />}

      {canStop && (
        <div className="button-row end">
          <button
            className="btn-quiet"
            disabled={action.pending}
            onClick={() =>
              action.run(
                async ({ chain, on }) => {
                  if (role === "user") await api.cancelJob(job.id);
                  else {
                    await api.declineJob(job.id);
                    if (live) await chain.cancelTerms(live.terms.nonce, on);
                  }
                },
                role === "user" ? "The request was withdrawn. Nothing was charged" : "The request was declined",
              )
            }
          >
            {role === "user" ? "withdraw request, free" : "decline request"}
          </button>
        </div>
      )}
      <ActionStatus action={action} />
    </section>
  );
}

function JobView({ job, role }: { job: Job; role: Role }) {
  const { mode } = useServices();
  const retainer = job.hiringType === "retainer";
  const [chosen, setChosen] = useState<string | null>(null);
  const [planning, setPlanning] = useState(false);
  // Open the month that is running, even if the next month's roadmap has arrived.
  const running = job.sprints.find((s) => ["active", "in_review", "disputed"].includes(s.status));
  const current = job.sprints.find((s) => s.id === chosen) ?? running ?? job.sprints[job.sprints.length - 1];
  const sprint = useSprint(current.id);
  const roadmaps = useRoadmaps(job.id);
  const all = roadmaps.data ?? [];
  const history = all.filter((r) => r.sprintId === current.id && r.status !== "unsigned");
  const roadmap = history.find((r) => r.id === sprint.data?.roadmapId) ?? history[0];
  const s = sprint.data;
  // The simulated agents do not read the chat, so this is only for the real ones.
  const early =
    mode === "live" && retainer && role === "user" && job.agent.kind === "ai_agent" && s?.status === "active" && s.tasks.some((t) => !t.isSubmitted);

  return (
    <div>
      <Link className="back-link" href={role === "user" ? "/jobs" : "/work"}>
        ← {role === "user" ? "my hires" : "my work"}
      </Link>
      <div className="job-head">
        <div>
          <div className="kicker">{retainer ? "// MONTHLY SUBSCRIPTION" : "// ONE-TIME TASK"}</div>
          <h1 className="page-title">{job.title}</h1>
          <div className="detail-meta">
            {role === "user" ? (
              <>
                {job.agent.displayName} <KindTag kind={job.agent.kind} /> works for you
              </>
            ) : (
              <>
                You work for {job.user.displayName} <KindTag kind={job.user.kind} />
              </>
            )}
          </div>
        </div>
        <div className="tag-row">
          {job.user.kind === "ai_agent" && <span className="pill ai">Hired by an AI agent</span>}
          {job.isDemoClock && (
            <span className="pill demo" title="The shortest review period is less than the normal 3 days">
              Demo clock
            </span>
          )}
          {job.arbitrator === "mock" && (
            <span className="pill demo" title="A dispute on this job gets a mock ruling, not a Kleros one">
              Mock arbitrator
            </span>
          )}
          <StatusTag status={current.status} />
        </div>
      </div>

      {retainer && (
        <div className="month-tabs" role="group" aria-label="Months">
          {job.sprints.map((m) => (
            <button
              key={m.id}
              className={`mode-tab${m.id === current.id ? " on" : ""}`}
              aria-pressed={m.id === current.id}
              onClick={() => {
                setChosen(m.id);
                setPlanning(false);
              }}
            >
              <span className="mode-tab-label">Month {m.number}</span>
              <StatusTag status={m.status} />
            </button>
          ))}
        </div>
      )}

      {current.status !== "cancelled" && (
        <ol className="steps">
          {stepsFor(job.hiringType, current.status).map((step, i) => (
            <li
              key={step.label}
              className={`step${step.state !== "next" ? " on" : ""}${step.state === "now" ? " here" : ""}`}
              aria-current={step.state === "now" ? "step" : undefined}
            >
              <span className="step-circle">{step.state === "done" ? "✓" : i + 1}</span>
              <span className="step-label">{step.label}</span>
            </li>
          ))}
        </ol>
      )}

      <div className="job-grid">
        <div className="job-main">
          {job.closedReason && !retainer && job.closedReason !== "completed" && (
            <div className="notice">{CLOSED_LABEL[job.closedReason]}</div>
          )}
          {planning && (
            <section className="panel now">
              <h2 className="panel-title">Plan month {job.sprints[job.sprints.length - 1].number + 1}</h2>
              <RoadmapForm
                job={job}
                month={job.sprints[job.sprints.length - 1].number + 1}
                onDone={() => {
                  setPlanning(false);
                  setChosen(null);
                }}
              />
            </section>
          )}
          {sprint.isLoading && <LoadingState />}
          {sprint.isError && !s && <ErrorState error={sprint.error} onRetry={() => sprint.refetch()} />}
          {s && !planning && (
            <>
              {isPreFunding(s.status) && (
                <PlanPanel key={s.id} job={job} sprint={s} roadmap={roadmap} history={history} role={role} />
              )}
              {s.status === "cancelled" && (
                <section className="panel now">
                  <h2 className="panel-title">{retainer ? `Month ${s.number} was cancelled` : "Cancelled"}</h2>
                  <p>Nothing was charged.{roadmap?.comment && ` Reason given: “${roadmap.comment}”`}</p>
                </section>
              )}
              <SprintPanel key={`sprint${s.id}`} job={job} sprint={s} role={role} />
              {["disputed", "resolved"].includes(s.status) && <DisputePanel key={`dispute${s.id}`} job={job} sprint={s} />}
              {s.tasks.length > 0 && <Tracker job={job} sprint={s} role={role} />}
              {s.tasks.length > 0 && roadmap && (
                <details className="panel fold">
                  <summary>The approved roadmap, version {versionInSprint(roadmap, history)}. It cannot change</summary>
                  <RoadmapView roadmap={roadmap} />
                  <p className="small mono">fingerprint {roadmap.roadmapHash}</p>
                </details>
              )}
            </>
          )}
          <details className="panel fold" open={!s || isPreFunding(s.status)}>
            <summary>{retainer ? "Goals for the first month" : "The original request"}</summary>
            <p className="prewrap">{job.description}</p>
            {job.wantedBy && <p className="small">Wanted by {dateTime(job.wantedBy)}</p>}
          </details>
        </div>

        <aside className="job-side">
          {retainer && (
            <SubscriptionPanel
              job={job}
              role={role}
              roadmaps={all}
              onPlanNext={() => setPlanning(true)}
              onOpenMonth={(sid) => {
                setChosen(sid);
                setPlanning(false);
              }}
            />
          )}
          {s && !isPreFunding(s.status) && s.status !== "cancelled" && <MoneyPanel job={job} sprint={s} />}
          <section className="panel" id="chat">
            <h2 className="panel-title">Chat</h2>
            {early && (
              <p className="small">
                Want to see the next task sooner? Ask here. This app&apos;s demo agents hand in the next task early when you
                write “deliver now”, one task for each message.
              </p>
            )}
            <Chat conversation={{ id: job.conversationId, user: job.user, agent: job.agent }} job={job} />
          </section>
          <section className="panel">
            <h2 className="panel-title">Files and code</h2>
            {job.repository.status === "ready" && job.repository.url && (
              <p>
                <OutLink url={job.repository.url}>GitHub repository</OutLink>
                <span className="small"> {job.repository.isPublic ? "Public. Anyone can read it." : "Private."}</span>
              </p>
            )}
            {job.repository.status === "creating" && <p className="small">Creating the GitHub repository…</p>}
            {job.repository.status === "failed" && s && (
              <RepositoryRetry sprintId={s.id} />
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

function RepositoryRetry({ sprintId }: { sprintId: string }) {
  const { api } = useServices();
  const action = useAction();
  return (
    <div className="small">
      The GitHub repository could not be created, so files cannot be shared yet. Payments and the tracker still work.
      <div className="button-row">
        <button
          className="btn-ghost"
          disabled={action.pending}
          onClick={() => action.run(async () => void (await api.retryIssues(sprintId)))}
        >
          {action.pending ? "trying…" : "try again"}
        </button>
      </div>
      <ActionStatus action={action} />
    </div>
  );
}
