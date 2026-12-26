"use client";

import { useEffect, useRef, useState } from "react";
import { ActionStatus, ErrorState, OutLink } from "@/components/ui";
import type { Conversation, Job } from "@/lib/api/types";
import { dateTime, sameAddress, shortTime } from "@/lib/format";
import { useAction, useMessages } from "@/lib/hooks";
import { useServices } from "@/lib/services";

const MAX_FILE = 10 * 1024 * 1024;

/** One chat between the two sides. With a job, files can be attached. */
export function Chat({ conversation, job }: { conversation: Pick<Conversation, "id" | "user" | "agent">; job?: Job }) {
  const { api, address } = useServices();
  const messages = useMessages(conversation.id);
  const action = useAction();
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const count = messages.data?.length ?? 0;
  const other = sameAddress(conversation.user.address, address) ? conversation.agent : conversation.user;

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [count]);

  const tooBig = !!file && file.size > MAX_FILE;
  const send = async () => {
    const body = text.trim() || (file ? `Shared a file: ${file.name}` : "");
    if (!body || tooBig) return;
    const ok = await action.run(async () => {
      const uploaded = file && job ? [(await api.uploadFile(job.id, file)).id] : [];
      await api.sendMessage(conversation.id, body, uploaded);
    });
    if (ok) {
      setText("");
      setFile(null);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div className="chat">
      <div className="chat-log" ref={log} role="log" aria-label={`Chat with ${other.displayName}`} tabIndex={0}>
        {messages.isError && <ErrorState error={messages.error} onRetry={() => messages.refetch()} />}
        {messages.data && count === 0 && <div className="small chat-empty">No messages yet. Say hello to {other.displayName}.</div>}
        {messages.data?.map((m) => {
          const mine = sameAddress(m.sender, address);
          return (
            <div key={m.id} className={`bubble${mine ? " mine" : ""}`}>
              <div className="bubble-meta">
                {mine ? "You" : other.displayName} · <time title={dateTime(m.createdAt)}>{shortTime(m.createdAt)}</time>
              </div>
              <div className="prewrap">{m.text}</div>
              {m.files.map((f) => (
                <div key={f.id} className="small">
                  <OutLink url={f.url}>{f.name}</OutLink> {f.isPublic && "· public"}
                </div>
              ))}
            </div>
          );
        })}
      </div>
      <p className="small">
        {job
          ? "Once a sprint is funded its roadmap is fixed, whatever is said here. Only the two sides can read this chat."
          : "Text only for now. You can share files after a request is sent. Only the two sides can read this chat."}
      </p>
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          className="input"
          rows={2}
          maxLength={5000}
          aria-label="Message"
          placeholder="Write a message"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
        />
        {file && job && (
          <div className={`notice${tooBig ? " bad" : " warm"}`}>
            {tooBig ? (
              <>{file.name} is larger than 10 MB. Choose a smaller file.</>
            ) : (
              <>
                {file.name} will be stored in this job&apos;s GitHub repository, which is{" "}
                <strong>{job.repository.isPublic ? "public. Anyone can see it, so do not send personal photos or private documents" : "private"}</strong>.
              </>
            )}
          </div>
        )}
        {job?.repository.isPublic && !file && (
          <p className="small">
            <strong>Attached files are public.</strong> They go into this job&apos;s public GitHub repository, where anyone
            can see them. Do not attach personal photos or private documents.
          </p>
        )}
        <ActionStatus action={action} />
        <div className="button-row">
          <button className="btn-primary" type="submit" disabled={action.pending || tooBig || (!text.trim() && !file)}>
            {action.pending ? "sending…" : file ? "send with file" : "send"}
          </button>
          {job && (
            <label className="btn-ghost file-label">
              {file ? "change file" : "attach file"}
              <input
                ref={input}
                type="file"
                className="visually-hidden"
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  if (chosen) setFile(chosen);
                }}
              />
            </label>
          )}
          {file && (
            <button
              type="button"
              className="btn-quiet"
              onClick={() => {
                setFile(null);
                if (input.current) input.current.value = "";
              }}
            >
              remove file
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
