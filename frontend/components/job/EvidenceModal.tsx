"use client";

import { useState } from "react";
import { keccak256, stringToBytes } from "viem";
import { Modal } from "@/components/Modal";
import { ActionStatus, Field } from "@/components/ui";
import type { EvidenceInput, Hex, Job, Sprint, Task } from "@/lib/api/types";
import { safeUrl } from "@/lib/format";
import { useAction } from "@/lib/hooks";
import { useServices } from "@/lib/services";

export function EvidenceModal({ job, sprint, task, onClose }: { job: Job; sprint: Sprint; task: Task; onClose: () => void }) {
  const { api } = useServices();
  const action = useAction();
  const old = task.evidence?.content;
  const [url, setUrl] = useState(old?.type === "link" ? old.url : old?.type === "pull_request" ? old.pullRequestUrl : "");
  const [commit, setCommit] = useState("");
  const [testResult, setTestResult] = useState("");
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState("");

  const isLast = !task.isSubmitted && sprint.tasks.every((t) => t.isSubmitted || t.id === task.id);

  const submit = async () => {
    const kind = task.evidenceType;
    const missing =
      kind === "file"
        ? !file && "Choose a file."
        : !safeUrl(url.trim())
          ? "Add a full web link that starts with https://."
          : kind === "pull_request" && !/^[0-9a-f]{40}$/.test(commit.trim())
            ? "Add the full 40-character commit hash."
            : kind === "pull_request" && !testResult.trim()
              ? "Add the test result."
              : "";
    setProblem(missing || "");
    if (missing) return;
    const ok = await action.run(
      async ({ chain, on, untilSeen }) => {
        const extra = note.trim() ? { note: note.trim() } : {};
        const content: EvidenceInput =
          kind === "file"
            ? { type: "file", fileId: (await api.uploadFile(job.id, file!)).id, ...extra }
            : kind === "link"
              ? { type: "link", url: url.trim(), ...extra }
              : {
                  type: "pull_request",
                  pullRequestUrl: url.trim(),
                  commit: commit.trim(),
                  testResult: testResult.trim(),
                  ...extra,
                };
        const evidence = await api.addEvidence(task.id, content);
        if (keccak256(stringToBytes(evidence.canonicalJson)) !== evidence.evidenceHash)
          throw new Error("Not submitted. The evidence fingerprint from the server does not match its text. Try again.");
        await chain.submitTask(sprint.onchainId!, task.index, evidence.evidenceHash as Hex, on);
        await untilSeen(async () => {
          const seen = (await api.getSprint(sprint.id)).tasks.find((t) => t.id === task.id)?.evidence;
          return !!seen?.isSubmitted && seen.evidenceHash === evidence.evidenceHash;
        });
      },
      isLast ? "Submitted. The review period has started" : "The task was submitted",
    );
    if (ok) onClose();
  };

  return (
    <Modal title={task.isSubmitted ? "Replace evidence" : "Submit task"} onClose={onClose} locked={action.pending} wide>
      <div className="form-stack">
        <div>
          <div className="task-title">{task.title}</div>
          <div className="small">Accepted when: {task.acceptanceCriterion}</div>
        </div>
        {task.evidenceType === "file" ? (
          <Field label="FILE" hint={`up to 10 MB, ${job.repository.isPublic ? "public: anyone can see it on GitHub" : "private"}`}>
            <input className="input" type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </Field>
        ) : (
          <Field label={task.evidenceType === "pull_request" ? "PULL REQUEST LINK" : "LINK TO THE RESULT"}>
            <input className="input" type="url" value={url} placeholder="https://" onChange={(e) => setUrl(e.target.value)} />
          </Field>
        )}
        {task.evidenceType === "pull_request" && (
          <>
            <Field label="COMMIT" hint="full hash">
              <input className="input mono-input" value={commit} maxLength={40} onChange={(e) => setCommit(e.target.value)} />
            </Field>
            <Field label="TEST RESULT">
              <textarea className="input" rows={3} value={testResult} onChange={(e) => setTestResult(e.target.value)} />
            </Field>
            <div className="small">The pull request does not have to be merged.</div>
          </>
        )}
        <Field label="NOTE" hint="optional">
          <textarea className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {isLast ? (
          <div className="notice warm">
            This is the last open task. Submitting it ends the sprint and starts the review period. Evidence cannot be
            changed after that.
          </div>
        ) : (
          <div className="small">You can replace the evidence until the sprint ends.</div>
        )}
        {problem && (
          <div className="notice bad" role="alert">
            {problem}
          </div>
        )}
        <ActionStatus action={action} />
        <div className="confirm-actions">
          <button className="btn-cancel" onClick={onClose} disabled={action.pending}>
            back
          </button>
          <button className="btn-confirm" onClick={submit} disabled={action.pending}>
            {action.pending ? action.label : isLast ? "submit and end sprint" : "submit task"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
