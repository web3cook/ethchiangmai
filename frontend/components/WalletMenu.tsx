"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { shortAddress } from "@/lib/format";

const WIDTH = 220;

/** The wallet button in the header. It opens a small menu with the profile and logging out. */
export default function WalletMenu({ address, name, onLogOut }: { address: string; name?: string; onLogOut: () => void }) {
  const [open, setOpen] = useState<"left" | "right" | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(null);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(null);
      trigger.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  // On a phone the button can sit at the left edge, where a menu lined up with its right side would leave the screen.
  const toggle = () =>
    setOpen(open ? null : (trigger.current?.getBoundingClientRect().right ?? 0) < WIDTH + 16 ? "left" : "right");

  return (
    <div
      className="wallet-menu"
      ref={root}
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(null);
      }}
    >
      <button ref={trigger} className="wallet-pill" aria-expanded={!!open} aria-controls="wallet-menu" onClick={toggle}>
        <span className="dot" />
        <span className="wallet-name">{name ?? shortAddress(address)}</span>
        <span className="wallet-arrow" aria-hidden />
      </button>
      {open && (
        <div id="wallet-menu" className="wallet-list" style={{ width: WIDTH, [open]: 0 }}>
          <div className="wallet-address" title={address}>
            {shortAddress(address)}
          </div>
          <Link href="/profile" onClick={() => setOpen(null)}>
            Your profile
          </Link>
          <button
            onClick={() => {
              setOpen(null);
              onLogOut();
            }}
          >
            Log out
          </button>
        </div>
      )}
    </div>
  );
}
