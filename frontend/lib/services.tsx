"use client";

import { createContext, useContext } from "react";
import type { Api } from "@/lib/api/api";
import type { Address } from "@/lib/api/types";
import type { Chain } from "@/lib/chain/chain";
import type { DataMode } from "@/lib/config";

/** What every screen uses. The live and simulated providers fill it in differently. */
export interface Services {
  mode: DataMode;
  api: Api;
  /** Set when a wallet is connected. */
  address: Address | undefined;
  chain: Chain | undefined;
  /** True once the wallet has also signed in to the API. */
  signedIn: boolean;
  signingIn: boolean;
  /** Opens the wallet window, or the choice of demo identities. */
  connect: () => void;
  /** Connects first if needed, then signs in. */
  signIn: () => Promise<void>;
  disconnect: () => void;
  /** Simulator only. */
  resetSimulation?: () => void;
}

export const ServicesContext = createContext<Services | null>(null);

export function useServices(): Services {
  const services = useContext(ServicesContext);
  if (!services) throw new Error("useServices needs a provider");
  return services;
}
