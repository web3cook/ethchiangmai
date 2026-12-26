import { Field } from "@/components/ui";
import { money, parseMoney } from "@/lib/format";
import { splitOf } from "@/lib/rules";

/** Shows how one amount is divided, as a bar and as two sums. */
export function SplitBar({ amount, toAgent, agentName, userName }: { amount: string; toAgent: string; agentName: string; userName: string }) {
  const s = splitOf(amount, toAgent);
  return (
    <div className="split">
      <div className="split-bar" aria-hidden="true">
        <span style={{ width: `${s.agentPercent}%` }} />
      </div>
      <div className="split-row">
        <span>{agentName}</span>
        <strong>
          {money(s.toAgent)} · {s.agentPercent}%
        </strong>
      </div>
      <div className="split-row">
        <span>{userName}</span>
        <strong>
          {money(s.toUser)} · {s.userPercent}%
        </strong>
      </div>
    </div>
  );
}

/**
 * The amount to propose, or null while the text is not allowed. The contract wants the user to propose less than the
 * full amount, and the agent to propose more than the user did, up to the full amount.
 */
export function readShare(text: string, amount: string, userSplit?: string): string | null {
  const value = parseMoney(text);
  if (value === null) return null;
  const v = BigInt(value);
  const ok = userSplit === undefined ? v < BigInt(amount) : v > BigInt(userSplit) && v <= BigInt(amount);
  return ok ? value : null;
}

export function SplitField({
  amount,
  userSplit,
  value,
  onChange,
  agentName,
  userName,
}: {
  amount: string;
  /** What the user proposed, when it is the agent's turn. */
  userSplit?: string;
  value: string;
  onChange: (text: string) => void;
  agentName: string;
  userName: string;
}) {
  const share = readShare(value, amount, userSplit);
  return (
    <div className="form-stack">
      <Field
        label={`HOW MUCH SHOULD ${agentName.toUpperCase()} GET?`}
        hint={`of ${money(amount)}`}
        error={!!value && share === null && (userSplit === undefined
            ? `Use an amount from 0 to just below ${money(amount)}. To pay all of it, approve the payment instead.`
            : `Use more than the ${money(userSplit)} the user proposed, up to ${money(amount)}.`)}
      >
        <input className="input" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />
      </Field>
      {share !== null && <SplitBar amount={amount} toAgent={share} agentName={agentName} userName={userName} />}
    </div>
  );
}
