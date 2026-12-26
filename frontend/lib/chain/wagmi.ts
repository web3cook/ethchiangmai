import { getDefaultConfig } from "@rainbow-me/rainbowkit";
import { http } from "viem";
import { RPC_URL, WC_PROJECT_ID } from "@/lib/config";
import { NETWORK } from "@/lib/network";

export const wagmiConfig = getDefaultConfig({
  appName: "Daemon",
  // Browser wallets such as MetaMask work without a WalletConnect project. Mobile wallets need a real ID.
  projectId: WC_PROJECT_ID ?? "not-configured",
  chains: [NETWORK],
  transports: { [NETWORK.id]: http(RPC_URL) },
  ssr: true,
});
