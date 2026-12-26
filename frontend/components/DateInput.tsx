"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";

const two = (n: number) => String(n).padStart(2, "0");
const dayOf = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
/** Noon, so that a change of clocks can never move it to another day. */
const parseDay = (day: string) => new Date(`${day}T12:00`);
const addDays = (day: string, n: number) => {
  const d = parseDay(day);
  d.setDate(d.getDate() + n);
  return dayOf(d);
};

/** Runs once, when the calendar appears, so that it is never cut off at the bottom of the window. */
const reveal = (el: HTMLDivElement | null) => el?.scrollIntoView({ block: "nearest" });

const HOURS = Array.from({ length: 24 }, (_, i) => two(i));
const MINUTES = Array.from({ length: 12 }, (_, i) => two(i * 5));
const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const MOVES: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

/**
 * A date and time in the viewer's own time zone, as text such as "2026-12-28T18:00".
 * The browser's own calendar cannot take the app's colours, so this draws one. Past days cannot be chosen.
 */
export function DateInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // Set while the calendar is open: today's date and the day that has the keyboard focus.
  const [open, setOpen] = useState<{ today: string; at: string } | null>(null);
  const [day = "", time = ""] = value.split("T");
  const [hour = "", minute = ""] = time.split(":");

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(null);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const close = () => {
    setOpen(null);
    trigger.current?.focus();
  };
  const toggle = () => {
    if (open) return setOpen(null);
    const today = dayOf(new Date());
    setOpen({ today, at: day > today ? day : today });
  };
  const moveTo = (at: string, focus = false) => {
    if (!open) return;
    const next = at < open.today ? open.today : at;
    setOpen({ ...open, at: next });
    if (focus) requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-day="${next}"]`)?.focus());
  };
  const choose = (chosen: string) => {
    moveTo(chosen);
    if (time) return onChange(`${chosen}T${time}`);
    // A first choice needs a time too: the evening, or the next full hour if that is today.
    const now = new Date();
    const evening = chosen === dayOf(now) ? Math.min(23, Math.max(18, now.getHours() + 1)) : 18;
    onChange(`${chosen}T${two(evening)}:00`);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
    const move = MOVES[e.key];
    if (move && open && (e.target as HTMLElement).dataset.day) {
      e.preventDefault();
      moveTo(addDays(open.at, move), true);
    }
  };

  const month = open ? parseDay(open.at) : null;
  if (month) month.setDate(1);
  const otherMonth = (by: number) => {
    const d = new Date(month!);
    d.setMonth(d.getMonth() + by);
    moveTo(dayOf(d));
  };
  const days = month ? new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate() : 0;
  const blanks = month ? (month.getDay() + 6) % 7 : 0;

  return (
    <div className="date-input" ref={root} onKeyDown={open ? onKey : undefined}>
      <button type="button" ref={trigger} className="input date-trigger" aria-haspopup="dialog" aria-expanded={!!open} onClick={toggle}>
        <span className={value ? undefined : "hint"}>
          {value
            ? new Date(value).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
            : "Choose a date and time"}
        </span>
        <span aria-hidden className="date-arrow" />
      </button>
      {open && month && (
        <div
          className="calendar"
          ref={reveal}
          role="dialog"
          aria-label="Choose a date and time"
          // The field's label surrounds this, so a click between the days would press the button above.
          onClick={(e) => {
            if (!(e.target as Element).closest("button, select")) e.preventDefault();
          }}
        >
          <div className="calendar-head">
            <button type="button" aria-label="Previous month" disabled={dayOf(month) <= open.today} onClick={() => otherMonth(-1)}>
              ←
            </button>
            <strong aria-live="polite">{month.toLocaleString("en-GB", { month: "long", year: "numeric" })}</strong>
            <button type="button" aria-label="Next month" onClick={() => otherMonth(1)}>
              →
            </button>
          </div>
          <div className="calendar-grid">
            {WEEKDAYS.map((w) => (
              <span key={w} className="calendar-weekday" aria-hidden>
                {w}
              </span>
            ))}
            {Array.from({ length: days }, (_, i) => {
              const d = dayOf(new Date(month.getFullYear(), month.getMonth(), i + 1, 12));
              return (
                <button
                  type="button"
                  key={d}
                  data-day={d}
                  style={i === 0 ? { gridColumnStart: blanks + 1 } : undefined}
                  className={d === open.today ? "today" : undefined}
                  aria-label={parseDay(d).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
                  aria-pressed={d === day}
                  tabIndex={d === open.at ? 0 : -1}
                  disabled={d < open.today}
                  onClick={() => choose(d)}
                >
                  {i + 1}
                </button>
              );
            })}
          </div>
          <div className="calendar-foot">
            <span className="small">Time</span>
            <select className="input compact" aria-label="Hour" value={hour} disabled={!day} onChange={(e) => onChange(`${day}T${e.target.value}:${minute}`)}>
              {!hour && <option value="">--</option>}
              {HOURS.map((h) => (
                <option key={h}>{h}</option>
              ))}
            </select>
            <select className="input compact" aria-label="Minute" value={minute} disabled={!day} onChange={(e) => onChange(`${day}T${hour}:${e.target.value}`)}>
              {!MINUTES.includes(minute) && <option value={minute}>{minute || "--"}</option>}
              {MINUTES.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
            <button type="button" className="btn-ghost push-right" onClick={close}>
              done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
