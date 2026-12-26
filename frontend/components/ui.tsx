"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { SLOW_AFTER, SLOW_TEXT, STEPS, type TxStep } from "@/lib/chain/chain";
import type { Action } from "@/lib/hooks";
import { isSimulatedUrl, monogram, safeUrl } from "@/lib/format";
import type { PartyKind, SprintStatus } from "@/lib/api/types";
import { SPRINT_LABEL } from "@/lib/rules";
import { useServices } from "@/lib/services";

export function Avatar({ name, large = false }: { name: string; large?: boolean }) {
  return (
    <div className={`avatar${large ? " lg" : ""}`} aria-hidden>
      {monogram(name)}
    </div>
  );
}

export const KindTag = ({ kind }: { kind: PartyKind }) => (
  <span className={`pill${kind === "ai_agent" ? " ai" : ""}`}>{kind === "ai_agent" ? "AI agent" : "Person"}</span>
);

export function StatusTag({ status }: { status: SprintStatus }) {
  const tone =
    status === "paid" || status === "active"
      ? " live"
      : status === "disputed"
        ? " bad"
        : status === "in_review" || status === "roadmap_sent" || status === "approved"
          ? " warm"
          : "";
  return <span className={`status-pill${tone}`}>{SPRINT_LABEL[status]}</span>;
}

/** Opens in a new tab. Links made by the simulator are shown as text, because they lead nowhere. */
export function OutLink({ url, children }: { url: string; children: ReactNode }) {
  const safe = safeUrl(url);
  if (!safe) return <span className="muted">{children} (not a valid web link)</span>;
  if (isSimulatedUrl(safe)) return <span className="muted">{children} (simulated, no page)</span>;
  return (
    <a className="text-link" href={safe} target="_blank" rel="noreferrer noopener">
      {children} ↗
    </a>
  );
}

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string | false;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span className="field-label">
        {label} {hint && <span className="hint">{hint}</span>}
      </span>
      {children}
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

/** Says what a running action is waiting for. Mounted again for each step, so the long-wait note starts fresh. */
function StepLoader({ step }: { step: TxStep }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER);
    return () => clearTimeout(timer);
  }, []);
  const { text, waitsFor, part } = STEPS[step];
  return (
    <>
      <div className="spinner" aria-hidden />
      <div>
        {part && (
          <div className="tx-parts" aria-hidden>
            <span className={part === 2 ? "done" : "now"}>{part === 2 ? "✓" : "1"} allow</span>
            <span className={part === 2 ? "now" : ""}>2 pay</span>
          </div>
        )}
        {text}
        {slow && <div className="small">{SLOW_TEXT[waitsFor]}</div>}
      </div>
    </>
  );
}

/** Goes next to every action's button: the loader while it waits for the wallet or the network, then any error. */
export function ActionStatus({ action }: { action: Pick<Action, "error" | "step"> }) {
  const box = useRef<HTMLDivElement>(null);
  // On a small screen the loader can be below the edge of the window.
  useEffect(() => {
    if (action.step) box.current?.scrollIntoView({ block: "nearest" });
  }, [action.step]);
  return (
    <>
      <div ref={box} role="status" className={action.step ? "tx-loader" : undefined}>
        {action.step && <StepLoader key={action.step} step={action.step} />}
      </div>
      {action.error && (
        <div className="notice bad" role="alert">
          {action.error}
        </div>
      )}
    </>
  );
}

export function LoadingState({ label = "loading…" }: { label?: string }) {
  return (
    <div className="state-block" role="status">
      <div className="spinner" />
      <div className="state-text">{label}</div>
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="empty-state" role="alert">
      <div className="empty-title">Could not load this</div>
      <div className="empty-sub">{error instanceof Error ? error.message : "Something went wrong."}</div>
      {onRetry && (
        <button className="btn-primary" onClick={onRetry}>
          try again
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) {
  return (
    <div className="empty-state">
      <div className="empty-title">{title}</div>
      {sub && <div className="empty-sub">{sub}</div>}
      {children}
    </div>
  );
}

export function PageHead({ kicker, title, children }: { kicker: string; title: string; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div className="kicker">{`// ${kicker}`}</div>
      <h1 className="page-title">{title}</h1>
      {children && <p className="page-sub">{children}</p>}
    </div>
  );
}

/** Shows the content only to a signed-in wallet, and otherwise says what to do. */
export function SignedIn({ why, children }: { why: string; children: ReactNode }) {
  const { address, signedIn, signingIn, signIn } = useServices();
  if (signedIn) return children;
  return (
    <EmptyState title={address ? "Sign in to continue" : "Connect a wallet to continue"} sub={why}>
      <button className="btn-primary" onClick={signIn} disabled={signingIn}>
        {signingIn ? "check your wallet…" : address ? "sign in" : "connect wallet"}
      </button>
    </EmptyState>
  );
}
