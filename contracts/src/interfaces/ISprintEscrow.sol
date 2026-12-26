// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IArbitrable, IEvidence} from "./IKlerosV1.sol";

/// @title ISprintEscrow
/// @notice The agreed interface of the escrow. This file has no logic in it.
///
/// Rules that apply everywhere:
/// - Two currencies. Job costs, platform fees and splits are in test USDC units (6 decimals, no value).
///   Dispute stakes and the juror fee are in wei of native xDAI (18 decimals, real money).
/// - Times are Unix seconds. The last second of a period still counts as in time.
/// - Task indexes start at 0 and follow the order of `taskCosts`.
/// - Sprint IDs start at 1. An unknown sprint ID reverts with `UnknownSprint`.
/// - A "split" is one number: how much of the submitted amount goes to the agent. The user gets the rest.
///
/// How a dispute goes:
/// 1. `raiseDispute`: the user proposes a split and stakes the juror fee. No Kleros case exists yet.
/// 2. The agent has until `replyEndsAt` to do one of these:
///    - `acceptSplit`: the user's split is paid out at once and the user's stake goes back. No juror.
///    - `replyToDispute`: the agent proposes a higher split and stakes the same amount. This opens the case.
/// 3. If the agent does neither, anyone can call `openCaseWithoutReply` after `replyEndsAt`. The user's
///    stake pays the juror, and the agent's side of the case is the full submitted amount.
/// 4. The juror picks one side, and the arbitrator calls `rule`:
///    - 1: the user's split applies.
///    - 2: the agent's split applies.
///    - 0, or anything above 2: no decision. The submitted amount is split 50/50.
/// 5. The juror fee comes out of the stakes. What is left goes to the winner first, up to that side's own
///    stake, then to the other side. With no decision, it is shared equally by the sides that staked.
///
/// `rule` can only be called by the sprint's own arbitrator, and once for each case. After those checks it
/// never reverts, because a revert would block the ruling. There is no appeal: Kleros v1 only accepts an
/// appeal from this contract, and this contract has no function for it.
///
/// For ERC-1497, the evidence group ID is the sprint ID and the meta-evidence ID is always 0.
interface ISprintEscrow is IArbitrable, IEvidence {
    // ---------------------------------------------------------------- Types

    enum HiringType {
        OneTime, // 0
        Retainer // 1
    }

    /// @dev Both addresses are fixed when the escrow is deployed.
    enum ArbitratorKind {
        Kleros, // 0
        Mock // 1
    }

    enum SprintStatus {
        None, // 0, does not exist
        Active, // 1, shown to users as "Funded"
        InReview, // 2
        Disputed, // 3, the case is with the arbitrator
        Paid, // 4, final
        Refunded, // 5, final, nothing was submitted
        Resolved, // 6, final, a ruling or an accepted split divided the payment
        AwaitingAgent // 7, the user raised a dispute and the agent has not replied yet
    }

    enum EndReason {
        AllSubmitted, // 0
        DeadlinePassed, // 1
        AgentQuit // 2
    }

    /// @notice What the agent signs with EIP-712, and what the user agrees to by funding.
    /// @dev EIP-712 domain: name "SprintEscrow", version "1", the chain ID and the escrow address.
    ///      The field order here is the field order of the signed type.
    struct SprintTerms {
        address user;
        address agent;
        HiringType hiringType;
        ArbitratorKind arbitrator;
        uint64 deadline; // work must be submitted at or before this time
        uint64 fundBy; // the user cannot fund after this time, must be before `deadline`
        uint32 reviewPeriod; // shortest review, in seconds. 259200 for the normal 3 days
        bytes32 roadmapHash; // keccak256 of the roadmap's canonicalJson
        uint256 nonce; // used once per agent
        uint256[] taskCosts; // 1 to 50 tasks, each above zero
    }

