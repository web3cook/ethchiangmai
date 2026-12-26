import type { Funding, Hex, RulingChoice, SprintTerms } from "@/lib/api/types";
import { NETWORK_NAME } from "@/lib/network";

/** What is happening now, so the screen can say it. Paying can take two transactions: allow, then pay. */
export type TxStep =
  | "switching"
  | "preparing"
  | "allowing"
  | "allowSent"
  | "between"
  | "paying"
  | "paySent"
  | "signing"
  | "confirming"
  | "syncing";
export type OnStep = (step: TxStep) => void;

interface StepInfo {
  /** Short, for the button. */
  label: string;
  /** Full sentence, for the loader. */
  text: string;
  /** Who the app is waiting for. It decides what to say when the wait is long. */
  waitsFor: "app" | "wallet" | "network";
  /** Which of the two payment transactions this belongs to. */
  part?: 1 | 2;
}

export const STEPS: Record<TxStep, StepInfo> = {
  switching: { label: "Switching network…", text: `Switch to ${NETWORK_NAME} in your wallet.`, waitsFor: "wallet" },
  preparing: { label: "Preparing…", text: "Preparing the transaction. Your wallet will open next.", waitsFor: "app" },
  allowing: { label: "Confirm in your wallet…", text: "Step 1 of 2. Allow the payment in your wallet.", waitsFor: "wallet", part: 1 },
  allowSent: { label: "Confirming…", text: "Step 1 of 2. Waiting for the network to confirm. Your wallet will open again after this.", waitsFor: "network", part: 1 },
  between: { label: "Preparing…", text: "Step 1 of 2 done. Preparing the payment, your wallet will open again.", waitsFor: "app", part: 2 },
  paying: { label: "Confirm in your wallet…", text: "Step 2 of 2. Confirm the payment in your wallet.", waitsFor: "wallet", part: 2 },
  paySent: { label: "Confirming…", text: "Step 2 of 2. Payment sent. Waiting for the network to confirm it.", waitsFor: "network", part: 2 },
  signing: { label: "Confirm in your wallet…", text: "Confirm in your wallet.", waitsFor: "wallet" },
  confirming: { label: "Confirming…", text: "Sent. Waiting for the network to confirm it.", waitsFor: "network" },
  syncing: { label: "Updating…", text: "Confirmed on the network. Updating this page.", waitsFor: "app" },
};

/** Shown under the loader when a step takes long. */
export const SLOW_AFTER = 20_000;
export const SLOW_TEXT: Record<StepInfo["waitsFor"], string> = {
  app: "This is taking longer than usual. Please keep this page open.",
  wallet: "Still waiting for your wallet. If no window opened, open the wallet yourself and look for a request.",
  network: "This is taking longer than usual. Please keep this page open, and do not send it again.",
};

/** Everything the app does with a wallet. Sprint IDs here are the contract's own numbers. */
export interface Chain {
  /** Test USDC, which pays for jobs. */
  balance(): Promise<bigint>;
  /** xDAI, which pays for stakes and transactions. */
  coinBalance(): Promise<bigint>;
  /** Gives this wallet free test USDC. */
  getTestUsdc(on: OnStep): Promise<void>;
  /** Money that could not be sent directly and waits in the escrow. */
  withdrawable(): Promise<{ token: bigint; coin: bigint }>;
  withdraw(on: OnStep): Promise<void>;

  signTerms(terms: SprintTerms): Promise<Hex>;
  cancelTerms(nonce: string, on: OnStep): Promise<void>;
  fund(funding: Funding, on: OnStep): Promise<void>;

  submitTask(sprintId: string, taskIndex: number, evidenceHash: Hex, on: OnStep): Promise<void>;
  quit(sprintId: string, on: OnStep): Promise<void>;
  endSprint(sprintId: string, on: OnStep): Promise<void>;

  approvePayment(sprintId: string, on: OnStep): Promise<void>;
  release(sprintId: string, on: OnStep): Promise<void>;
  /** What the next step of a dispute costs now, in wei: the stake of the side whose turn it is. */
  requiredStake(sprintId: string): Promise<bigint>;
  /** The user proposes a split and stakes. Fails if the stake has gone up since the user saw it. */
  raiseDispute(sprintId: string, toAgent: bigint, evidenceUri: string, stake: bigint, on: OnStep): Promise<void>;
  /** The agent takes the user's split. It is paid out at once, without a juror. */
  acceptSplit(sprintId: string, on: OnStep): Promise<void>;
  /** The agent proposes a higher split and stakes. The case then goes to the juror. */
  answerDispute(sprintId: string, toAgent: bigint, evidenceUri: string, stake: bigint, on: OnStep): Promise<void>;
  /** Sends the case to the juror when the agent did not answer in time. Anyone may do this. */
  openCase(sprintId: string, on: OnStep): Promise<void>;
  submitEvidence(sprintId: string, evidenceUri: string, on: OnStep): Promise<void>;
  /** Only the mock arbitrator's owner may give the demo ruling. */
  isMockArbitrator(): Promise<boolean>;
  giveMockRuling(disputeId: string, ruling: RulingChoice, on: OnStep): Promise<void>;
}
