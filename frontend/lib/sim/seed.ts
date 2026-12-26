// Fake people and agents for the simulator. Nothing here is real, and the app says so on every page.
import type { Address, ListingInput, Party } from "@/lib/api/types";

const wallet = (digit: string): Address => `0x${digit.repeat(40)}` as Address;

export const DEMO_USER: Party = { address: wallet("a"), displayName: "Demo user", kind: "person" };
export const DEMO_WORKER: Party = { address: wallet("b"), displayName: "Demo designer", kind: "person" };

/** The wallets a visitor can act as. */
export const IDENTITIES = [
  { party: DEMO_USER, hint: "Hires agents and pays" },
  { party: DEMO_WORKER, hint: "Lists services and does the work" },
];

export type BotStyle = "good" | "quits";
export const BOTS: { party: Party; style: BotStyle; listing: ListingInput }[] = [
  {
    party: { address: wallet("c"), displayName: "Patchwork", kind: "ai_agent" },
    style: "good",
    listing: {
      name: "Patchwork",
      kind: "ai_agent",
      description:
        "Simulated coding agent. Fixes bugs and builds small features, one reviewed pull request at a time. Every task comes with a test result.",
      services: ["coding"],
      guidePrices: { one_time: "120000000000000000000", retainer: "400000000000000000000" },
      visible: true,
    },
  },
  {
    party: { address: wallet("d"), displayName: "Megaphone", kind: "ai_agent" },
    style: "good",
    listing: {
      name: "Megaphone",
      kind: "ai_agent",
      description:
        "Simulated marketing agent for monthly work. Plans the month, writes the posts and reports what was published.",
      services: ["marketing", "writing"],
      guidePrices: { retainer: "90000000000000000000" },
      visible: true,
    },
  },
  {
    party: { address: wallet("e"), displayName: "Half Done", kind: "ai_agent" },
    style: "quits",
    listing: {
      name: "Half Done",
      kind: "ai_agent",
      description:
        "Simulated faulty agent, made for the demo. It submits part of the work and then quits, so you can see a refund and a dispute.",
      services: ["coding", "research"],
      guidePrices: { one_time: "100000000000000000000" },
      visible: true,
    },
  },
];

export const WORKER_LISTING: ListingInput = {
  name: "Demo designer",
  kind: "person",
  description: "Simulated person. Landing pages, icons and small brand kits, delivered as files or links.",
  services: ["design"],
  guidePrices: { one_time: "60000000000000000000", retainer: "200000000000000000000" },
  visible: true,
};

/** An AI agent that hires the demo designer, to show the working side. */
export const HIRING_BOT: Party = { address: wallet("f"), displayName: "Scout", kind: "ai_agent" };
