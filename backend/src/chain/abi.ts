import { parseAbi } from 'viem'

// The parts of the published contract ABI (contracts/abi/SprintEscrow.json) that the backend uses.
// test/abi.test.ts compares the two.
export const escrowAbi = parseAbi([
  'struct SprintView { address user; address agent; uint8 hiringType; uint8 status; address arbitrator; uint64 deadline; uint32 reviewPeriod; uint64 reviewEndsAt; bytes32 roadmapHash; uint256 jobCost; uint256 platformFee; uint256 submittedAmount; uint16 taskCount; uint16 submittedCount; }',
  'event SprintFunded(uint256 indexed sprintId, address indexed user, address indexed agent, bytes32 roadmapHash, uint256 jobCost, uint256 platformFee)',
  'event TaskSubmitted(uint256 indexed sprintId, uint256 indexed taskIndex, bytes32 evidenceHash)',
  'event SprintEnded(uint256 indexed sprintId, uint8 reason, uint256 submittedAmount, uint256 refundedAmount, uint64 reviewEndsAt)',
  'event SprintRefunded(uint256 indexed sprintId, uint256 amount)',
  'event PaymentReleased(uint256 indexed sprintId, address indexed agent, uint256 amount, bool approvedByUser)',
  'event DisputeRaised(uint256 indexed sprintId, address indexed arbitrator, uint256 amount, uint256 userSplit, uint256 userStake, uint64 replyEndsAt, string evidenceUri)',
  'event SplitAccepted(uint256 indexed sprintId, uint256 agentAmount, uint256 userAmount)',
  'event CaseOpened(uint256 indexed sprintId, address indexed arbitrator, uint256 indexed disputeId, uint256 userSplit, uint256 agentSplit, uint256 jurorFee, bool agentReplied)',
  'event Evidence(address indexed _arbitrator, uint256 indexed _evidenceGroupID, address indexed _party, string _evidence)',
  'event DisputeResolved(uint256 indexed sprintId, uint256 indexed disputeId, uint256 ruling, uint256 agentAmount, uint256 userAmount, uint256 agentStakeReturned, uint256 userStakeReturned)',
  'event TermsCancelled(address indexed agent, uint256 indexed nonce)',
  'function getSprint(uint256 sprintId) view returns (SprintView)',
  'function arbitrationCost(uint256 sprintId) view returns (uint256)',
  'function requiredStake(uint256 sprintId) view returns (uint256)',
  'function isNonceUsed(address agent, uint256 nonce) view returns (bool)',
  'function klerosArbitrator() view returns (address)',
  'function mockArbitrator() view returns (address)',
  'function endSprint(uint256 sprintId)',
  'function release(uint256 sprintId)',
  'function openCaseWithoutReply(uint256 sprintId) payable returns (uint256)',
  // So that the log can say why a call was refused.
  'error WrongStatus(uint8 current)', 'error DeadlineNotReached()', 'error ReviewNotOver()', 'error ReplyPeriodNotOver()', 'error StakeTooLow(uint256 required)',
])

// Kleros v1 on Gnosis: xKlerosLiquid at 0x9C1dA9A04925bDfDedf0f6421bC7EEa8305F9002.
export const klerosLiquidAbi = parseAbi([
  'function disputes(uint256) view returns (uint96 subcourtID, address arbitrated, uint256 numberOfChoices, uint8 period, uint256 lastPeriodChange, uint256 drawsInRound, uint256 commitsInRound, bool ruled)',
  'function currentRuling(uint256 _disputeID) view returns (uint256 ruling)',
])

/** EIP-712 type the agent signs. The field order is the order in ISprintEscrow.sol. */
export const sprintTermsTypes = {
  SprintTerms: [
    { name: 'user', type: 'address' },
    { name: 'agent', type: 'address' },
    { name: 'hiringType', type: 'uint8' },
    { name: 'arbitrator', type: 'uint8' },
    { name: 'deadline', type: 'uint64' },
    { name: 'fundBy', type: 'uint64' },
    { name: 'reviewPeriod', type: 'uint32' },
    { name: 'roadmapHash', type: 'bytes32' },
    { name: 'nonce', type: 'uint256' },
    { name: 'taskCosts', type: 'uint256[]' },
  ],
} as const
