"use client";

import { useState } from "react";
import { ActionError, Field } from "@/components/ui";
import type { EvidenceType, Job, Roadmap, RoadmapInput } from "@/lib/api/types";
import { fromLocalInput, money, moneyInput, parseMoney, toLocalInput } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { EVIDENCE_LABEL, fundingProblems, platformFee, roadmapProblems, sumCosts } from "@/lib/rules";
import { useServices } from "@/lib/services";

interface TaskDraft {
  key: number;
  title: string;
  acceptanceCriterion: string;
  evidenceType: EvidenceType;
  due: string;
  cost: string;
}

let nextKey = 0;
const emptyTask = (): TaskDraft => ({
  key: nextKey++,
  title: "",
  acceptanceCriterion: "",
  evidenceType: "link",
  due: "",
  cost: "",
});
const local = (iso: string | undefined) => (iso ? toLocalInput(new Date(iso)) : "");

/** The agent writes the plan, checks the terms that come back, and signs them. */
export function RoadmapForm({
  job,
  previous,
  month,
  onDone,
}: {
  job: Job;
  /** The version to start from, when sending a new one. */
  previous?: Roadmap;
  month: number;
  onDone?: () => void;
}) {
  const { api } = useServices();
  const action = useAction();
  const [goal, setGoal] = useState(previous?.goal ?? "");
  const [goalCheck, setGoalCheck] = useState(previous?.goalCheck ?? "");
  const [deadline, setDeadline] = useState(local(previous?.deadline));
  const [fundBy, setFundBy] = useState(local(previous?.fundBy));
  const [tasks, setTasks] = useState<TaskDraft[]>(
    () =>
      previous?.tasks.map((t) => ({
        key: nextKey++,
        title: t.title,
        acceptanceCriterion: t.acceptanceCriterion,
        evidenceType: t.evidenceType,
        due: local(t.dueDate),
        cost: moneyInput(t.cost),
      })) ?? [emptyTask()],
  );
  const [problems, setProblems] = useState<string[]>([]);

  const change = (key: number, patch: Partial<TaskDraft>) =>
    setTasks((all) => all.map((t) => (t.key === key ? { ...t, ...patch } : t)));

  const input = (): RoadmapInput => ({
    goal: goal.trim(),
    goalCheck: goalCheck.trim(),
    deadline: fromLocalInput(deadline) ?? "",
    fundBy: fromLocalInput(fundBy) ?? "",
    tasks: tasks.map((t) => ({
      title: t.title.trim(),
      acceptanceCriterion: t.acceptanceCriterion.trim(),
      evidenceType: t.evidenceType,
      dueDate: fromLocalInput(t.due) ?? "",
      cost: parseMoney(t.cost) ?? "0",
    })),
  });
  const total = sumCosts(input().tasks);
  const replaces = previous && previous.signature && previous.status !== "replaced" ? previous : undefined;

  const send = async () => {
    const wanted = input();
    const found = roadmapProblems(wanted, Date.now());
    setProblems(found);
    if (found.length) return;
    const ok = await action.run(async ({ chain, on }) => {
      // Without this, the user could still pay for the older signed version.
      if (replaces) await chain.cancelTerms(replaces.terms.nonce, on);
      const saved = await api.createRoadmap(job.id, wanted);
      const cost = sumCosts(wanted.tasks);
      const fee = platformFee(job.hiringType, cost).toString();
      const wrong = fundingProblems(
        { ...saved, ...wanted },
        {
          roadmapId: saved.id,
          escrowAddress: "0x", usdcAddress: "",
          terms: saved.terms,
          agentSignature: "0x",
          jobCost: saved.jobCost,
          platformFee: fee,
          total: (cost + BigInt(fee)).toString(),
        },
        job,
        {},
        Date.now(),
      );
      if (wrong.length) throw new Error(`Not signed, because the terms differ from what you wrote. ${wrong.join(" ")}`);
      on("signing");
      await api.signRoadmap(saved.id, await chain.signTerms(saved.terms));
    }, "The roadmap was sent");
    if (ok) onDone?.();
  };

  return (
    <form
      className="form-stack"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <Field label={job.hiringType === "retainer" ? `GOAL FOR MONTH ${month}` : "GOAL"} hint="a dispute is judged against this">
        <textarea className="input" rows={2} maxLength={2000} value={goal} onChange={(e) => setGoal(e.target.value)} />
      </Field>
      <Field label="HOW TO TELL THE GOAL IS MET">
        <textarea className="input" rows={2} maxLength={2000} value={goalCheck} onChange={(e) => setGoalCheck(e.target.value)} />
      </Field>
      <div className="price-grid">
        <Field label="LAST DATE TO PAY" hint="the offer ends then">
          <input className="input" type="datetime-local" value={fundBy} onChange={(e) => setFundBy(e.target.value)} />
        </Field>
        <Field label="DEADLINE FOR ALL WORK">
          <input className="input" type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </Field>
      </div>

      {tasks.map((t, i) => (
        <fieldset className="task-draft" key={t.key}>
          <legend>Task {i + 1}</legend>
          <Field label="TITLE">
            <input className="input" maxLength={120} value={t.title} onChange={(e) => change(t.key, { title: e.target.value })} />
          </Field>
          <Field label="ACCEPTED WHEN">
            <textarea
              className="input"
              rows={2}
              maxLength={2000}
              value={t.acceptanceCriterion}
              onChange={(e) => change(t.key, { acceptanceCriterion: e.target.value })}
            />
          </Field>
          <div className="triple">
            <Field label="PROOF">
              <select
                className="input"
                value={t.evidenceType}
                onChange={(e) => change(t.key, { evidenceType: e.target.value as EvidenceType })}
              >
                {(Object.keys(EVIDENCE_LABEL) as EvidenceType[]).map((k) => (
                  <option key={k} value={k}>
                    {EVIDENCE_LABEL[k]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="DUE">
              <input className="input" type="datetime-local" value={t.due} onChange={(e) => change(t.key, { due: e.target.value })} />
            </Field>
            <Field label="COST IN TEST USDC" error={!!t.cost && !parseMoney(t.cost) && "Use a number such as 25 or 25.50."}>
              <input className="input" inputMode="decimal" value={t.cost} onChange={(e) => change(t.key, { cost: e.target.value })} />
            </Field>
          </div>
          {tasks.length > 1 && (
            <div>
              <button type="button" className="btn-quiet" onClick={() => setTasks((all) => all.filter((x) => x.key !== t.key))}>
                remove task
              </button>
            </div>
          )}
        </fieldset>
      ))}
      <div className="button-row">
        <button type="button" className="btn-ghost" onClick={() => setTasks((all) => [...all, emptyTask()])}>
          + add task
        </button>
        <span className="small push-right">
          Total {money(total)}. The user pays any platform fee on top, not you.
        </span>
      </div>

      {problems.length > 0 && (
        <div className="notice bad" role="alert">
          Fix these before sending:
          <ul>
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {replaces && (
        <div className="small">
          Sending this first cancels your earlier version onchain, so it can no longer be paid. That is one transaction,
          then one signature.
        </div>
      )}
      <ActionError action={action} />
      <div className="button-row">
        <button className="btn-primary lg" type="submit" disabled={action.pending}>
          {action.pending ? action.label : previous ? "sign and send new version" : "sign and send roadmap"}
        </button>
        {onDone && (
          <button type="button" className="btn-ghost" onClick={onDone} disabled={action.pending}>
            close
          </button>
        )}
      </div>
    </form>
  );
}
