// Copied from the agreed ISprintEscrow.sol. tests/abi.test.ts compares it with contracts/abi when that exists.
import { parseAbi } from "viem";

export const escrowAbi = parseAbi([
  "struct SprintTerms { address user; address agent; uint8 hiringType; uint8 arbitrator; uint64 deadline; uint64 fundBy; uint32 reviewPeriod; bytes32 roadmapHash; uint256 nonce; uint256[] taskCosts; }",
  "function fundSprint(SprintTerms terms, bytes agentSignature) returns (uint256 sprintId)",
  "function cancelTerms(uint256 nonce)",
  "function submitTask(uint256 sprintId, uint256 taskIndex, bytes32 evidenceHash)",
  "function quit(uint256 sprintId)",
  "function endSprint(uint256 sprintId)",
  "function approvePayment(uint256 sprintId)",
  "function release(uint256 sprintId)",
  "function raiseDispute(uint256 sprintId, uint256 userSplit, string evidenceUri) payable",
  "function acceptSplit(uint256 sprintId)",
  "function replyToDispute(uint256 sprintId, uint256 agentSplit, string evidenceUri) payable returns (uint256 disputeId)",
  "function openCaseWithoutReply(uint256 sprintId) payable returns (uint256 disputeId)",
  "function submitEvidence(uint256 sprintId, string evidenceUri)",
  "function withdraw(address to)",
  "function requiredStake(uint256 sprintId) view returns (uint256)",
  "function withdrawable(address account) view returns (uint256)",
  "function withdrawableXdai(address account) view returns (uint256)",
  "error UnknownSprint()",
  "error InvalidTerms()",
  "error InvalidSignature()",
  "error NonceUsed()",
  "error FundingClosed()",
  "error NotUser()",
  "error NotAgent()",
  "error NotArbitrator()",
  "error WrongStatus(uint8 current)",
  "error DeadlinePassed()",
  "error DeadlineNotReached()",
  "error ReviewOver()",
  "error ReviewNotOver()",
  "error UnknownTask()",
  "error InvalidEvidence()",
  "error InvalidSplit()",
  "error ReplyPeriodOver()",
  "error ReplyPeriodNotOver()",
  "error NotStaked()",
  "error StakeTooLow(uint256 required)",
  "error NothingToWithdraw()",
  "error NewSprintsArePaused()",
  "error TransferFailed()",
]);

/** The project's own test token. Anyone can mint it, and it has no value. */
export const usdcAbi = parseAbi([
  "function balanceOf(address account) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function mint(address to, uint256 amount)",
]);

export const mockArbitratorAbi = parseAbi([
  "function giveRuling(uint256 disputeId, uint256 ruling)",
  "function owner() view returns (address)",
]);

/** The field order is the order in ISprintEscrow.sol. Changing it breaks every signature. */
export const termsTypes = {
  SprintTerms: [
    { name: "user", type: "address" },
    { name: "agent", type: "address" },
    { name: "hiringType", type: "uint8" },
    { name: "arbitrator", type: "uint8" },
    { name: "deadline", type: "uint64" },
    { name: "fundBy", type: "uint64" },
    { name: "reviewPeriod", type: "uint32" },
    { name: "roadmapHash", type: "bytes32" },
    { name: "nonce", type: "uint256" },
    { name: "taskCosts", type: "uint256[]" },
  ],
} as const;
