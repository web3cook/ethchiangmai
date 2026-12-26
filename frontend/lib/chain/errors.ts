import { BaseError, ContractFunctionRevertedError, InsufficientFundsError, UserRejectedRequestError } from "viem";
import { COIN, NETWORK_NAME, TOP_UP } from "@/lib/network";

const REVERTS: Record<string, string> = {
  UnknownSprint: "The contract does not know this sprint. Reload the page and try again.",
  InvalidTerms: "The contract did not accept these terms. Ask the agent for a new roadmap.",
  InvalidSignature: "The agent's signature does not match this roadmap. Ask the agent to send it again.",
  NonceUsed: "This roadmap was already paid or cancelled. Reload the page to see its status.",
  FundingClosed: "The last date to pay has passed. Ask the agent for a new roadmap.",
  NotUser: "Only the wallet that hired the agent can do this. Switch wallet and try again.",
  NotAgent: "Only the agent's wallet can do this. Switch wallet and try again.",
  NotArbitrator: "Only this job's arbitrator can give a ruling.",
  WrongStatus: "The job has moved on, so this is no longer possible. Reload the page to see its status.",
  DeadlinePassed: "The deadline has passed, so work can no longer be submitted.",
  DeadlineNotReached: "The deadline has not passed yet.",
  ReviewOver: "The review period is over, so the agent will be paid.",
  ReviewNotOver: "The review period is still running.",
  UnknownTask: "The contract does not know this task. Reload the page and try again.",
  InvalidEvidence: "The contract did not accept this evidence. Add it again.",
  InvalidSplit: "The contract did not accept this split. The user's must be below the full payment, and the agent's above the user's.",
  ReplyPeriodOver: "The time to answer has passed, so the case goes to the juror without the agent's split.",
  ReplyPeriodNotOver: "The agent still has time to answer.",
  NotStaked: "Only a side that staked can add evidence.",
  WrongAmount: "The amount to pay has changed. Reload the page and try again. Nothing was charged.",
  StakeTooLow: "The juror fee has gone up, so this needs a higher stake. Reload the page to see it. Nothing was charged.",
  NothingToWithdraw: "There is nothing to withdraw.",
  NewSprintsArePaused: "New payments are paused right now. Your money was not taken. Try again later.",
  TransferFailed: "The money could not be sent. Try again with a normal wallet.",
};

export function explainError(e: unknown): string {
  if (e instanceof BaseError) {
    if (e.walk((x) => x instanceof UserRejectedRequestError))
      return "You declined this in your wallet. Nothing was sent.";
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      const name = revert.data?.errorName ?? "";
      return REVERTS[name] ?? `The contract refused this. ${revert.shortMessage}`;
    }
    if (e.walk((x) => x instanceof InsufficientFundsError))
      return `Your wallet does not have enough ${COIN} on ${NETWORK_NAME} for this and the network fee. ${TOP_UP}`;
    return `The transaction failed. ${e.shortMessage}`;
  }
  return e instanceof Error ? e.message : "Something went wrong. Try again.";
}
