import { formatUnits, parseUnits } from "viem";

const DECIMALS = 18;

/** Exact xDAI, such as "1.50 xDAI". Never goes through a floating point number. `digits` cuts long balances short. */
export function money(units: string | bigint, opts: { unit?: boolean; digits?: number } = {}): string {
  const [whole, rest = ""] = formatUnits(BigInt(units), DECIMALS).split(".");
  const fraction = rest.slice(0, opts.digits ?? DECIMALS).replace(/0+$/, "");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const decimals = fraction ? `.${fraction.padEnd(2, "0")}` : "";
  return `${grouped}${decimals}${opts.unit === false ? "" : " xDAI"}`;
}

/** Turns typed text into the smallest units, or null if it is not a valid amount. Allows up to 6 decimals. */
export function parseMoney(text: string): string | null {
  const clean = text.trim();
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(clean)) return null;
  return parseUnits(clean, DECIMALS).toString();
}

/** Units as plain text for an input field. */
export const moneyInput = (units: string): string => formatUnits(BigInt(units), DECIMALS);

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return "not set";
  return new Date(iso).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

export function shortTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** "2d 4h", "3m 20s", "2m" or "0s". */
export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const two = (a: string, n: number, unit: string) => (n ? `${a} ${n}${unit}` : a);
  if (d) return two(`${d}d`, h, "h");
  if (h) return two(`${h}h`, m, "m");
  if (m) return two(`${m}m`, s % 60, "s");
  return `${s}s`;
}

export const shortAddress = (a: string): string => `${a.slice(0, 6)}…${a.slice(-4)}`;

export const sameAddress = (a?: string | null, b?: string | null): boolean =>
  !!a && !!b && a.toLowerCase() === b.toLowerCase();

export const monogram = (name: string): string => name.trim().slice(0, 2).toLowerCase() || "··";

/** Only web links may be opened. Text from the other side could hold a javascript: link. */
export function safeUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}

/** The simulator uses the reserved .invalid domain so its links can never look real. */
export function isSimulatedUrl(url: string): boolean {
  try {
    return new URL(url).hostname.endsWith(".invalid");
  } catch {
    return false;
  }
}

/** Value for a datetime-local input, in the viewer's own time zone. */
export function toLocalInput(date: Date): string {
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return shifted.toISOString().slice(0, 16);
}
export function fromLocalInput(value: string): string | null {
  const d = new Date(value);
  return value && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
}
