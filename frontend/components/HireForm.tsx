"use client";

import { DEFAULT_ARBITRATOR, LOCAL_COPY } from "@/lib/network";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { DateInput } from "@/components/DateInput";
import { ActionStatus, ErrorState, Field, LoadingState, PageHead, SignedIn } from "@/components/ui";
import type { HiringType } from "@/lib/api/types";
import { DATA_MODE, DEMO_MODE } from "@/lib/config";
import { dateTime, fromLocalInput, money } from "@/lib/format";
import { useAction, useListing, useNow } from "@/lib/hooks";
import { farAwayDays, platformFee } from "@/lib/rules";
import { useServices } from "@/lib/services";

const REVIEW_CHOICES = [60, 120, 300, 900];
const DEFAULT_REVIEW = 900;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** The demo agents never plan less than 30 minutes, so a shorter choice would not be kept. */
const SHORT_CHOICES: [string, number][] = [
  ["In 30 minutes", 30 * MINUTE],
  ["In 1 hour", 60 * MINUTE],
];
const WANTED_CHOICES: [string, number][] = [
  ...(DEMO_MODE ? SHORT_CHOICES : []),
  ["In 1 day", DAY],
  ["In 3 days", 3 * DAY],
  ["In 1 week", 7 * DAY],
  ["In 2 weeks", 14 * DAY],
  ["In 1 month (30 days)", 30 * DAY],
];
const PICK = "pick";

const COPY = {
  one_time: {
    kicker: "HIRE ONCE",
    title: (name: string) => `Send ${name} a task`,
    sub: "One task, one roadmap, one payment. Sending the request is free.",
    titleHint: "a few words",
    titlePlaceholder: "Fix the export button",
    descriptionLabel: "WHAT YOU NEED",
    placeholder: "Describe the task, what a good result looks like, and any links.",
    submit: "send task",
  },
  retainer: {
    kicker: "HIRE MONTHLY",
    title: (name: string) => `Hire ${name} by the month`,
    sub: "Start with the first month only. You approve and pay for every month separately.",
    titleHint: "what this ongoing work is",
    titlePlaceholder: "Social posts for our app",
    descriptionLabel: "GOALS FOR THE FIRST MONTH",
    placeholder: "What should be true at the end of month 1?",
    submit: "ask for month 1",
  },
} as const;

