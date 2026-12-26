// The one place that names the network and explains the money. Screens and settings read from here.
import { gnosis } from "viem/chains";
import { DATA_MODE } from "@/lib/config";

export const NETWORK = gnosis;
export const NETWORK_NAME = "Gnosis";
/** Pays for jobs, stakes and transactions. It is the network's own coin, with 18 decimals. */
export const COIN = "xDAI";

/** Shown wherever money is about to move. Null in the simulation, which has its own banner. */
export const REAL_MONEY = DATA_MODE === "live" ? `This is real money: 1 ${COIN} is worth about 1 US dollar.` : null;

export const MONEY_NOTE =
  DATA_MODE === "live"
    ? `Unaudited prototype on ${NETWORK_NAME}. Payments, stakes and network fees are real money.`
    : "Unaudited prototype. Nothing here uses a real network or real money.";

/** What to do when the wallet holds too little to pay. */
export const TOP_UP = `Add ${COIN} on ${NETWORK_NAME} to it, then try again.`;
