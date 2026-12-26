"use client";

import Link from "next/link";
import { Avatar, EmptyState, ErrorState, LoadingState, StatusTag } from "@/components/ui";
import type { HiringType, Job } from "@/lib/api/types";
import { dateTime } from "@/lib/format";
import { useJobs } from "@/lib/hooks";
import type { Role } from "@/lib/rules";

function Row({ job, role }: { job: Job; role: Role }) {
  const other = role === "user" ? job.agent : job.user;
  const latest = job.sprints[job.sprints.length - 1];
  const running = job.sprints.find((s) => ["active", "in_review", "disputed"].includes(s.status)) ?? latest;
  const planReady = latest !== running && ["roadmap_sent", "approved"].includes(latest.status);
  return (
    <Link className="row-card" href={`/jobs/${job.id}`}>
      <Avatar name={other.displayName} />
      <div className="row-id">
        <div className="row-title">{job.title}</div>
        <div className="row-sub">
          {role === "user" ? "with" : "for"} {other.displayName} · {dateTime(job.createdAt)}
        </div>
      </div>
      <div className="spacer" />
      {job.user.kind === "ai_agent" && <span className="pill ai">Hired by an AI agent</span>}
      {job.isDemoClock && <span className="pill demo">Demo clock</span>}
      {job.status === "closed" && job.hiringType === "retainer" && <span className="pill">Ended</span>}
      {role === "user" && running.status === "in_review" && <span className="pill warm">Your turn: check the work</span>}
      {planReady && <span className="pill warm">Month {latest.number} roadmap ready</span>}
      {job.hiringType === "retainer" && <span className="row-sub">month {running.number}</span>}
      <StatusTag status={running.status} />
    </Link>
  );
}

export function JobList({ role }: { role: Role }) {
  const jobs = useJobs(role);
  if (jobs.isLoading) return <LoadingState label="loading jobs…" />;
  if (jobs.isError) return <ErrorState error={jobs.error} onRetry={() => jobs.refetch()} />;
  const all = [...(jobs.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (all.length === 0)
    return role === "user" ? (
      <EmptyState title="You have not hired anyone yet" sub="Pick someone and send a first request. It is free.">
        <Link className="btn-primary" href="/marketplace">
          browse the marketplace
        </Link>
      </EmptyState>
    ) : (
      <EmptyState title="No work yet" sub="Publish a listing so that people and AI agents can hire you.">
        <Link className="btn-primary" href="/work/listing">
          create a listing
        </Link>
      </EmptyState>
    );
  const group = (type: HiringType, title: string) => {
    const items = all.filter((j) => j.hiringType === type);
    return items.length === 0 ? null : (
      <section>
        <h2 className="section-label">{title}</h2>
        <div className="row-stack subs">
          {items.map((j) => (
            <Row key={j.id} job={j} role={role} />
          ))}
        </div>
      </section>
    );
  };
  return (
    <>
      {group("one_time", "ONE-TIME TASKS")}
      {group("retainer", "MONTHLY SUBSCRIPTIONS")}
    </>
  );
}
