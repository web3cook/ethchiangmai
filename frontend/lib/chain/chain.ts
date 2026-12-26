import type { Funding, Hex, RulingChoice, SprintTerms } from "@/lib/api/types";
import { NETWORK_NAME } from "@/lib/network";

/** What the wallet is doing now, so the screen can say it. */
export type TxStep = "switching" | "allowing" | "signing" | "confirming";
export type OnStep = (step: TxStep) => void;

export const STEP_LABEL: Record<TxStep, string> = {
  switching: `Switching to ${NETWORK_NAME}…`,
  allowing: "Step 1 of 2: allow the payment in your wallet…",
  signing: "Confirm in your wallet…",
  confirming: "Confirming…",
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
