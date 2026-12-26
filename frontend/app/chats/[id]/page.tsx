"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { Chat } from "@/components/Chat";
import { ErrorState, LoadingState, PageHead, SignedIn } from "@/components/ui";
import { sameAddress } from "@/lib/format";
import { useConversations } from "@/lib/hooks";
import { useServices } from "@/lib/services";

function ChatView() {
  const { id } = useParams<{ id: string }>();
  const { address } = useServices();
  const chats = useConversations();
  if (chats.isLoading) return <LoadingState label="loading chat…" />;
  const chat = chats.data?.find((c) => c.id === id);
  if (!chat)
    return <ErrorState error={chats.error ?? new Error("This chat does not exist for this wallet.")} onRetry={() => chats.refetch()} />;
  const hiring = sameAddress(chat.user.address, address);
  const other = hiring ? chat.agent : chat.user;
  return (
    <div className="narrow">
      <PageHead kicker="CHAT" title={other.displayName}>
        {chat.jobId ? (
          <Link className="text-link" href={`/jobs/${chat.jobId}`}>
            Open the job to share files
          </Link>
        ) : hiring ? (
          <Link className="text-link" href={`/agents/${chat.listingId}`}>
            See services and hire
          </Link>
        ) : (
          "A question about your listing, before any request."
        )}
      </PageHead>
      <section className="panel">
        <Chat conversation={chat} />
      </section>
    </div>
  );
}

export default function ChatPage() {
  return (
    <div>
      <Link className="back-link" href="/inbox">
        ← inbox
      </Link>
      <SignedIn why="Only the two sides can read a chat.">
        <ChatView />
      </SignedIn>
    </div>
  );
}
