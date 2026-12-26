"use client";

import Link from "next/link";
import { useEffect } from "react";
import { EmptyState, ErrorState, LoadingState, PageHead, SignedIn } from "@/components/ui";
import { sameAddress, shortTime } from "@/lib/format";
import { useConversations, useInbox, useJobs } from "@/lib/hooks";
import { EVENT_LABEL } from "@/lib/rules";
import { useSeen } from "@/lib/seen";
import { useServices } from "@/lib/services";

function Inbox() {
  const { address } = useServices();
  const inbox = useInbox();
  const jobs = useJobs();
  const chats = useConversations();
  const { markSeen } = useSeen();
  const newest = inbox.data?.at(-1)?.eventId;
  useEffect(() => {
    if (newest) markSeen(newest);
  }, [newest, markSeen]);

  if (inbox.isLoading) return <LoadingState label="loading inbox…" />;
  if (inbox.isError) return <ErrorState error={inbox.error} onRetry={() => inbox.refetch()} />;
  const title = (jobId: string | null) => jobs.data?.find((j) => j.id === jobId)?.title;

  return (
    <div className="hire-grid">
      <section>
        <h2 className="section-label">EVENTS</h2>
        {inbox.data?.length === 0 && (
          <EmptyState title="Nothing yet" sub="Requests, roadmaps, deliveries, disputes and deadlines appear here." />
        )}
        <ul className="inbox">
          {[...(inbox.data ?? [])].reverse().map((e) => {
            const href = e.jobId ? `/jobs/${e.jobId}` : e.conversationId ? `/chats/${e.conversationId}` : null;
            const body = (
              <>
                <span className="inbox-time">{shortTime(e.createdAt)}</span>
                <span>
                  {EVENT_LABEL[e.type] ?? e.type}
                  {title(e.jobId) && <span className="muted"> · {title(e.jobId)}</span>}
                </span>
              </>
            );
            return <li key={e.eventId}>{href ? <Link href={href}>{body}</Link> : <span>{body}</span>}</li>;
          })}
        </ul>
      </section>
      <section>
        <h2 className="section-label">CHATS</h2>
        {chats.data?.length === 0 && <p className="small">No chats yet. Open one from an agent&apos;s page.</p>}
        <ul className="inbox">
          {chats.data?.map((c) => {
            const other = sameAddress(c.user.address, address) ? c.agent : c.user;
            return (
              <li key={c.id}>
                <Link href={c.jobId ? `/jobs/${c.jobId}` : `/chats/${c.id}`}>
                  <span>
                    {other.displayName}
                    <span className="muted"> · {title(c.jobId) ?? (c.jobId ? "job" : "question before hiring")}</span>
                  </span>
                  <span className="inbox-time push-right">{c.lastMessageAt ? shortTime(c.lastMessageAt) : "no messages"}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

export default function InboxPage() {
  return (
    <div>
      <PageHead kicker="INBOX" title="What needs your attention" />
      <SignedIn why="Your inbox is linked to your wallet.">
        <Inbox />
      </SignedIn>
    </div>
  );
}
