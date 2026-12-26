"use client";

import { useState } from "react";
import { ActionStatus, Field, OutLink } from "@/components/ui";
import type { Evidence, Job, Sprint, Task } from "@/lib/api/types";
import { dateTime, money, sameAddress, shortAddress, shortTime } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { EVIDENCE_LABEL, TASK_LABEL, taskLabel, type Role } from "@/lib/rules";
import { useServices } from "@/lib/services";
import { EvidenceModal } from "./EvidenceModal";

const nameOf = (job: Job, address: string) =>
  sameAddress(address, job.user.address)
    ? job.user.displayName
    : sameAddress(address, job.agent.address)
      ? job.agent.displayName
      : shortAddress(address);

function EvidenceView({ evidence }: { evidence: Evidence }) {
  const c = evidence.content;
  return (
    <div>
      {c.type === "pull_request" && (
        <>
          <div>
            <OutLink url={c.pullRequestUrl}>Pull request</OutLink>
          </div>
          <div className="small mono">commit {c.commit.slice(0, 12)}</div>
          <pre className="output">{c.testResult}</pre>
        </>
      )}
      {c.type === "link" && <OutLink url={c.url}>Open the result</OutLink>}
      {c.type === "file" && <div>A file in the job&apos;s repository</div>}
      {c.note && <div className="small prewrap">{c.note}</div>}
      <div className="small">
        {evidence.isSubmitted ? "Submitted onchain" : "Saved, but not submitted onchain yet"} · {shortTime(evidence.createdAt)}
      </div>
    </div>
  );
}

