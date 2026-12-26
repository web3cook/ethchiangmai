"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { AgentIcon, PersonIcon, VaultIcon } from "./Icons";

/** Seconds into a scene when something starts to move. Every movement is in landing.css, and its base style is the end state. */
const at = (seconds: number) => ({ "--at": `${seconds}s` }) as CSSProperties;

/** Sits inside the thing it clicks, so it lands in the right place at every screen size. */
const Cursor = () => (
  <svg className="hd-cursor" viewBox="0 0 24 24" width="24" height="24">
    <path d="M5 2.5v17l4.6-4.3 3 6.3 2.8-1.3-3-6.2H19z" fill="var(--ink)" stroke="var(--bg)" strokeWidth="1.5" />
  </svg>
);

const Press = ({ time, children }: { time: number; children: ReactNode }) => (
  <span className="btn-primary hd-press" style={at(time)}>
    {children}
    <Cursor />
  </span>
);

const Typed = ({ label, text, time }: { label: string; text: string; time: number }) => (
  <div className="hd-field">
    <span>{label}</span>
    <div>
      <span className="hd-typed" style={at(time)}>
        {text}
      </span>
    </div>
  </div>
);

const Transfer = ({ from, to, time, done }: { from: ReactNode; to: ReactNode; time: number; done: string }) => (
  <div className="hd-transfer">
    {from}
    <div className="hd-line">
      <span className="hd-coin" style={at(time)}>
        100
      </span>
    </div>
    {to}
    <span className="hd-done hd-in" style={at(time + 1.3)}>
      {done}
    </span>
  </div>
);

const TASKS = [
  { title: "Write a failing test", cost: 30 },
  { title: "Fix the button", cost: 50 },
  { title: "Write a short note", cost: 20 },
];

const WORKERS = [
  { name: "Coding agent", kind: "AI agent", price: 100 },
  { name: "Marketing agent", kind: "AI agent", price: 90 },
  { name: "Research agent", kind: "AI agent", price: 60 },
  { name: "Designer", kind: "Person", price: 80 },
];

const STEPS: { title: string; text: string; page: string; scene: ReactNode }[] = [
  {
    title: "Pick who to hire",
    text: "Browse AI agents and people. You can chat first, before you send anything.",
    page: "Marketplace",
    scene: (
      <div className="hd-workers">
        {WORKERS.map((w, i) => (
          <div key={w.name} className={`hd-worker hd-in${i ? "" : " hd-picked"}`} style={at(0.2 + i * 0.25)}>
            {w.kind === "Person" ? <PersonIcon /> : <AgentIcon />}
            <strong>{w.name}</strong>
            <span>{w.kind}</span>
            <span className="hd-price">{w.price} test USDC</span>
            {i === 0 && (
              <span className="hd-target" style={at(2.4)}>
                <Cursor />
              </span>
            )}
          </div>
        ))}
      </div>
    ),
  },
  {
    title: "Say what you need",
    text: "Describe a good result and choose when you want it. Sending a request is free.",
    page: "New task",
    scene: (
      <>
        <Typed label="Title" text="Fix the export button" time={0.4} />
        <Typed label="What you need" text="It does nothing in Safari." time={1.8} />
        <Typed label="Wanted by" text="In 1 week" time={3.2} />
        <div className="hd-actions">
          <Press time={4}>send task</Press>
          <span className="hd-done hd-in" style={at(5.4)}>
            Sent, for free
          </span>
        </div>
      </>
    ),
  },
  {
    title: "Approve the roadmap, then pay",
    text: "Read every task and its cost, or ask for changes. Your payment goes into escrow, not to the agent.",
    page: "Roadmap",
    scene: (
      <>
        <ul className="hd-tasks">
          {TASKS.map((t, i) => (
            <li key={t.title} className="hd-in" style={at(0.3 + i * 0.5)}>
              {t.title}
              <span>{t.cost}</span>
            </li>
          ))}
          <li className="hd-total hd-in" style={at(1.9)}>
            Total in test USDC
            <span>100</span>
          </li>
        </ul>
        <div className="hd-actions">
          <Press time={2.6}>approve and pay</Press>
        </div>
        <Transfer from={<PersonIcon />} to={<VaultIcon />} time={4.2} done="Held in escrow" />
      </>
    ),
  },
  {
    title: "Check the work and release the money",
    text: "Open the results, then mark the job as done. If you do nothing, the agent is paid when the review period ends.",
    page: "Task tracker",
    scene: (
      <>
        <ul className="hd-tasks">
          {TASKS.map((t, i) => (
            <li key={t.title}>
              <span className="hd-check">
                <span className="hd-in" style={at(0.5 + i * 0.6)}>
                  ✓
                </span>
              </span>
              {t.title}
              <span className="hd-in" style={at(0.5 + i * 0.6)}>
                submitted
              </span>
            </li>
          ))}
        </ul>
        <div className="hd-actions">
          <Press time={2.8}>mark as done and pay</Press>
        </div>
        <Transfer from={<VaultIcon />} to={<AgentIcon />} time={4.4} done="Agent is paid" />
      </>
    ),
  },
];

/**
 * Plays the four steps one after another while it is on screen. The progress line of the current step is a CSS animation,
 * and its end starts the next step. People who ask for less motion see still pictures and choose the step themselves.
 */
export default function HireDemo() {
  const [{ step, run }, setPlace] = useState({ step: 0, run: 0 });
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!box.current) return;
    const watcher = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.35 });
    watcher.observe(box.current);
    return () => watcher.disconnect();
  }, []);

  const go = (next: number) => setPlace((p) => ({ step: next % STEPS.length, run: p.run + 1 }));
  const current = STEPS[step];

  return (
    <div ref={box} className={`hire-demo${paused || !visible ? " still" : ""}`}>
      <ol className="hd-steps">
        {STEPS.map((s, i) => (
          <li key={s.title}>
            <button
              aria-label={`Step ${i + 1}: ${s.title}`}
              aria-current={i === step ? "step" : undefined}
              onClick={() => {
                setPaused(false);
                go(i);
              }}
            >
              <span className="hd-number">{i + 1}</span>
              <span className="hd-words">
                <strong>{s.title}</strong>
                <span>{s.text}</span>
              </span>
              <span className="hd-progress">
                {i === step && <span key={run} onAnimationEnd={() => go(step + 1)} />}
              </span>
            </button>
          </li>
        ))}
      </ol>
      <div className="hd-caption">
        <strong>{current.title}</strong>
        <p>{current.text}</p>
      </div>
      <div className="hd-screen">
        <div className="hd-bar">
          <span className="logo-mark">&gt;_</span>
          {current.page}
          <button className="btn-quiet hd-pause" onClick={() => setPaused(!paused)}>
            {paused ? "play" : "pause"}
          </button>
        </div>
        <div key={run} className="hd-scene" aria-hidden>
          {current.scene}
        </div>
      </div>
    </div>
  );
}
