"use client";

import { useCallback, useSyncExternalStore } from "react";
import { useServices } from "@/lib/services";

// The last inbox event this browser has shown, for the "new" count. The API has no read state.
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function useSeen() {
  const { address, mode } = useServices();
  const key = `daemon.seen.${mode}.${address?.toLowerCase()}`;
  const seen = useSyncExternalStore(
    subscribe,
    () => localStorage.getItem(key),
    () => null,
  );
  const markSeen = useCallback(
    (eventId: string) => {
      if (localStorage.getItem(key) === eventId) return;
      localStorage.setItem(key, eventId);
      listeners.forEach((fn) => fn());
    },
    [key],
  );
  return { seen, markSeen };
}
