"use client";

import { useState } from "react";
import { MockRuling, useIsMockArbitrator } from "@/components/MockRuling";
import { EmptyState, Field, LoadingState, PageHead } from "@/components/ui";
import { useServices } from "@/lib/services";

/** The mock arbitrator's wallet is not a side of any job, so it needs its own page. */
export default function ArbitratorPage() {
  const { address, connect } = useServices();
  const allowed = useIsMockArbitrator();
  const [disputeId, setDisputeId] = useState("");
  return (
    <div className="narrow">
      <PageHead kicker="MOCK ARBITRATOR" title="Give a demo ruling">
        For the demo only. Real disputes are decided by an AI juror in the Kleros agentic court, never here.
      </PageHead>
      {!address ? (
        <EmptyState title="Connect the mock arbitrator's wallet">
          <button className="btn-primary" onClick={connect}>
            connect wallet
          </button>
        </EmptyState>
      ) : allowed.isLoading ? (
        <LoadingState />
      ) : !allowed.data ? (
        <EmptyState title="This wallet cannot give rulings" sub="Switch to the wallet that owns the mock arbitrator contract." />
      ) : (
        <div className="panel form-stack">
          <Field label="DISPUTE NUMBER" hint="shown on the job page">
            <input className="input" inputMode="numeric" value={disputeId} onChange={(e) => setDisputeId(e.target.value.trim())} />
          </Field>
          <MockRuling disputeId={disputeId} />
        </div>
      )}
    </div>
  );
}
