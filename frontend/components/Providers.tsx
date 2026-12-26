"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { useState, type ReactNode } from "react";
import { ToastProvider } from "@/components/Toast";
import { DATA_MODE } from "@/lib/config";
import { ApiError } from "@/lib/rules";

// Only the provider in use is loaded, so the simulator never ships its code into a live session.
const LiveProvider = dynamic(() => import("@/components/LiveProvider"));
const SimulatedProvider = dynamic(() => import("@/components/SimulatedProvider"));

export default function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: (count, e) => count < 2 && (!(e instanceof ApiError) || e.code === "NETWORK") },
        },
      }),
  );
  const Mode = DATA_MODE === "live" ? LiveProvider : SimulatedProvider;
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <Mode>{children}</Mode>
      </ToastProvider>
    </QueryClientProvider>
  );
}