    struct SprintView {
        address user;
        address agent;
        HiringType hiringType;
        SprintStatus status;
        address arbitrator;
        uint64 deadline;
        uint32 reviewPeriod;
        uint64 reviewEndsAt; // 0 until the sprint ends. The later of the deadline and the end plus `reviewPeriod`
        bytes32 roadmapHash;
        uint256 jobCost; // sum of all task costs
        uint256 platformFee; // already paid, never refunded
        uint256 submittedAmount; // cost of the tasks submitted so far
        uint16 taskCount;
        uint16 submittedCount;
    }

    struct DisputeView {
        uint64 replyEndsAt; // the agent's last second to reply, 0 if no dispute was raised
        bool agentReplied; // the agent proposed a split and staked
        bool caseOpened; // `disputeId` only means something when this is true
        uint256 disputeId; // the arbitrator's own number, and 0 is a real one
        uint256 userSplit; // what the user proposed for the agent
        uint256 agentSplit; // what the agent proposed, or the full submitted amount without a reply. 0 before the case
        uint256 userStake;
        uint256 agentStake;
        uint256 stakesLeft; // held here now, after the juror fee was paid
        string userEvidenceUri;
        string agentEvidenceUri; // empty without a reply
    }

    struct TaskView {
        uint256 cost;
        bytes32 evidenceHash; // 0 until the task is submitted
        uint64 submittedAt; // time of the latest submission
    }

    // --------------------------------------------------------------- Events

    /// @dev The backend matches this to its own sprint by `roadmapHash`, which is different for
    ///      every roadmap version.
    event SprintFunded(
        uint256 indexed sprintId,
        address indexed user,
        address indexed agent,
        bytes32 roadmapHash,
        uint256 jobCost,
        uint256 platformFee
    );

    /// @dev Emitted again when the agent replaces the evidence.
    event TaskSubmitted(uint256 indexed sprintId, uint256 indexed taskIndex, bytes32 evidenceHash);

    /// @dev Always emitted once per sprint. If nothing was submitted, SprintRefunded follows and
    ///      `reviewEndsAt` is 0.
    event SprintEnded(
        uint256 indexed sprintId, EndReason reason, uint256 submittedAmount, uint256 refundedAmount, uint64 reviewEndsAt
    );

    /// @dev The sprint closed with nothing submitted, and the full job cost went back to the user.
    event SprintRefunded(uint256 indexed sprintId, uint256 amount);

    /// @param approvedByUser False when the review period ended without a dispute.
    event PaymentReleased(uint256 indexed sprintId, address indexed agent, uint256 amount, bool approvedByUser);

    /// @dev The user's step. No arbitrator case exists yet.
    /// @param amount The cost of every submitted task, which is what the two sides disagree about.
    event DisputeRaised(
        uint256 indexed sprintId,
        address indexed arbitrator,
        uint256 amount,
        uint256 userSplit,
        uint256 userStake,
        uint64 replyEndsAt,
        string evidenceUri
    );

    /// @dev The agent accepted the user's split, and the dispute is over without a juror.
    event SplitAccepted(uint256 indexed sprintId, uint256 agentAmount, uint256 userAmount);

    /// @dev The case is now with the arbitrator. The ERC-1497 Dispute and Evidence events follow.
    /// @param agentReplied False when the agent did not reply in time.
    event CaseOpened(
        uint256 indexed sprintId,
        address indexed arbitrator,
        uint256 indexed disputeId,
        uint256 userSplit,
        uint256 agentSplit,
        uint256 jurorFee,
        bool agentReplied
    );

    /// @param ruling 0, 1 or 2. A number above 2 is recorded here as 0.
    /// @param agentAmount Payment only, without returned stake.
    event DisputeResolved(
        uint256 indexed sprintId,
        uint256 indexed disputeId,
        uint256 ruling,
        uint256 agentAmount,
        uint256 userAmount,
        uint256 agentStakeReturned,
        uint256 userStakeReturned
    );

