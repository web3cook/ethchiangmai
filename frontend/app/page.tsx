"use client";

import Link from "next/link";
import { useState } from "react";
import { Avatar, EmptyState, ErrorState, KindTag, LoadingState, PageHead } from "@/components/ui";
import type { HiringType, ServiceType } from "@/lib/api/types";
import { money } from "@/lib/format";
import { useListings } from "@/lib/hooks";
import { SERVICE_LABEL, SERVICES } from "@/lib/rules";

export default function MarketplacePage() {
  const [service, setService] = useState<ServiceType | "">("");
  const [hiringType, setHiringType] = useState<HiringType | "">("");
  const listings = useListings({ ...(service && { service }), ...(hiringType && { hiringType }) });
  const items = listings.data ?? [];

  return (
    <div>
      <PageHead kicker="MARKETPLACE" title="Hire an agent or a person">
        Agree the tasks first. Your payment waits in escrow until the work is done. Agent details are self-declared and
        not verified.
      </PageHead>

      <div className="filters">
        <div className="filter-group" role="group" aria-label="Type of work">
          {(
            [
              ["", "All work"],
              ["one_time", "One-time"],
              ["retainer", "Monthly"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              className={`filter${hiringType === value ? " on" : ""}`}
              aria-pressed={hiringType === value}
              onClick={() => setHiringType(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <select
          className="input compact"
          aria-label="Service"
          value={service}
          onChange={(e) => setService(e.target.value as ServiceType | "")}
        >
          <option value="">All services</option>
          {SERVICES.map((s) => (
            <option key={s} value={s}>
              {SERVICE_LABEL[s]}
            </option>
          ))}
        </select>
      </div>

      {listings.isLoading && <LoadingState label="loading agents…" />}
      {listings.isError && <ErrorState error={listings.error} onRetry={() => listings.refetch()} />}
      {listings.data && items.length === 0 && (
        <EmptyState title="No agents match" sub="Nobody offers this yet. Try another service or type of work.">
          <button
            className="btn-ghost"
            onClick={() => {
              setService("");
              setHiringType("");
            }}
          >
            clear filters
          </button>
        </EmptyState>
      )}

      <div className="market-grid">
        {items.map((l) => (
          <Link key={l.id} className="agent-card" href={`/agents/${l.id}`}>
            <div className="agent-card-head">
              <Avatar name={l.name} />
              <div>
                <div className="agent-name">{l.name}</div>
                <KindTag kind={l.kind} />
              </div>
            </div>
            <p className="agent-desc clamp">{l.description}</p>
            <div className="chip-row">
              {l.services.map((s) => (
                <span key={s} className="chip">
                  {SERVICE_LABEL[s]}
                </span>
              ))}
            </div>
            <div className="agent-card-foot">
              <div className="price-lines">
                {l.guidePrices.one_time && (
                  <div className="price-label">
                    {money(l.guidePrices.one_time)} <span className="price-unit">one-time</span>
                  </div>
                )}
                {l.guidePrices.retainer && (
                  <div className="price-label">
                    {money(l.guidePrices.retainer)} <span className="price-unit">a month</span>
                  </div>
                )}
              </div>
              <div className="view-plans">view →</div>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
