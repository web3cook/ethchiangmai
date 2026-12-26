"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { ActionError, ErrorState, Field, LoadingState, PageHead, SignedIn } from "@/components/ui";
import type { HiringType } from "@/lib/api/types";
import { DATA_MODE, DEMO_MODE } from "@/lib/config";
import { duration, fromLocalInput, money } from "@/lib/format";
import { useAction, useListing } from "@/lib/hooks";
import { platformFee } from "@/lib/rules";
import { useServices } from "@/lib/services";

const REVIEW_CHOICES = [60, 120, 300, 900];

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
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [wantedBy, setWantedBy] = useState("");
  const [tried, setTried] = useState(false);
  const [review, setReview] = useState(DEMO_MODE ? 120 : 0);
  const [arbitrator, setArbitrator] = useState<"mock" | "kleros">("mock");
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
    wantedBy: type === "one_time" && !fromLocalInput(wantedBy) && "Choose the date you want it finished.",
  };
  const fee = platformFee(type, BigInt(price));

  const submit = () => {
    setTried(true);
    if (Object.values(missing).some(Boolean)) return;
    void action.run(async () => {
      const job = await api.createJob({
        listingId: l.id,
        hiringType: type,
        title: title.trim(),
        description: description.trim(),
        ...(type === "one_time" && { wantedBy: fromLocalInput(wantedBy)! }),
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
              <Field label="WANTED BY" hint="your local time" error={tried && missing.wantedBy}>
                <input
                  className="input"
                  type="datetime-local"
                  value={wantedBy}
                  onChange={(e) => setWantedBy(e.target.value)}
                />
              </Field>
            )}
            {DEMO_MODE && (
              <fieldset className="demo-box">
                <legend>
                  <span className="pill demo">Demo clock</span> settings for the demo
                </legend>
                <Field label="REVIEW PERIOD" hint="normally 3 days">
                  <select className="input" value={review} onChange={(e) => setReview(Number(e.target.value))}>
                    <option value={0}>3 days (normal)</option>
                    {REVIEW_CHOICES.map((s) => (
                      <option key={s} value={s}>
                        {duration(s * 1000)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="WHO SETTLES A DISPUTE">
                  <select
                    className="input"
                    value={arbitrator}
                    onChange={(e) => setArbitrator(e.target.value as "mock" | "kleros")}
                  >
                    <option value="mock">Mock arbitrator, for a live demo ruling</option>
                    {DATA_MODE === "live" && <option value="kleros">AI juror in the Kleros agentic court, for a real stake</option>}
                  </select>
                </Field>
              </fieldset>
            )}
            <div className="notice">
              The files and tasks of this job go into a public GitHub repository. Do not include secrets or private
              details.
            </div>
            <ActionError action={action} />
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
