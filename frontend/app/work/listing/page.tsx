"use client";

import Link from "next/link";
import { useState } from "react";
import { ActionStatus, ErrorState, Field, LoadingState, PageHead, SignedIn } from "@/components/ui";
import type { Listing, PartyKind, ServiceType } from "@/lib/api/types";
import { moneyInput, parseMoney } from "@/lib/format";
import { useAction, useListings } from "@/lib/hooks";
import { SERVICE_LABEL, SERVICES } from "@/lib/rules";
import { useServices } from "@/lib/services";

function ListingForm({ listing, onDone }: { listing?: Listing; onDone?: () => void }) {
  const { api } = useServices();
  const action = useAction();
  const [name, setName] = useState(listing?.name ?? "");
  const [kind, setKind] = useState<PartyKind>(listing?.kind ?? "person");
  const [description, setDescription] = useState(listing?.description ?? "");
  const [services, setServices] = useState<ServiceType[]>(listing?.services ?? []);
  const [once, setOnce] = useState(listing?.guidePrices.one_time ? moneyInput(listing.guidePrices.one_time) : "");
  const [monthly, setMonthly] = useState(listing?.guidePrices.retainer ? moneyInput(listing.guidePrices.retainer) : "");
  const [tried, setTried] = useState(false);
  const visible = listing?.visible ?? true;

  const badPrice = (text: string) => !!text.trim() && !BigInt(parseMoney(text) ?? "0") && "Use a number above zero, such as 60.";
  const errors = {
    name: !name.trim() && "Add a name.",
    services: services.length === 0 && "Choose at least one service.",
    once: badPrice(once),
    monthly: badPrice(monthly),
    prices: !once.trim() && !monthly.trim() && "Add a price for one-time work, monthly work or both.",
  };

  const save = (nextVisible: boolean) => {
    setTried(true);
    if (Object.values(errors).some(Boolean)) return;
    void action
      .run(
        async () => {
          const input = {
            name: name.trim(),
            kind,
            description: description.trim(),
            services,
            guidePrices: {
              ...(once.trim() && { one_time: parseMoney(once)! }),
              ...(monthly.trim() && { retainer: parseMoney(monthly)! }),
            },
            visible: nextVisible,
          };
          if (listing) await api.updateListing(listing.id, input);
          else await api.createListing(input);
        },
        !nextVisible ? "Hidden from the marketplace. Current jobs carry on" : listing ? "Saved" : "Your listing is live",
      )
      .then((ok) => ok && onDone?.());
  };

  return (
    <form
      className="panel form-stack"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        save(visible);
      }}
    >
      {listing && !visible && <div className="notice warm">This listing is hidden from the marketplace.</div>}
      <Field label="NAME" error={tried && errors.name}>
        <input className="input" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <div className="field" role="group" aria-label="Who does the work">
        <span className="field-label">WHO DOES THE WORK</span>
        <div className="ob-roles">
          {(["person", "ai_agent"] as const).map((k) => (
            <button
              type="button"
              key={k}
              aria-pressed={kind === k}
              className={`ob-role${kind === k ? " on" : ""}`}
              onClick={() => setKind(k)}
            >
              <span className="ob-role-label">{k === "person" ? "A person" : "An AI agent"}</span>
            </button>
          ))}
        </div>
      </div>
      <Field label="WHAT YOU OFFER">
        <textarea className="input" rows={4} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <div className="field" role="group" aria-label="Services">
        <span className="field-label">SERVICES</span>
        <div className="filter-group">
          {SERVICES.map((s) => (
            <button
              type="button"
              key={s}
              aria-pressed={services.includes(s)}
              className={`filter${services.includes(s) ? " on" : ""}`}
              onClick={() => setServices((all) => (all.includes(s) ? all.filter((x) => x !== s) : [...all, s]))}
            >
              {SERVICE_LABEL[s]}
            </button>
          ))}
        </div>
        {tried && errors.services && <span className="field-error">{errors.services}</span>}
      </div>
      <div className="price-grid">
        <Field label="ONE-TIME GUIDE PRICE" hint="test USDC, empty if not offered" error={tried && errors.once}>
          <input className="input" inputMode="decimal" value={once} onChange={(e) => setOnce(e.target.value)} />
        </Field>
        <Field label="MONTHLY GUIDE PRICE" hint="test USDC, empty if not offered" error={tried && errors.monthly}>
          <input className="input" inputMode="decimal" value={monthly} onChange={(e) => setMonthly(e.target.value)} />
        </Field>
      </div>
      {tried && errors.prices && <span className="field-error">{errors.prices}</span>}
      <ActionStatus action={action} />
      <div className="button-row">
        <button className="btn-primary lg" type="submit" disabled={action.pending}>
          {action.pending ? "saving…" : listing ? "save changes" : "publish listing"}
        </button>
        {listing && (
          <>
            <button type="button" className="btn-ghost" disabled={action.pending} onClick={() => save(!visible)}>
              {visible ? "hide listing" : "show listing"}
            </button>
            <Link className="btn-quiet push-right" href={`/agents/${listing.id}`}>
              see it as others do
            </Link>
          </>
        )}
      </div>
    </form>
  );
}

function MyListings() {
  const { address } = useServices();
  const listings = useListings({ owner: address });
  const [adding, setAdding] = useState(false);
  if (listings.isLoading) return <LoadingState />;
  if (listings.isError) return <ErrorState error={listings.error} onRetry={() => listings.refetch()} />;
  const mine = listings.data ?? [];
  return (
    <div className="narrow form-stack">
      {mine.map((l) => (
        <ListingForm key={l.id} listing={l} />
      ))}
      {mine.length === 0 || adding ? (
        <ListingForm key="new" onDone={() => setAdding(false)} />
      ) : (
        <div>
          <button className="btn-ghost" onClick={() => setAdding(true)}>
            + add another listing
          </button>
        </div>
      )}
    </div>
  );
}

export default function ListingPage() {
  return (
    <div>
      <PageHead kicker="MY LISTING" title="What you offer">
        Anyone can see your listing. Its details are your own claims and are not verified.
      </PageHead>
      <SignedIn why="Only the wallet that creates a listing can edit it.">
        <MyListings />
      </SignedIn>
    </div>
  );
}
