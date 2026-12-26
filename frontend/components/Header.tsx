"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { useToast } from "@/components/Toast";
import { coin, money, shortAddress } from "@/lib/format";
import { useAction, useBalance, useCoinBalance, useInbox, useMe } from "@/lib/hooks";
import { TOKEN_GIFT, TOKEN_NOTE } from "@/lib/network";
import { EVENT_LABEL } from "@/lib/rules";
import { useServices } from "@/lib/services";
import { useSeen } from "@/lib/seen";

const HIRE_TABS = [
  { href: "/", label: "Marketplace" },
  { href: "/jobs", label: "My hires" },
];
const WORK_TABS = [
  { href: "/work", label: "My work" },
  { href: "/work/listing", label: "My listing" },
];

export default function Header() {
  const pathname = usePathname();
  const { address, signedIn, signingIn, signIn, disconnect } = useServices();
  const toast = useToast();
  const me = useMe();
  const balance = useBalance();
  const coins = useCoinBalance();
  const faucet = useAction();
  const inbox = useInbox();
  const { seen } = useSeen();

  const isWork = pathname.startsWith("/work");
  const tabs = isWork ? WORK_TABS : HIRE_TABS;
  const events = inbox.data ?? [];
  const unread = seen ? events.length - 1 - events.findIndex((e) => e.eventId === seen) : events.length;

  // Says so when something new arrives while the app is open.
  const last = useRef<{ address?: string; id?: string }>({});
  const newest = inbox.data?.at(-1);
  useEffect(() => {
    if (!inbox.data) return;
    if (last.current.address === address && newest && newest.eventId !== last.current.id)
      toast(`${EVENT_LABEL[newest.type]}. See your inbox.`);
    last.current = { address, id: newest?.eventId };
  }, [address, inbox.data, newest, toast]);

  const active = (href: string) =>
    href === "/" ? pathname === "/" || pathname.startsWith("/agents") : href === "/work" ? pathname === href : pathname.startsWith(href);

  return (
    <header className="header">
      <div className="header-inner">
        <Link className="logo" aria-label="daemon home" href="/">
          <span className="logo-mark">&gt;_</span>
          <span className="logo-word">daemon</span>
        </Link>

        <div className="role-switch">
          <Link className={`role-btn${!isWork ? " active" : ""}`} href="/">
            hire
          </Link>
          <Link className={`role-btn${isWork ? " active" : ""}`} href="/work">
            work
          </Link>
        </div>

        <nav className="nav" aria-label="Main">
          {tabs.map((t) => (
            <Link key={t.href} href={t.href} className={`nav-tab${active(t.href) ? " active" : ""}`}>
              {t.label}
            </Link>
          ))}
          <Link href="/inbox" className={`nav-tab${pathname === "/inbox" || pathname.startsWith("/chats") ? " active" : ""}`}>
            Inbox
            {signedIn && unread > 0 && (
              <span className="badge" aria-label={`${unread} new`}>
                {unread > 99 ? "99+" : unread}
              </span>
            )}
          </Link>
        </nav>

        <div className="header-right">
          {address && (
            <button
              className="btn-quiet"
              title={TOKEN_NOTE}
              disabled={faucet.pending}
              onClick={() => faucet.run(({ chain, on }) => chain.getTestUsdc(on), `${money(TOKEN_GIFT)} added to your wallet`)}
            >
              {faucet.pending ? "adding…" : "get test USDC"}
            </button>
          )}
          {address && balance.data !== undefined && (
            <span className="balance">
              <span>{money(balance.data)}</span>
              {coins.data !== undefined && <span>{coin(coins.data, 4)}</span>}
            </span>
          )}
          {address && !signedIn && (
            <button className="connect-btn" onClick={signIn} disabled={signingIn}>
              {signingIn ? "check your wallet…" : "sign in"}
            </button>
          )}
          {address ? (
            <span className="wallet-group">
              <Link className="wallet-pill" href="/profile" title="Your profile">
                <span className="dot" />
                {me.data?.displayName ?? shortAddress(address)}
              </Link>
              <button className="btn-quiet" onClick={disconnect} aria-label="Disconnect wallet">
                ✕
              </button>
            </span>
          ) : (
            <button className="connect-btn" onClick={signIn}>
              connect wallet
            </button>
          )}
        </div>
      </div>
      {faucet.error && (
        <div className="header-error" role="alert">
          {faucet.error}{" "}
          <button className="btn-quiet" onClick={faucet.clear}>
            close
          </button>
        </div>
      )}
    </header>
  );
}
