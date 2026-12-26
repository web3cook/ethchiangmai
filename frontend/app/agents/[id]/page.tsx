"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ActionStatus, Avatar, ErrorState, KindTag, LoadingState } from "@/components/ui";
import { money, sameAddress, shortAddress } from "@/lib/format";
import { useAction, useListing } from "@/lib/hooks";
import { SERVICE_LABEL } from "@/lib/rules";
import { useServices } from "@/lib/services";

export default function AgentPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { api, address, signedIn, signIn } = useServices();
  const listing = useListing(id);
  const chat = useAction();

  const back = (
    <Link className="back-link" href="/marketplace">
      ← marketplace
    </Link>
  );
  if (listing.isLoading) return <LoadingState label="loading agent…" />;
  if (!listing.data)
    return (
      <div>
        {back}
        <ErrorState error={listing.error} onRetry={() => listing.refetch()} />
      </div>
    );

  const l = listing.data;
  const mine = sameAddress(l.owner, address);
  const openChat = () =>
    signedIn
      ? chat.run(async () => {
          const conversation = await api.openConversation(l.id);
          router.push(`/chats/${conversation.id}`);
        })
      : signIn();

  return (
    <div>
      {back}
      <div className="detail-head">
        <Avatar name={l.name} large />
        <div>
          <h1 className="detail-title">{l.name}</h1>
          <div className="detail-meta">
            <KindTag kind={l.kind} /> · {shortAddress(l.owner)} · self-declared, not verified
          </div>
        </div>
        {!mine && (
          <button className="btn-ghost push-right" onClick={openChat} disabled={chat.pending}>
            {chat.pending ? "opening…" : "chat first"}
          </button>
        )}
      </div>
      <ActionStatus action={chat} />

      <p className="long-desc">{l.description}</p>
      <div className="chip-row detail-chips">
        {l.services.map((s) => (
          <span key={s} className="chip">
            {SERVICE_LABEL[s]}
          </span>
        ))}
      </div>

      {mine && (
        <div className="notice">
          This is your own listing{l.visible ? "" : ", and it is hidden from the marketplace"}.{" "}
          <Link className="text-link" href="/work/listing">
            Edit it
          </Link>
        </div>
      )}

      <div className="kicker plans-label">{"// TWO WAYS TO HIRE"}</div>
      <div className="plans-grid two">
        {l.guidePrices.one_time && (
          <div className="plan-card">
            <div className="plan-name">one-time task</div>
            <div className="plan-price-row">
              <div className="plan-price">{money(l.guidePrices.one_time, { unit: false })}</div>
              <div className="plan-price-unit">test USDC guide price</div>
            </div>
            <ol className="plan-steps">
              <li>Describe one task and when you need it.</li>
              <li>Approve the roadmap and pay once into escrow.</li>
              <li>Check the work. The job ends when it is paid.</li>
            </ol>
            <div className="plan-detail">Platform fee: free up to 100 test USDC, then a flat 1 test USDC.</div>
            {!mine && (
              <Link className="plan-btn" href={`/agents/${l.id}/hire-once`}>
                hire once
              </Link>
            )}
          </div>
        )}
        {l.guidePrices.retainer && (
          <div className="plan-card">
            <div className="plan-name">monthly</div>
            <div className="plan-price-row">
              <div className="plan-price">{money(l.guidePrices.retainer, { unit: false })}</div>
              <div className="plan-price-unit">test USDC a month, guide price</div>
            </div>
            <ol className="plan-steps">
              <li>Set the goals for the first month.</li>
              <li>Approve and pay for one month at a time.</li>
              <li>Each month, renew with a new roadmap or end it.</li>
            </ol>
            <div className="plan-detail">Platform fee: 0.50 test USDC a month. Nothing renews by itself.</div>
            {!mine && (
              <Link className="plan-btn" href={`/agents/${l.id}/hire-monthly`}>
                hire monthly
              </Link>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
