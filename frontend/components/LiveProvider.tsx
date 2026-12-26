"use client";

import { RainbowKitProvider, darkTheme, useConnectModal } from "@rainbow-me/rainbowkit";
import "@rainbow-me/rainbowkit/styles.css";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { PublicClient } from "viem";
import { WagmiProvider, useAccount, useConfig, useDisconnect, usePublicClient, useSignMessage } from "wagmi";
import { getWalletClient } from "wagmi/actions";
import { useToast } from "@/components/Toast";
import { httpApi, request } from "@/lib/api/http";
import { liveChain, type Deployment } from "@/lib/chain/live";
import { explainError } from "@/lib/chain/errors";
import { wagmiConfig } from "@/lib/chain/wagmi";
import {
  API_BASE_URL,
  ESCROW_ADDRESS,
  USDC_ADDRESS,
  MOCK_ARBITRATOR_ADDRESS,
} from "@/lib/config";
import { NETWORK } from "@/lib/network";
import { ServicesContext, type Services } from "@/lib/services";

const DEPLOYMENT: Deployment = {
  chain: NETWORK,
  usdc: USDC_ADDRESS,
  escrow: ESCROW_ADDRESS,
  mockArbitrator: MOCK_ARBITRATOR_ADDRESS,
};

const theme = darkTheme({
  accentColor: "#E0683A",
  accentColorForeground: "#17130E",
  borderRadius: "medium",
  fontStack: "system",
  overlayBlur: "small",
});

interface Session {
  address: string;
  token: string;
  expiresAt: string;
}
const sessionKey = (address: string) => `daemon.session.${address.toLowerCase()}`;

function readSession(address: string | undefined): Session | null {
  if (!address || typeof window === "undefined") return null;
  try {
    const saved = JSON.parse(localStorage.getItem(sessionKey(address)) ?? "null") as Session | null;
    return saved && Date.parse(saved.expiresAt) > Date.now() ? saved : null;
  } catch {
    return null;
  }
}

function LiveServices({ children }: { children: ReactNode }) {
  const config = useConfig();
  const queryClient = useQueryClient();
  const { address } = useAccount();
  const { openConnectModal } = useConnectModal();
  const { disconnect } = useDisconnect();
  const { signMessageAsync } = useSignMessage();
  const client = usePublicClient({ chainId: NETWORK.id }) as PublicClient;
  const toast = useToast();
  const [signingIn, setSigningIn] = useState(false);
  // Bumped after signing in or out, so the saved session is read again.
  const [round, setRound] = useState(0);
  const wantsSignIn = useRef(false);

  // eslint-disable-next-line react-hooks/exhaustive-deps -- `round` is the signal to read storage again
  const session = useMemo(() => readSession(address), [address, round]);
  const token = session?.token;

  const connect = useCallback(() => {
    wantsSignIn.current = true;
    openConnectModal?.();
  }, [openConnectModal]);

  const signIn = useCallback(async () => {
    if (!address) return connect();
    setSigningIn(true);
    try {
      const post = <T,>(path: string, body: unknown) =>
        request<T>(API_BASE_URL, path, { method: "POST", body: JSON.stringify(body) });
      const { message } = await post<{ message: string }>("/auth/nonce", { address });
      const signature = await signMessageAsync({ account: address, message });
      const result = await post<{ token: string; expiresAt: string }>("/auth/verify", { message, signature });
      localStorage.setItem(sessionKey(address), JSON.stringify({ address, ...result }));
      setRound((n) => n + 1);
    } catch (e) {
      toast(explainError(e));
    } finally {
      setSigningIn(false);
    }
  }, [address, connect, signMessageAsync, toast]);

  // Connecting from a button leads straight on to signing in, so it feels like one step.
  useEffect(() => {
    if (address && !token && wantsSignIn.current) {
      wantsSignIn.current = false;
      void signIn();
    }
  }, [address, token, signIn]);

  const services = useMemo<Services>(() => {
    const forget = () => {
      if (address) localStorage.removeItem(sessionKey(address));
      setRound((n) => n + 1);
    };
    return {
      mode: "live",
      api: httpApi(API_BASE_URL, () => token, forget),
      address,
      chain: address
        ? liveChain(client, () => getWalletClient(config, { account: address }), address, DEPLOYMENT)
        : undefined,
      signedIn: !!token,
      signingIn,
      connect,
      signIn,
      disconnect: () => {
        forget();
        disconnect();
        queryClient.clear();
      },
    };
  }, [address, client, config, connect, disconnect, queryClient, signIn, signingIn, token]);

  return <ServicesContext.Provider value={services}>{children}</ServicesContext.Provider>;
}

export default function LiveProvider({ children }: { children: ReactNode }) {
  return (
    <WagmiProvider config={wagmiConfig}>
      <RainbowKitProvider theme={theme} modalSize="compact" appInfo={{ appName: "Daemon" }}>
        <LiveServices>{children}</LiveServices>
      </RainbowKitProvider>
    </WagmiProvider>
  );
}