function TaskRow({ job, sprint, task, role }: { job: Job; sprint: Sprint; task: Task; role: Role }) {
  const { api } = useServices();
  const action = useAction();
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [rework, setRework] = useState<string | null>(null);
  const running = sprint.status === "active";
  const canChange = running || sprint.status === "in_review";
  const label = taskLabel(sprint, task);
  const statusChanges = task.history.filter((h) => h.change === "status");
  const last = statusChanges.at(-1);
  const wasSentBack = task.isSubmitted && task.status === "in_progress";
  const expanded = open || (role === "user" && task.status === "in_review");

  return (
    <li className="task">
      <div className="task-head">
        <span className={`task-status ${label === TASK_LABEL[task.status] ? task.status : label === "Paid" ? "done" : ""}`}>{label}</span>
        <button className="task-name" onClick={() => setOpen(!open)} aria-expanded={expanded}>
          {task.title}
        </button>
        {task.isOverdue && canChange && <span className="pill bad">Overdue</span>}
        <span className="task-cost">{money(task.cost)}</span>
      </div>
      <div className="task-meta">
        <span>due {shortTime(task.dueDate)}</span>
        <label>
          assigned to{" "}
          <select
            className="inline-select"
            value={sameAddress(task.assignee, job.user.address) ? job.user.address : job.agent.address}
            disabled={action.pending || !canChange}
            onChange={(e) => {
              const assignee = e.target.value;
              void action.run(async () => void (await api.updateTask(task.id, { assignee })));
            }}
          >
            <option value={job.agent.address}>{job.agent.displayName}</option>
            <option value={job.user.address}>{job.user.displayName}</option>
          </select>
        </label>
        <span>{last ? `last change ${shortTime(last.at)}` : "not started"}</span>
        {task.issueUrl && <OutLink url={task.issueUrl}>GitHub issue</OutLink>}
      </div>

      {expanded && (
        <div className="task-body">
          <div className="compare">
            <div>
              <div className="section-label">ACCEPTED WHEN</div>
              <div className="prewrap">{task.acceptanceCriterion}</div>
            </div>
            <div>
              <div className="section-label">EVIDENCE · {EVIDENCE_LABEL[task.evidenceType].toUpperCase()}</div>
              {task.evidence ? <EvidenceView evidence={task.evidence} /> : <div className="small">Nothing yet.</div>}
            </div>
          </div>
          {task.history.length > 0 && (
            <details className="history">
              <summary>History, cannot be edited</summary>
              <ul>
                {task.history.map((h, i) => (
                  <li key={i}>
                    {dateTime(h.at)} · {nameOf(job, h.by)}{" "}
                    {h.change === "status"
                      ? `moved it to ${TASK_LABEL[h.to as Task["status"]] ?? h.to}`
                      : `assigned it to ${nameOf(job, h.to)}`}
                    {h.comment && <>: “{h.comment}”</>}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      {wasSentBack && canChange && (
        <div className="notice">
          {role === "user" ? "You asked for rework." : `Rework requested: “${last?.comment ?? ""}”.`} This task still
          counts as submitted.{" "}
          {role === "user" && "If it is not fixed, you can raise a dispute during the review period."}
        </div>
      )}

      {rework !== null && (
        <div className="form-stack">
          <Field label="WHAT NEEDS FIXING?">
            <textarea className="input" rows={2} maxLength={5000} value={rework} onChange={(e) => setRework(e.target.value)} />
          </Field>
          <div className="small">
            The task still counts as submitted. If the agent does not fix it, you can raise a dispute in the review
            period.
          </div>
        </div>
      )}
      <div className="button-row">
        {role === "agent" && running && task.status === "todo" && (
          <button
            className="btn-ghost"
            disabled={action.pending}
            onClick={() => action.run(async () => void (await api.updateTask(task.id, { status: "in_progress" })))}
          >
            start task
          </button>
        )}
        {role === "agent" && running && task.status !== "done" && (
          <button className={task.status === "in_progress" ? "btn-primary" : "btn-ghost"} onClick={() => setSubmitting(true)}>
            {task.isSubmitted ? "replace evidence" : "submit with evidence"}
          </button>
        )}
        {role === "user" && task.status === "in_review" && rework === null && running && (
          <>
            <button
              className="btn-ghost"
              disabled={action.pending}
              onClick={() =>
                action.run(async () => void (await api.updateTask(task.id, { status: "done" })), "Marked done. Nothing was paid yet")
              }
            >
              mark task done, without paying yet
            </button>
            <button className="btn-quiet" onClick={() => setRework("")}>
              ask for rework
            </button>
          </>
        )}
        {rework !== null && (
          <>
            <button
              className="btn-primary"
              disabled={action.pending || !rework.trim()}
              onClick={async () => {
                if (await action.run(async () => void (await api.requestRework(task.id, rework.trim())), "Sent back to the agent"))
                  setRework(null);
              }}
            >
              send back
            </button>
            <button className="btn-ghost" onClick={() => setRework(null)}>
              back
            </button>
          </>
        )}
      </div>
      <ActionStatus action={action} />
      {submitting && <EvidenceModal job={job} sprint={sprint} task={task} onClose={() => setSubmitting(false)} />}
    </li>
  );
}

export function Tracker({ job, sprint, role }: { job: Job; sprint: Sprint; role: Role }) {
  const { api } = useServices();
  const retry = useAction();
  const labels = sprint.tasks.map((t) => taskLabel(sprint, t));
  const shown = sprint.status === "active" ? Object.values(TASK_LABEL) : [...new Set(labels)];
  return (
    <section className="panel" id="tasks">
      <div className="panel-head">
        <h2 className="panel-title">Task tracker</h2>
        <span className="small">
          {shown.map((s) => `${labels.filter((l) => l === s).length} ${s.toLowerCase()}`).join(" · ")}
        </span>
      </div>
      {sprint.issuesStatus === "creating" && <div className="small">Creating the GitHub issues…</div>}
      {sprint.issuesStatus === "failed" && (
        <div className="notice warm">
          Some GitHub issues could not be created. The payment is safe in escrow, and this tracker works without them.{" "}
          <button
            className="btn-ghost"
            disabled={retry.pending}
            onClick={() => retry.run(async () => void (await api.retryIssues(sprint.id)))}
          >
            {retry.pending ? "trying…" : "try again"}
          </button>
          <ActionStatus action={retry} />
        </div>
      )}
      <ul className="tasks">
        {sprint.tasks.map((t) => (
          <TaskRow key={t.id} job={job} sprint={sprint} task={t} role={role} />
        ))}
      </ul>
      {["active", "in_review"].includes(sprint.status) && (
        <p className="small">
          {sprint.status === "active"
            ? "Marking a task done or merging its pull request never releases money. The payment comes once, after all the work."
            : role === "user"
              ? "To finish the job and pay, use “mark as done and pay” at the top of this page."
              : "You are paid for all submitted tasks at once."}
        </p>
      )}
    </section>
  );
}
