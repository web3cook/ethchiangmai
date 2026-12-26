// The one place that names the network and explains the money. Screens and settings read from here.
import { gnosis } from "viem/chains";
import type { Chain } from "viem";
import { CHAIN_ID, DATA_MODE, RPC_URL } from "@/lib/config";

/** A local copy of Gnosis has its own number, so a wallet cannot mistake it for the real network. */
export const FORK_ID = 1_000_100;

/** Stops the app on a wrong setting, because the wrong network could cost real money. */
export function networkFor(chainId: string | undefined, rpcUrl: string | undefined): Chain {
  const id = chainId?.trim() || String(gnosis.id);
  if (id === String(gnosis.id)) return gnosis;
  if (id !== String(FORK_ID))
    throw new Error(`NEXT_PUBLIC_CHAIN_ID is "${id}". Use ${gnosis.id} for Gnosis or ${FORK_ID} for the local copy of it.`);
  if (!rpcUrl?.trim())
    throw new Error("NEXT_PUBLIC_RPC_URL is missing. The local copy of Gnosis needs the address of its own node.");
  return {
    ...gnosis,
    id: FORK_ID,
    name: "Gnosis fork (local test copy)",
    testnet: true,
    blockExplorers: undefined,
    rpcUrls: { default: { http: [rpcUrl.trim()] } },
  };
}

export const NETWORK = networkFor(CHAIN_ID, RPC_URL);
export const NETWORK_NAME = NETWORK.name;
/** True when the app uses the local copy, where nothing has value and links to public sites would show other data. */
export const LOCAL_COPY = DATA_MODE === "live" && NETWORK.id === FORK_ID;

/** What the hire form starts on in demo mode. Real Gnosis has the real Kleros. The simulation offers only the mock. */
export const DEFAULT_ARBITRATOR: "mock" | "kleros" = DATA_MODE === "live" && !LOCAL_COPY ? "kleros" : "mock";

/** Pays for jobs and platform fees. It is this project's own test token, not Circle's USDC. */
export const TOKEN = "test USDC";
export const TOKEN_DECIMALS = 6;
/** What the button in the header adds to a wallet. */
export const TOKEN_GIFT = 10_000n * 10n ** BigInt(TOKEN_DECIMALS);

/** Pays for dispute stakes and transactions. It is the network's own coin, with 18 decimals. */
export const COIN = "xDAI";

export const TOKEN_NOTE = "Test USDC is this project's own token. It has no value, and wallets show it as tUSDC.";

const COPY_NOTE = `This is a local copy of Gnosis. Its ${COIN} and test USDC have no value.`;

/** Shown wherever xDAI is about to move. Null in the simulation, which has its own banner. */
export const REAL_MONEY =
  DATA_MODE !== "live" ? null : LOCAL_COPY ? COPY_NOTE : `This is real money: 1 ${COIN} is worth about 1 US dollar.`;

export const MONEY_NOTE =
  LOCAL_COPY
    ? `Unaudited prototype. ${COPY_NOTE}`
    : DATA_MODE === "live"
    ? `Unaudited prototype on ${NETWORK_NAME}. Jobs are paid in test USDC, which has no value. Dispute stakes and network fees are paid in ${COIN}, which is real money.`
    : "Unaudited prototype. Nothing here uses a real network or real money.";

/** What to do when the wallet holds too little. */
export const GET_TOKENS = "Press “get test USDC” at the top of the page, then try again.";
export const topUp = (wallet = "<your wallet address>"): string =>
  LOCAL_COPY
    ? `To add free ${COIN}, run this in the project folder, then try again: docker compose exec gnosis-fork fork fund ${wallet}`
    : `Add ${COIN} on ${NETWORK_NAME} to it, then try again.`;
