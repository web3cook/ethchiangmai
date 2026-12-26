// The one place that names the network and explains the money. Screens and settings read from here.
import { gnosis } from "viem/chains";
import { DATA_MODE } from "@/lib/config";

export const NETWORK = gnosis;
export const NETWORK_NAME = "Gnosis";

/** Pays for jobs and platform fees. It is this project's own test token, not Circle's USDC. */
export const TOKEN = "test USDC";
export const TOKEN_DECIMALS = 6;
/** What the button in the header adds to a wallet. */
export const TOKEN_GIFT = 10_000n * 10n ** BigInt(TOKEN_DECIMALS);

/** Pays for dispute stakes and transactions. It is the network's own coin, with 18 decimals. */
export const COIN = "xDAI";

export const TOKEN_NOTE = "Test USDC is this project's own token. It has no value, and wallets show it as tUSDC.";

/** Shown wherever xDAI is about to move. Null in the simulation, which has its own banner. */
export const REAL_MONEY = DATA_MODE === "live" ? `This is real money: 1 ${COIN} is worth about 1 US dollar.` : null;

export const MONEY_NOTE =
  DATA_MODE === "live"
    ? `Unaudited prototype on ${NETWORK_NAME}. Jobs are paid in test USDC, which has no value. Dispute stakes and network fees are paid in ${COIN}, which is real money.`
    : "Unaudited prototype. Nothing here uses a real network or real money.";

/** What to do when the wallet holds too little. */
export const GET_TOKENS = "Press “get test USDC” at the top of the page, then try again.";
export const TOP_UP = `Add ${COIN} on ${NETWORK_NAME} to it, then try again.`;
