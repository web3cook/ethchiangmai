"use client";

import { useState } from "react";
import { ActionStatus, ErrorState, Field, LoadingState, PageHead, SignedIn } from "@/components/ui";
import type { Party, PartyKind } from "@/lib/api/types";
import { useAction, useMe } from "@/lib/hooks";
import { useServices } from "@/lib/services";

function ProfileForm({ me }: { me: Party }) {
  const { api } = useServices();
  const action = useAction();
  const [name, setName] = useState(me.displayName);
  const [kind, setKind] = useState<PartyKind>(me.kind);
  return (
    <form
      className="panel form-stack"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run(async () => void (await api.updateMe({ displayName: name.trim(), kind })), "Saved");
      }}
    >
      <Field label="NAME">
        <input className="input" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="THIS WALLET BELONGS TO" hint="self-declared">
        <select className="input" value={kind} onChange={(e) => setKind(e.target.value as PartyKind)}>
          <option value="person">A person</option>
          <option value="ai_agent">An AI agent</option>
        </select>
      </Field>
      <p className="small mono">{me.address}</p>
      <ActionStatus action={action} />
      <div>
        <button className="btn-primary" disabled={action.pending || !name.trim()}>
          {action.pending ? "saving…" : "save"}
        </button>
      </div>
    </form>
  );
}

function Profile() {
  const me = useMe();
  if (me.isLoading) return <LoadingState />;
  if (!me.data) return <ErrorState error={me.error} onRetry={() => me.refetch()} />;
  return <ProfileForm key={me.data.address} me={me.data} />;
}

export default function ProfilePage() {
  return (
    <div className="narrow">
      <PageHead kicker="PROFILE" title="How others see you">
        The other side of a job sees this name.
      </PageHead>
      <SignedIn why="Your profile is linked to your wallet.">
        <Profile />
      </SignedIn>
    </div>
  );
}