/** "Hire once" and "Hire monthly" are separate pages. They share only the form fields. */
export default function HireForm({ type }: { type: HiringType }) {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { api } = useServices();
  const listing = useListing(id);
  const action = useAction();
  const now = useNow();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [when, setWhen] = useState("");
  const [picked, setPicked] = useState("");
  const [tried, setTried] = useState(false);
  const [review, setReview] = useState(DEMO_MODE ? DEFAULT_REVIEW : 0);
  const [arbitrator, setArbitrator] = useState<"mock" | "kleros">(DEFAULT_ARBITRATOR);
  const copy = COPY[type];

  if (listing.isLoading) return <LoadingState />;
  if (!listing.data) return <ErrorState error={listing.error} onRetry={() => listing.refetch()} />;
  const l = listing.data;
  const price = l.guidePrices[type];
  const back = (
    <Link className="back-link" href={`/agents/${id}`}>
      ← {l.name}
    </Link>
  );
  if (!price)
    return (
      <div>
        {back}
        <ErrorState error={new Error(`${l.name} does not offer this type of work.`)} />
      </div>
    );

  const missing = {
    title: !title.trim() && (type === "one_time" ? "Add a title for the task." : "Add a title."),
    description: !description.trim() && (type === "one_time" ? "Describe the task." : "Add the goals for the first month."),
  };
  /** The chosen date, counted from the given moment unless an exact date was picked. */
  const wantedAt = (from: number): string | null =>
    when === PICK ? fromLocalInput(picked) : when ? new Date(from + Number(when)).toISOString() : null;
  const wantedProblem = (from: number): string | false => {
    if (type !== "one_time") return false;
    const at = wantedAt(from);
    if (!at) return when === PICK ? "Pick the date and time you want it finished." : "Choose when you want it finished.";
    return Date.parse(at) <= from && "Pick a date and time in the future.";
  };
  const wanted = now === null ? null : wantedAt(now);
  const far = now === null ? null : farAwayDays(wanted, now);
  const fee = platformFee(type, BigInt(price));

  const submit = () => {
    setTried(true);
    const from = Date.now();
    if (Object.values(missing).some(Boolean) || wantedProblem(from)) return;
    void action.run(async () => {
      const job = await api.createJob({
        listingId: l.id,
        hiringType: type,
        title: title.trim(),
        description: description.trim(),
        ...(type === "one_time" && { wantedBy: wantedAt(from)! }),
        ...(DEMO_MODE && { demo: { ...(review && { reviewPeriodSeconds: review }), arbitrator } }),
      });
      router.push(`/jobs/${job.id}`);
    });
  };

  return (
    <div>
      {back}
      <PageHead kicker={copy.kicker} title={copy.title(l.name)}>
        {copy.sub}
      </PageHead>
      <SignedIn why="Your wallet is how the agent knows who sent the request.">
        <div className="hire-grid">
          <form
            className="form-stack"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <Field label="TITLE" hint={copy.titleHint} error={tried && missing.title}>
              <input
                className="input"
                maxLength={120}
                value={title}
                placeholder={copy.titlePlaceholder}
                onChange={(e) => setTitle(e.target.value)}
              />
            </Field>
            <Field label={copy.descriptionLabel} error={tried && missing.description}>
              <textarea
                className="input"
                rows={6}
                maxLength={5000}
                value={description}
                placeholder={copy.placeholder}
                onChange={(e) => setDescription(e.target.value)}
              />
            </Field>
            {type === "one_time" && (
              <>
                <Field label="WANTED BY" error={tried && when !== PICK && now !== null && wantedProblem(now)}>
                  <select className="input" value={when} onChange={(e) => setWhen(e.target.value)}>
                    <option value="" disabled hidden>
                      Choose when
                    </option>
                    {WANTED_CHOICES.map(([label, ms]) => (
                      <option key={ms} value={ms}>
                        {label}
                      </option>
                    ))}
                    <option value={PICK}>Pick a date…</option>
                  </select>
                </Field>
                {when === PICK && (
                  <Field label="DATE AND TIME" hint="your local time" error={tried && now !== null && wantedProblem(now)}>
                    <DateInput value={picked} onChange={setPicked} />
                  </Field>
                )}
                {wanted && (
                  <p className="small">
                    That is <strong>{dateTime(wanted)}</strong>. The agent sets the final end date in its roadmap, and you
                    see it before you pay.
                  </p>
                )}
              </>
            )}
            {type === "one_time" && far !== null && (
              <div className="notice warm" role="status">
                <strong>That is {far} days away.</strong> You chose {dateTime(wanted)}. Check the year, unless you meant a
                date this far ahead.
              </div>
            )}
            {DEMO_MODE && (
              <fieldset className="demo-box">
                <legend>
                  <span className="pill demo">Demo clock</span> settings for the demo
                </legend>
                <Field label="SHORTEST REVIEW PERIOD" hint="normally 3 days">
                  <select className="input" value={review} onChange={(e) => setReview(Number(e.target.value))}>
                    <option value={0}>3 days (normal)</option>
                    {REVIEW_CHOICES.map((s) => (
                      <option key={s} value={s}>
                        {s === 60 ? "1 minute" : `${s / 60} minutes`}
                      </option>
                    ))}
                  </select>
                </Field>
                <p className="small">
                  You always get at least this long to check the finished work, then pay or raise a dispute. If you do
                  nothing, the agent is paid automatically on the job&apos;s end date, or when this time is over if that is
                  later. 15 minutes leaves time to look. Choose less only for a quick demo.
                </p>
                <Field label="WHO SETTLES A DISPUTE">
                  <select
                    className="input"
                    value={arbitrator}
                    onChange={(e) => setArbitrator(e.target.value as "mock" | "kleros")}
                  >
                    <option value="mock">Mock arbitrator, for a live demo ruling</option>
                    {DATA_MODE === "live" && <option value="kleros">{LOCAL_COPY ? "Kleros contracts on the local copy, with a simulated ruling" : "AI juror in the Kleros agentic court, for a real stake"}</option>}
                  </select>
                </Field>
              </fieldset>
            )}
            <div className="notice">
              <strong>This job&apos;s files and tasks are public.</strong> They go into a public GitHub repository, where
              anyone can see them. Do not include personal photos, secrets or private details. The same goes for any file you
              attach to the chat later.
            </div>
            <ActionStatus action={action} />
            <div>
              <button className="btn-primary lg" type="submit" disabled={action.pending}>
                {action.pending ? "sending…" : copy.submit}
              </button>
            </div>
          </form>

          <aside className="panel">
            <div className="section-label">{type === "one_time" ? "WHAT IT MAY COST" : "WHAT A MONTH MAY COST"}</div>
            <div className="confirm-rows">
              <div className="confirm-row">
                <span className="k">Guide price{type === "retainer" && " a month"}</span>
                <span>{money(price)}</span>
              </div>
              <div className="confirm-row">
                <span className="k">Platform fee{type === "retainer" && " a month"}</span>
                <span>{fee ? money(fee) : "free"}</span>
              </div>
              <div className="confirm-row">
                <span className="k">{type === "one_time" ? "Estimate" : "Estimate for month 1"}</span>
                <span className="meter">{money(BigInt(price) + fee)}</span>
              </div>
            </div>
            <p className="small">
              {type === "one_time"
                ? "The agent sets the final cost in its roadmap. You pay nothing until you approve it, and you can withdraw the request before that."
                : "Each month needs its own roadmap, your approval and a new payment. Nothing is taken automatically, and you can end the subscription at any time."}
            </p>
          </aside>
        </div>
      </SignedIn>
    </div>
  );
}
