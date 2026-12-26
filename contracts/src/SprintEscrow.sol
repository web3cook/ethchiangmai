// SPDX-License-Identifier: MIT
//
// The early release, release by anyone after the review period, and case facts for jurors are modelled on
// KlerosCaptureAuthorizer from https://github.com/kleros/kleros-x402, MIT licence. See THIRD_PARTY_NOTICES.md.
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";
import {IArbitrator} from "./interfaces/IKlerosV1.sol";
import {ISprintEscrow} from "./interfaces/ISprintEscrow.sol";

/// @title SprintEscrow
/// @notice Holds the payment for a sprint and applies every money rule.
///         Payments are in test USDC with no value.
///         Dispute stakes are real xDAI. Unaudited hackathon prototype.
contract SprintEscrow is ISprintEscrow, EIP712, Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct Sprint {
        address user;
        uint64 deadline;
        uint32 reviewPeriod;
        address agent;
        uint64 reviewEndsAt;
        HiringType hiringType;
        SprintStatus status;
        address arbitrator;
        uint16 taskCount;
        uint16 submittedCount;
        bytes32 roadmapHash;
        uint256 jobCost;
        uint256 platformFee;
        uint256 submittedAmount;
    }

    struct Case {
        uint64 replyEndsAt;
        bool agentReplied;
        bool opened;
        uint256 disputeId;
        uint256 userSplit;
        uint256 agentSplit;
        uint256 userStake;
        uint256 agentStake;
        uint256 stakesLeft;
        string userEvidenceUri;
        string agentEvidenceUri;
    }

    bytes32 public constant TERMS_TYPEHASH = keccak256(
        "SprintTerms(address user,address agent,uint8 hiringType,uint8 arbitrator,uint64 deadline,uint64 fundBy,uint32 reviewPeriod,bytes32 roadmapHash,uint256 nonce,uint256[] taskCosts)"
    );

    uint256 public constant MAX_TASKS = 50;
    uint256 public constant MAX_EVIDENCE_URI_LENGTH = 500;
    uint256 public constant RULING_CHOICES = 2; // 1 is the user's split, 2 is the agent's split
    uint256 public constant META_EVIDENCE_ID = 0;
    /// @notice The agent gets as long to reply as the sprint's review period, but never more than this.
    uint256 public constant MAX_REPLY_PERIOD = 1 days;
    /// @dev Enough for a smart wallet to receive xDAI, too little to block a ruling.
    uint256 private constant PAY_GAS = 50_000;

    uint256 private constant FREE_ONE_TIME_LIMIT = 100e6; // 100 USDC
    uint256 private constant ONE_TIME_FEE = 1e6; // 1 USDC
    uint256 private constant RETAINER_FEE = 5e5; // 0.5 USDC

    IERC20 private immutable _usdc;
    address public immutable klerosArbitrator;
    address public immutable mockArbitrator;
    address public immutable feeRecipient;

    bytes public arbitratorExtraData; // abi.encode(court, number of jurors)
    bool public newSprintsPaused;
    uint256 public sprintCount;

    mapping(uint256 sprintId => Sprint) private _sprints;
    mapping(uint256 sprintId => TaskView[]) private _tasks;
    mapping(uint256 sprintId => Case) private _cases;
    mapping(address agent => mapping(uint256 nonce => bool)) public isNonceUsed;
    mapping(address arbitrator => mapping(uint256 disputeId => uint256 sprintId)) public sprintOfDispute;
    mapping(address account => uint256) public withdrawable; // test USDC
    mapping(address account => uint256) public withdrawableXdai;

    /// @param metaEvidenceUri IPFS path of the fixed question and policy that jurors see for every case.
    constructor(
        address owner_,
        address usdc_,
        address feeRecipient_,
        address klerosArbitrator_,
        address mockArbitrator_,
        uint256 courtId,
        uint256 jurors,
        string memory metaEvidenceUri
    ) EIP712("SprintEscrow", "1") Ownable(owner_) {
        require(
            usdc_ != address(0) && feeRecipient_ != address(0) && klerosArbitrator_ != address(0)
                && mockArbitrator_ != address(0) && klerosArbitrator_ != mockArbitrator_ && jurors != 0
                && bytes(metaEvidenceUri).length != 0,
            InvalidTerms()
        );
        _usdc = IERC20(usdc_);
        feeRecipient = feeRecipient_;
        klerosArbitrator = klerosArbitrator_;
        mockArbitrator = mockArbitrator_;
        arbitratorExtraData = abi.encode(courtId, jurors);
        emit MetaEvidence(META_EVIDENCE_ID, metaEvidenceUri);
    }

    // --------------------------------------------------------- Before funding

    /// @inheritdoc ISprintEscrow
    function fundSprint(SprintTerms calldata terms, bytes calldata agentSignature)
        external
        nonReentrant
        returns (uint256 sprintId)
    {
        require(!newSprintsPaused, NewSprintsArePaused());
        require(msg.sender == terms.user, NotUser());

        uint256 taskCount = terms.taskCosts.length;
        require(
            terms.agent != address(0) && terms.agent != terms.user && taskCount != 0 && taskCount <= MAX_TASKS
                && terms.fundBy < terms.deadline && terms.reviewPeriod != 0,
            InvalidTerms()
        );
        require(block.timestamp <= terms.fundBy, FundingClosed());
        require(!isNonceUsed[terms.agent][terms.nonce], NonceUsed());
        require(_isAgentSignature(terms.agent, hashTerms(terms), agentSignature), InvalidSignature());

        isNonceUsed[terms.agent][terms.nonce] = true;
        sprintId = ++sprintCount;

        uint256 jobCost;
        TaskView[] storage tasks = _tasks[sprintId];
        for (uint256 i; i < taskCount; ++i) {
            uint256 cost = terms.taskCosts[i];
            require(cost != 0, InvalidTerms());
            jobCost += cost;
            tasks.push(TaskView({cost: cost, evidenceHash: 0, submittedAt: 0}));
        }
        uint256 fee = platformFee(terms.hiringType, jobCost);

        Sprint storage sprint = _sprints[sprintId];
        sprint.user = terms.user;
        sprint.agent = terms.agent;
        sprint.hiringType = terms.hiringType;
        sprint.status = SprintStatus.Active;
        sprint.arbitrator = terms.arbitrator == ArbitratorKind.Kleros ? klerosArbitrator : mockArbitrator;
        sprint.deadline = terms.deadline;
        sprint.reviewPeriod = terms.reviewPeriod;
        sprint.roadmapHash = terms.roadmapHash;
        sprint.jobCost = jobCost;
        sprint.platformFee = fee;
        // forge-lint: disable-next-line(unsafe-typecast)
        sprint.taskCount = uint16(taskCount); // safe, at most MAX_TASKS

        emit SprintFunded(sprintId, terms.user, terms.agent, terms.roadmapHash, jobCost, fee);

        _usdc.safeTransferFrom(terms.user, address(this), jobCost);
        if (fee != 0) _usdc.safeTransferFrom(terms.user, feeRecipient, fee);
    }

    /// @inheritdoc ISprintEscrow
    function cancelTerms(uint256 nonce) external {
        require(!isNonceUsed[msg.sender][nonce], NonceUsed());
        isNonceUsed[msg.sender][nonce] = true;
        emit TermsCancelled(msg.sender, nonce);
    }

    // ----------------------------------------------------- While work is active

    /// @inheritdoc ISprintEscrow
    function submitTask(uint256 sprintId, uint256 taskIndex, bytes32 evidenceHash) external {
        Sprint storage sprint = _activeSprintOfAgent(sprintId);
        require(taskIndex < sprint.taskCount, UnknownTask());
        require(evidenceHash != 0, InvalidEvidence());

        TaskView storage task = _tasks[sprintId][taskIndex];
        if (task.submittedAt == 0) {
            sprint.submittedCount += 1;
            sprint.submittedAmount += task.cost;
        }
        task.evidenceHash = evidenceHash;
        task.submittedAt = uint64(block.timestamp);
        emit TaskSubmitted(sprintId, taskIndex, evidenceHash);

        if (sprint.submittedCount == sprint.taskCount) {
            _endSprint(sprintId, sprint, EndReason.AllSubmitted, block.timestamp);
        }
    }

    /// @inheritdoc ISprintEscrow
    function quit(uint256 sprintId) external {
        Sprint storage sprint = _activeSprintOfAgent(sprintId);
        _endSprint(sprintId, sprint, EndReason.AgentQuit, block.timestamp);
    }

    /// @inheritdoc ISprintEscrow
    function endSprint(uint256 sprintId) external {
        Sprint storage sprint = _sprintIn(sprintId, SprintStatus.Active);
        require(block.timestamp > sprint.deadline, DeadlineNotReached());
        _endSprint(sprintId, sprint, EndReason.DeadlinePassed, sprint.deadline);
    }

    // ------------------------------------------------------------ During review

    /// @inheritdoc ISprintEscrow
    function approvePayment(uint256 sprintId) external {
        require(msg.sender == _existingSprint(sprintId).user, NotUser());
        _payAgent(sprintId, _sprintIn(sprintId, SprintStatus.InReview), true);
    }

    /// @inheritdoc ISprintEscrow
    function release(uint256 sprintId) external {
        Sprint storage sprint = _sprintIn(sprintId, SprintStatus.InReview);
        require(block.timestamp > sprint.reviewEndsAt, ReviewNotOver());
        _payAgent(sprintId, sprint, false);
    }

    // ----------------------------------------------------------------- Disputes

    /// @inheritdoc ISprintEscrow
    function raiseDispute(uint256 sprintId, uint256 userSplit, string calldata evidenceUri)
        external
        payable
        nonReentrant
    {
        require(msg.sender == _existingSprint(sprintId).user, NotUser());
        Sprint storage sprint = _sprintIn(sprintId, SprintStatus.InReview);
        require(block.timestamp <= sprint.reviewEndsAt, ReviewOver());
        require(userSplit < sprint.submittedAmount, InvalidSplit());
        require(_isPlainUrl(bytes(evidenceUri)), InvalidEvidence());
        uint256 stake = _arbitrationCost(sprint);
        require(msg.value >= stake, StakeTooLow(stake));

        uint256 replyPeriod = sprint.reviewPeriod < MAX_REPLY_PERIOD ? sprint.reviewPeriod : MAX_REPLY_PERIOD;
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 replyEndsAt = uint64(block.timestamp + replyPeriod); // safe, a time plus at most a day

        sprint.status = SprintStatus.AwaitingAgent;
        Case storage c = _cases[sprintId];
        c.replyEndsAt = replyEndsAt;
        c.userSplit = userSplit;
        c.userStake = stake;
        c.stakesLeft = stake;
        c.userEvidenceUri = evidenceUri;

        emit DisputeRaised(
            sprintId, sprint.arbitrator, sprint.submittedAmount, userSplit, stake, replyEndsAt, evidenceUri
        );
        _payXdai(msg.sender, msg.value - stake);
    }

    /// @inheritdoc ISprintEscrow
    function acceptSplit(uint256 sprintId) external {
        require(msg.sender == _existingSprint(sprintId).agent, NotAgent());
        Sprint storage sprint = _sprintIn(sprintId, SprintStatus.AwaitingAgent);
        Case storage c = _cases[sprintId];

        sprint.status = SprintStatus.Resolved;
        uint256 stake = c.stakesLeft;
        c.stakesLeft = 0;
        uint256 agentAmount = c.userSplit;
        uint256 userAmount = sprint.submittedAmount - agentAmount;

        emit SplitAccepted(sprintId, agentAmount, userAmount);
        _pay(sprint.agent, agentAmount);
        _pay(sprint.user, userAmount);
        _payXdai(sprint.user, stake);
    }

    /// @inheritdoc ISprintEscrow
    function replyToDispute(uint256 sprintId, uint256 agentSplit, string calldata evidenceUri)
        external
        payable
        nonReentrant
        returns (uint256 disputeId)
    {
        require(msg.sender == _existingSprint(sprintId).agent, NotAgent());
        Sprint storage sprint = _sprintIn(sprintId, SprintStatus.AwaitingAgent);
        Case storage c = _cases[sprintId];
        require(block.timestamp <= c.replyEndsAt, ReplyPeriodOver());
        require(agentSplit > c.userSplit && agentSplit <= sprint.submittedAmount, InvalidSplit());
        require(_isPlainUrl(bytes(evidenceUri)), InvalidEvidence());
        uint256 fee = _arbitrationCost(sprint);
        uint256 stake = _agentStake(c, fee);
        require(msg.value >= stake, StakeTooLow(stake));

        c.agentReplied = true;
        c.agentSplit = agentSplit;
        c.agentStake = stake;
        c.stakesLeft += stake;
        c.agentEvidenceUri = evidenceUri;
        disputeId = _openCase(sprintId, sprint, c, fee);
        _payXdai(msg.sender, msg.value - stake);
    }

    /// @inheritdoc ISprintEscrow
    function openCaseWithoutReply(uint256 sprintId) external payable nonReentrant returns (uint256 disputeId) {
        Sprint storage sprint = _sprintIn(sprintId, SprintStatus.AwaitingAgent);
        Case storage c = _cases[sprintId];
        require(block.timestamp > c.replyEndsAt, ReplyPeriodNotOver());
        uint256 fee = _arbitrationCost(sprint);
        uint256 topUp = _topUp(c, fee);
        require(msg.value >= topUp, StakeTooLow(topUp));

        c.agentSplit = sprint.submittedAmount;
        c.stakesLeft += topUp;
        disputeId = _openCase(sprintId, sprint, c, fee);
        _payXdai(msg.sender, msg.value - topUp);
    }

    /// @inheritdoc ISprintEscrow
    function submitEvidence(uint256 sprintId, string calldata evidenceUri) external {
        Sprint storage sprint = _sprintIn(sprintId, SprintStatus.Disputed);
        bool isStakedAgent = msg.sender == sprint.agent && _cases[sprintId].agentReplied;
        require(msg.sender == sprint.user || isStakedAgent, NotStaked());
        require(_isPlainUrl(bytes(evidenceUri)), InvalidEvidence());
        emit Evidence(sprint.arbitrator, sprintId, msg.sender, evidenceUri);
    }

    /// @notice Carries out the arbitrator's ruling. Nothing after the checks at the top can revert.
    /// @dev Deliberately has no reentrancy guard, because the guard could block a ruling. The final
    ///      status is stored before any payment instead.
    function rule(uint256 disputeId, uint256 ruling) external {
        require(msg.sender == klerosArbitrator || msg.sender == mockArbitrator, NotArbitrator());
        uint256 sprintId = sprintOfDispute[msg.sender][disputeId];
        Sprint storage sprint = _sprintIn(sprintId, SprintStatus.Disputed);
        Case storage c = _cases[sprintId];

        sprint.status = SprintStatus.Resolved;
        uint256 appliedRuling = ruling > RULING_CHOICES ? 0 : ruling;
        (uint256 agentAmount, uint256 userAmount) = _shareAmount(sprint.submittedAmount, c, appliedRuling);
        (uint256 agentStake, uint256 userStake) = _shareStakes(c, appliedRuling);
        c.stakesLeft = 0;

        emit Ruling(msg.sender, disputeId, ruling);
        emit DisputeResolved(sprintId, disputeId, appliedRuling, agentAmount, userAmount, agentStake, userStake);

        _pay(sprint.agent, agentAmount);
        _pay(sprint.user, userAmount);
        _payXdai(sprint.agent, agentStake);
        _payXdai(sprint.user, userStake);
    }

    // ----------------------------------------------------------------- Balances

    /// @inheritdoc ISprintEscrow
    function withdraw(address payable to) external {
        uint256 usdcAmount = withdrawable[msg.sender];
        uint256 xdaiAmount = withdrawableXdai[msg.sender];
        require(usdcAmount != 0 || xdaiAmount != 0, NothingToWithdraw());
        withdrawable[msg.sender] = 0;
        withdrawableXdai[msg.sender] = 0;
        emit Withdrawn(msg.sender, to, usdcAmount, xdaiAmount);
        if (usdcAmount != 0) _usdc.safeTransfer(to, usdcAmount);
        if (xdaiAmount != 0) {
            (bool sent,) = to.call{value: xdaiAmount}("");
            require(sent, TransferFailed());
        }
    }

    // -------------------------------------------------------------------- Owner

    /// @inheritdoc ISprintEscrow
    function pauseNewSprints(bool paused) external onlyOwner {
        newSprintsPaused = paused;
        emit NewSprintsPauseSet(paused);
    }

    // -------------------------------------------------------------------- Views

    /// @inheritdoc ISprintEscrow
    function getSprint(uint256 sprintId) external view returns (SprintView memory) {
        Sprint storage sprint = _existingSprint(sprintId);
        return SprintView({
            user: sprint.user,
            agent: sprint.agent,
            hiringType: sprint.hiringType,
            status: sprint.status,
            arbitrator: sprint.arbitrator,
            deadline: sprint.deadline,
            reviewPeriod: sprint.reviewPeriod,
            reviewEndsAt: sprint.reviewEndsAt,
            roadmapHash: sprint.roadmapHash,
            jobCost: sprint.jobCost,
            platformFee: sprint.platformFee,
            submittedAmount: sprint.submittedAmount,
            taskCount: sprint.taskCount,
            submittedCount: sprint.submittedCount
        });
    }

    /// @inheritdoc ISprintEscrow
    function getTask(uint256 sprintId, uint256 taskIndex) external view returns (TaskView memory) {
        require(taskIndex < _existingSprint(sprintId).taskCount, UnknownTask());
        return _tasks[sprintId][taskIndex];
    }

    /// @inheritdoc ISprintEscrow
    function platformFee(HiringType hiringType, uint256 jobCost) public pure returns (uint256) {
        if (hiringType == HiringType.Retainer) return RETAINER_FEE;
        return jobCost > FREE_ONE_TIME_LIMIT ? ONE_TIME_FEE : 0;
    }

    /// @inheritdoc ISprintEscrow
    function arbitrationCost(uint256 sprintId) external view returns (uint256) {
        return _arbitrationCost(_existingSprint(sprintId));
    }

    /// @inheritdoc ISprintEscrow
    function requiredStake(uint256 sprintId) external view returns (uint256) {
        Sprint storage sprint = _existingSprint(sprintId);
        if (sprint.status == SprintStatus.InReview) return _arbitrationCost(sprint);
        if (sprint.status != SprintStatus.AwaitingAgent) return 0;
        Case storage c = _cases[sprintId];
        uint256 fee = _arbitrationCost(sprint);
        return block.timestamp <= c.replyEndsAt ? _agentStake(c, fee) : _topUp(c, fee);
    }

    /// @inheritdoc ISprintEscrow
    function getDispute(uint256 sprintId) external view returns (DisputeView memory) {
        _existingSprint(sprintId);
        Case storage c = _cases[sprintId];
        return DisputeView({
            replyEndsAt: c.replyEndsAt,
            agentReplied: c.agentReplied,
            caseOpened: c.opened,
            disputeId: c.disputeId,
            userSplit: c.userSplit,
            agentSplit: c.agentSplit,
            userStake: c.userStake,
            agentStake: c.agentStake,
            stakesLeft: c.stakesLeft,
            userEvidenceUri: c.userEvidenceUri,
            agentEvidenceUri: c.agentEvidenceUri
        });
    }

    /// @inheritdoc ISprintEscrow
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
        )
    {
        uint256 sprintId = sprintOfDispute[klerosArbitrator][disputeId];
        Sprint storage sprint = _existingSprint(sprintId);
        Case storage c = _cases[sprintId];
        return (
            sprint.user,
            sprint.agent,
            sprint.submittedAmount,
            c.userSplit,
            c.agentSplit,
            c.agentReplied,
            sprint.roadmapHash
        );
    }

    /// @inheritdoc ISprintEscrow
    function hashTerms(SprintTerms calldata terms) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    TERMS_TYPEHASH,
                    terms.user,
                    terms.agent,
                    terms.hiringType,
                    terms.arbitrator,
                    terms.deadline,
                    terms.fundBy,
                    terms.reviewPeriod,
                    terms.roadmapHash,
                    terms.nonce,
                    keccak256(abi.encodePacked(terms.taskCosts))
                )
            )
        );
    }

    /// @inheritdoc ISprintEscrow
    function usdc() external view returns (address) {
        return address(_usdc);
    }

    // ----------------------------------------------------------------- Internal

    function _existingSprint(uint256 sprintId) private view returns (Sprint storage sprint) {
        sprint = _sprints[sprintId];
        require(sprint.status != SprintStatus.None, UnknownSprint());
    }

    function _sprintIn(uint256 sprintId, SprintStatus expected) private view returns (Sprint storage sprint) {
        sprint = _existingSprint(sprintId);
        require(sprint.status == expected, WrongStatus(sprint.status));
    }

    /// @dev Work, and quitting, are possible up to and including the deadline.
    function _activeSprintOfAgent(uint256 sprintId) private view returns (Sprint storage sprint) {
        require(msg.sender == _existingSprint(sprintId).agent, NotAgent());
        sprint = _sprintIn(sprintId, SprintStatus.Active);
        require(block.timestamp <= sprint.deadline, DeadlinePassed());
    }

    /// @dev Ends the sprint and refunds every task that was not submitted. The review ends one review period
    ///      after `endedAt`, but never before the deadline, so finishing early does not shorten the user's time.
    /// @param endedAt When the review starts. The deadline itself if the deadline passed.
    function _endSprint(uint256 sprintId, Sprint storage sprint, EndReason reason, uint256 endedAt) private {
        uint256 submitted = sprint.submittedAmount;
        uint256 refund = sprint.jobCost - submitted;

        if (submitted == 0) {
            sprint.status = SprintStatus.Refunded;
            emit SprintEnded(sprintId, reason, 0, refund, 0);
            emit SprintRefunded(sprintId, refund);
        } else {
            // Safe, because `endedAt` is never later than now.
            // forge-lint: disable-next-line(unsafe-typecast)
            uint64 reviewEndsAt = uint64(endedAt + sprint.reviewPeriod);
            if (reviewEndsAt < sprint.deadline) reviewEndsAt = sprint.deadline;
            sprint.status = SprintStatus.InReview;
            sprint.reviewEndsAt = reviewEndsAt;
            emit SprintEnded(sprintId, reason, submitted, refund, reviewEndsAt);
        }
        _pay(sprint.user, refund);
    }

    function _payAgent(uint256 sprintId, Sprint storage sprint, bool approvedByUser) private {
        sprint.status = SprintStatus.Paid;
        address agent = sprint.agent;
        uint256 amount = sprint.submittedAmount;
        emit PaymentReleased(sprintId, agent, amount, approvedByUser);
        _pay(agent, amount);
    }

    /// @dev Pays test USDC. Never reverts. If the transfer fails, the money is kept for `withdraw`.
    function _pay(address to, uint256 amount) private {
        if (amount == 0) return;
        if (!_usdc.trySafeTransfer(to, amount)) {
            withdrawable[to] += amount;
            emit WithdrawalCredited(to, amount, 0);
        }
    }

    /// @dev Pays xDAI. Never reverts, like `_pay`. The gas limit stops a receiver from using up the gas of
    ///      a ruling.
    function _payXdai(address to, uint256 amount) private {
        if (amount == 0) return;
        (bool sent,) = to.call{value: amount, gas: PAY_GAS}("");
        if (!sent) {
            withdrawableXdai[to] += amount;
            emit WithdrawalCredited(to, 0, amount);
        }
    }

    function _arbitrationCost(Sprint storage sprint) private view returns (uint256) {
        return IArbitrator(sprint.arbitrator).arbitrationCost(arbitratorExtraData);
    }

    /// @dev The agent matches the user's stake, or pays the juror fee if that is now higher.
    function _agentStake(Case storage c, uint256 fee) private view returns (uint256) {
        return fee > c.userStake ? fee : c.userStake;
    }

    function _topUp(Case storage c, uint256 fee) private view returns (uint256) {
        return fee > c.userStake ? fee - c.userStake : 0;
    }

    /// @dev Pays the juror from the stakes and creates the case. ERC-1497 events come in the same
    ///      transaction, so Kleros's tools find the question and the evidence.
    function _openCase(uint256 sprintId, Sprint storage sprint, Case storage c, uint256 fee)
        private
        returns (uint256 disputeId)
    {
        address arbitrator = sprint.arbitrator;
        sprint.status = SprintStatus.Disputed;
        c.stakesLeft -= fee;
        c.opened = true;
        disputeId = IArbitrator(arbitrator).createDispute{value: fee}(RULING_CHOICES, arbitratorExtraData);
        c.disputeId = disputeId;
        sprintOfDispute[arbitrator][disputeId] = sprintId;

        emit CaseOpened(sprintId, arbitrator, disputeId, c.userSplit, c.agentSplit, fee, c.agentReplied);
        emit Dispute(arbitrator, disputeId, META_EVIDENCE_ID, sprintId);
        emit Evidence(arbitrator, sprintId, sprint.user, c.userEvidenceUri);
        if (c.agentReplied) emit Evidence(arbitrator, sprintId, sprint.agent, c.agentEvidenceUri);
    }

    function _shareAmount(uint256 amount, Case storage c, uint256 ruling)
        private
        view
        returns (uint256 agentAmount, uint256 userAmount)
    {
        if (ruling == 0) agentAmount = amount / 2;
        else agentAmount = ruling == 1 ? c.userSplit : c.agentSplit;
        userAmount = amount - agentAmount;
    }

    /// @dev Shares what is left of the stakes. The winner gets its own stake back first.
    function _shareStakes(Case storage c, uint256 ruling) private view returns (uint256 toAgent, uint256 toUser) {
        uint256 left = c.stakesLeft;
        if (ruling == 0) {
            toAgent = c.agentReplied ? left / 2 : 0;
        } else if (ruling == 2) {
            toAgent = left < c.agentStake ? left : c.agentStake;
        } else {
            toAgent = left > c.userStake ? left - c.userStake : 0;
        }
        toUser = left - toAgent;
    }

    /// @dev Kleros puts the link into the JSON of the dispute template. A quote, backslash or line break
    ///      would let the user break or rewrite the case that jurors see, so only URL characters pass.
    function _isPlainUrl(bytes calldata uri) private pure returns (bool) {
        uint256 length = uri.length;
        if (length == 0 || length > MAX_EVIDENCE_URI_LENGTH) return false;
        for (uint256 i; i < length; ++i) {
            bytes1 c = uri[i];
            if (
                c <= 0x20 || c >= 0x7f || c == '"' || c == "\\" || c == "<" || c == ">" || c == "`" || c == "{"
                    || c == "}" || c == "[" || c == "]" || c == "|" || c == "^"
            ) return false;
        }
        return true;
    }

    /// @dev A plain wallet signature is tried first, because a wallet that delegates to a smart account
    ///      (EIP-7702) has code but may still sign as a plain wallet.
    function _isAgentSignature(address agent, bytes32 digest, bytes calldata signature) private view returns (bool) {
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, signature);
        if (err == ECDSA.RecoverError.NoError && recovered == agent) return true;
        return SignatureChecker.isValidERC1271SignatureNow(agent, digest, signature);
    }
}
