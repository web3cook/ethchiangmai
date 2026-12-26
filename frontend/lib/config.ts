import type { Address } from "@/lib/api/types";

/** "live" talks to the backend and the contracts. "simulated" runs everything in the browser with fake data. */
export type DataMode = "live" | "simulated";

export const DATA_MODE: DataMode = process.env.NEXT_PUBLIC_DATA_MODE === "live" ? "live" : "simulated";

export const API_BASE_URL = process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:3001/api/v1";
/** 100 or empty is Gnosis. 1000100 is a local copy of it. lib/network.ts checks the value. */
export const CHAIN_ID = process.env.NEXT_PUBLIC_CHAIN_ID || undefined;
export const RPC_URL = process.env.NEXT_PUBLIC_RPC_URL || undefined;
export const WC_PROJECT_ID = process.env.NEXT_PUBLIC_WC_PROJECT_ID || undefined;

/** Shows the short review period and the mock arbitrator when hiring. The backend must run in demo mode too. */
export const DEMO_MODE = DATA_MODE === "simulated" || process.env.NEXT_PUBLIC_DEMO_MODE === "true";

const address = (value: string | undefined): Address | undefined =>
  value && /^0x[0-9a-fA-F]{40}$/.test(value) ? (value as Address) : undefined;

export const ESCROW_ADDRESS = address(process.env.NEXT_PUBLIC_ESCROW_ADDRESS);
export const USDC_ADDRESS = address(process.env.NEXT_PUBLIC_USDC_ADDRESS);
export const MOCK_ARBITRATOR_ADDRESS = address(process.env.NEXT_PUBLIC_MOCK_ARBITRATOR_ADDRESS);