    event TermsCancelled(address indexed agent, uint256 indexed nonce);

    /// @dev A transfer failed, so the money waits here for `withdraw`. One of the two amounts is 0.
    event WithdrawalCredited(address indexed account, uint256 usdcAmount, uint256 xdaiAmount);
    event Withdrawn(address indexed account, address indexed to, uint256 usdcAmount, uint256 xdaiAmount);

    /// @dev The owner stopped or restarted new sprints. Funded sprints are not affected.
    event NewSprintsPauseSet(bool paused);

    // --------------------------------------------------------------- Errors

    error UnknownSprint();
    error InvalidTerms(); // zero address, user is the agent, bad task count, zero cost or bad times
    error InvalidSignature();
    error NonceUsed(); // already funded or cancelled
    error FundingClosed(); // `fundBy` has passed
    error NotUser();
    error NotAgent();
    error NotArbitrator();
    error WrongStatus(SprintStatus current);
    error DeadlinePassed();
    error DeadlineNotReached();
    error ReviewOver();
    error ReviewNotOver();
    error UnknownTask();
    error InvalidEvidence(); // empty hash, or a link that is empty, over 500 bytes or not a plain URL
    error InvalidSplit(); // user: must be below the submitted amount. Agent: above the user's, up to the submitted amount
    error ReplyPeriodOver();
    error ReplyPeriodNotOver();
    error NotStaked(); // only a side that staked can add evidence
    error StakeTooLow(uint256 required);
    error NothingToWithdraw();
    error NewSprintsArePaused();
    error TransferFailed();

    // --------------------------------------------------------- Before funding

    /// @notice The user funds a sprint. The caller must be `terms.user`, and must first approve this
    ///         contract to take the job cost plus the platform fee in test USDC.
    /// @dev Checks the agent's signature, takes both amounts, and sends the fee to the platform.
    ///      Reverts while new sprints are paused.
    function fundSprint(SprintTerms calldata terms, bytes calldata agentSignature) external returns (uint256 sprintId);

    /// @notice The agent makes its own signed terms unusable, for example after sending a new
    ///         roadmap version. Has no effect on a funded sprint.
    function cancelTerms(uint256 nonce) external;

    // ----------------------------------------------------- While work is active

    /// @notice The agent submits a task, or replaces its evidence. Allowed until the sprint ends.
    /// @dev Submitting the last open task ends the sprint in the same transaction.
    function submitTask(uint256 sprintId, uint256 taskIndex, bytes32 evidenceHash) external;

    /// @notice The agent ends the sprint early. Tasks that were not submitted are refunded.
    function quit(uint256 sprintId) external;

    /// @notice Ends a sprint whose deadline has passed. Anyone can call it.
    /// @dev The review period counts from the deadline, not from this call, so a late call does not
    ///      delay the agent's payment.
    function endSprint(uint256 sprintId) external;

    // ------------------------------------------------------------ During review

    /// @notice The user pays the agent for every submitted task.
    function approvePayment(uint256 sprintId) external;

    /// @notice Pays the agent after `reviewEndsAt` if there was no dispute. Anyone can call it. This is never
    ///         before the deadline, even if the agent finished early or quit.
    function release(uint256 sprintId) external;

    // ----------------------------------------------------------------- Disputes

    /// @notice The user disputes the payment during the review period, once per sprint.
    /// @dev Send at least `requiredStake(sprintId)` in xDAI. Anything above it is returned.
    /// @param userSplit How much the agent should get, from 0 to just below the submitted amount. To pay it all,
    ///        use `approvePayment`.
    /// @param evidenceUri Link to an ERC-1497 evidence JSON file (`name`, `description`, `fileURI`). Use
    ///        `/ipfs/<hash>`, because Kleros's tools read from IPFS. URL characters only.
    function raiseDispute(uint256 sprintId, uint256 userSplit, string calldata evidenceUri) external payable;

