"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/Toast";
import type { ListingFilter } from "@/lib/api/api";
import { STEPS, type Chain, type OnStep, type TxStep } from "@/lib/chain/chain";
import { explainError } from "@/lib/chain/errors";
import { useServices } from "@/lib/services";

/** Chat and tracker refresh every 3 seconds (ARCHITECTURE.md section 7). */
const LIVE = 3_000;

// The wallet is part of each key, so one wallet never sees another's cached data.
export function useListings(filter: ListingFilter = {}, enabled = true) {
  const { api, address } = useServices();
  return useQuery({
    queryKey: ["listings", address, filter],
    queryFn: () => api.listListings(filter),
    refetchInterval: 15_000,
    enabled,
  });
}
export function useListing(id: string) {
  const { api, address } = useServices();
  return useQuery({ queryKey: ["listing", address, id], queryFn: () => api.getListing(id) });
}
export function useMe() {
  const { api, address, signedIn } = useServices();
  return useQuery({ queryKey: ["me", address], queryFn: () => api.getMe(), enabled: signedIn });
}
export function useJobs(role?: "user" | "agent") {
  const { api, address, signedIn } = useServices();
  return useQuery({
    queryKey: ["jobs", address, role ?? "both"],
    queryFn: () => api.listJobs(role),
    enabled: signedIn,
    refetchInterval: LIVE * 2,
  });
}
export function useJob(id: string) {
  const { api, address, signedIn } = useServices();
  return useQuery({
    queryKey: ["job", address, id],
    queryFn: () => api.getJob(id),
    enabled: signedIn,
    refetchInterval: LIVE,
  });
}
export function useRoadmaps(jobId: string) {
  const { api, address, signedIn } = useServices();
  return useQuery({
    queryKey: ["roadmaps", address, jobId],
    queryFn: () => api.listRoadmaps(jobId),
    enabled: signedIn,
    refetchInterval: LIVE,
  });
}
export function useSprint(id: string | undefined) {
  const { api, address, signedIn } = useServices();
  return useQuery({
    queryKey: ["sprint", address, id],
    queryFn: () => api.getSprint(id!),
    enabled: signedIn && !!id,
    refetchInterval: LIVE,
  });
}
export function useDispute(sprintId: string, enabled: boolean) {
  const { api, address } = useServices();
  return useQuery({
    queryKey: ["dispute", address, sprintId],
    queryFn: () => api.getDispute(sprintId),
    enabled,
    refetchInterval: LIVE,
  });
}
export function useConversations() {
  const { api, address, signedIn } = useServices();
  return useQuery({
    queryKey: ["conversations", address],
    queryFn: () => api.listConversations(),
    enabled: signedIn,
    refetchInterval: LIVE * 2,
  });
}
export function useMessages(conversationId: string) {
  const { api, address, signedIn } = useServices();
  return useQuery({
    queryKey: ["messages", address, conversationId],
    queryFn: () => api.listMessages(conversationId),
    enabled: signedIn,
    refetchInterval: LIVE,
  });
}
export function useInbox() {
  const { api, address, signedIn } = useServices();
  return useQuery({
    queryKey: ["inbox", address],
    queryFn: () => api.listInbox(),
    enabled: signedIn,
    refetchInterval: LIVE,
  });
}
export function useBalance() {
  const { chain, address } = useServices();
  return useQuery({
    queryKey: ["balance", address],
    queryFn: () => chain!.balance(),
    enabled: !!chain,
    refetchInterval: 15_000,
  });
}

/** xDAI, for stakes and network fees. */
export function useCoinBalance() {
  const { chain, address } = useServices();
  return useQuery({
    queryKey: ["balance", "coin", address],
    queryFn: () => chain!.coinBalance(),
    enabled: !!chain,
    refetchInterval: 15_000,
  });
}

/** The current time, refreshed every second, for countdowns. Null during the first render. */
export function useNow(): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const first = setTimeout(() => setNow(Date.now()), 0);
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, []);
  return now;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface ActionTools {
  chain: Chain;
  on: OnStep;
  /** Shows that the page is updating until the backend has seen the contract event. */
  untilSeen: (check: () => Promise<boolean>) => Promise<void>;
}

/**
 * Runs one user action: it blocks a second click, says what is happening,
 * explains any failure, and stays busy until the screen shows the new state.
 */
export function useAction() {
  const { chain } = useServices();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [pending, setPending] = useState(false);
  const [step, setStep] = useState<TxStep | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  const run = useCallback(
    async (work: (tools: ActionTools) => Promise<void>, done?: string): Promise<boolean> => {
      if (busy.current) return false;
      busy.current = true;
      setPending(true);
      setError(null);
      try {
        let onchain = false;
        const missing = new Proxy({} as Chain, {
          get: () => {
            throw new Error("Connect a wallet first.");
          },
        });
        await work({
          chain: chain ?? missing,
          on: (next) => {
            onchain = true;
            setStep(next);
          },
          untilSeen: async (check) => {
            setStep("syncing");
            for (let i = 0; i < 45; i++) {
              if (await check().catch(() => false)) return;
              await wait(2000);
            }
            throw new Error(
              "Your transaction went through, but the app has not picked it up yet. Do not send it again. Reload this page in a minute.",
            );
          },
        });
        if (onchain) setStep("syncing");
        // A slow refresh must not keep the button blocked.
        await Promise.race([queryClient.invalidateQueries(), wait(8_000)]);
        if (done) toast(done);
        return true;
      } catch (e) {
        setError(explainError(e));
        void queryClient.invalidateQueries();
        return false;
      } finally {
        busy.current = false;
        setPending(false);
        setStep(null);
      }
    },
    [chain, queryClient, toast],
  );

  return { run, pending, error, clear: () => setError(null), step, label: step ? STEPS[step].label : "Working…" };
}
export type Action = ReturnType<typeof useAction>;