    /// @notice The agent takes the user's split. Possible until the case is opened, even after `replyEndsAt`.
    function acceptSplit(uint256 sprintId) external;

    /// @notice The agent proposes its own split and stakes, which sends the case to the arbitrator.
    /// @dev Send at least `requiredStake(sprintId)` in xDAI. Anything above it is returned.
    /// @param agentSplit Above the user's split, and at most the submitted amount.
    function replyToDispute(uint256 sprintId, uint256 agentSplit, string calldata evidenceUri)
        external
        payable
        returns (uint256 disputeId);

    /// @notice Sends the case to the arbitrator when the agent did not reply in time. Anyone can call it.
    /// @dev Send nothing, unless the juror fee went up since the dispute was raised. Then
    ///      `requiredStake(sprintId)` is the difference to send, and it is not returned to the caller.
    function openCaseWithoutReply(uint256 sprintId) external payable returns (uint256 disputeId);

    /// @notice Either side adds evidence while the case is open. Only a side that staked can do this.
    /// @dev Jurors may ignore evidence sent after the court's evidence period.
    function submitEvidence(uint256 sprintId, string calldata evidenceUri) external;

    // ----------------------------------------------------------------- Balances

    /// @notice Collects test USDC and xDAI that could not be sent directly to the caller.
    /// @param to Where to send it, for a caller that cannot receive it itself.
    function withdraw(address payable to) external;

    // -------------------------------------------------------------------- Owner

    /// @notice Stops new sprints only. Funded sprints carry on, including payment and disputes.
    function pauseNewSprints(bool paused) external;

    // -------------------------------------------------------------------- Views

    function getSprint(uint256 sprintId) external view returns (SprintView memory);

    function getTask(uint256 sprintId, uint256 taskIndex) external view returns (TaskView memory);

    /// @notice The platform fee for a job of this type and cost.
    function platformFee(HiringType hiringType, uint256 jobCost) external view returns (uint256);

    /// @notice All zero and empty until the user raises a dispute.
    function getDispute(uint256 sprintId) external view returns (DisputeView memory);

    /// @notice What the next step of a dispute costs now, in wei of xDAI.
    /// @dev In review: the user's stake. Awaiting the agent, in time: the agent's stake. Awaiting the agent,
    ///      after `replyEndsAt`: what `openCaseWithoutReply` needs, normally 0. Any other status: 0.
    function requiredStake(uint256 sprintId) external view returns (uint256);

    /// @notice The current juror fee for this sprint's arbitrator.
    function arbitrationCost(uint256 sprintId) external view returns (uint256);

    /// @notice Finds the sprint for a case, or 0. The arbitrator is needed because Kleros and the mock
    ///         can both use the same dispute number.
    function sprintOfDispute(address arbitrator, uint256 disputeId) external view returns (uint256 sprintId);

    /// @notice The facts of a Kleros case, for jurors to check against the evidence.
    /// @dev Covers Kleros cases only, not the mock. Reverts for an unknown dispute.
    function klerosDisputeFacts(uint256 disputeId)
        external
        view
        returns (
            address user,
            address agent,
            uint256 amount,
            uint256 userSplit,
            uint256 agentSplit,
            bool agentReplied,
            bytes32 roadmapHash
        );

    /// @notice The exact hash the agent signs. Useful for checking a signature before funding.
    function hashTerms(SprintTerms calldata terms) external view returns (bytes32);

    function isNonceUsed(address agent, uint256 nonce) external view returns (bool);

    /// @notice Test USDC waiting for `withdraw`.
    function withdrawable(address account) external view returns (uint256);

    /// @notice xDAI waiting for `withdraw`.
    function withdrawableXdai(address account) external view returns (uint256);

    function newSprintsPaused() external view returns (bool);

    /// @notice The test USDC token.
    function usdc() external view returns (address);

    function klerosArbitrator() external view returns (address);

    function mockArbitrator() external view returns (address);

    function feeRecipient() external view returns (address);
}
