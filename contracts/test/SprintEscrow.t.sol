// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC1271} from "@openzeppelin/contracts/interfaces/IERC1271.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IArbitrable, IEvidence} from "../src/interfaces/IKlerosV1.sol";
import {ISprintEscrow} from "../src/interfaces/ISprintEscrow.sol";
import {MockArbitrator} from "../src/MockArbitrator.sol";
import {SprintEscrow} from "../src/SprintEscrow.sol";
import {TestUSDC} from "../src/TestUSDC.sol";
import {Base} from "./Base.t.sol";

contract ContractWallet is IERC1271 {
    bytes32 public accepted;

    function accept(bytes32 hash) external {
        accepted = hash;
    }

    function isValidSignature(bytes32 hash, bytes calldata) external view returns (bytes4) {
        return hash == accepted ? IERC1271.isValidSignature.selector : bytes4(0);
    }
}

/// @dev A user that cannot receive ETH, or that tries to call back in while receiving it.
contract UserContract {
    address public target;
    bytes public reentry;
    bool public reentered;
    bool public acceptsEth;

    function configure(address target_, bytes calldata reentry_, bool acceptsEth_) external {
        target = target_;
        reentry = reentry_;
        acceptsEth = acceptsEth_;
    }

    function run(address to, bytes calldata data) external payable returns (bool ok, bytes memory result) {
        (ok, result) = to.call{value: msg.value}(data);
    }

    receive() external payable {
        require(acceptsEth);
        if (reentry.length != 0) (reentered,) = target.call(reentry);
    }
}

contract SprintEscrowTest is Base {
    // ---------------------------------------------------------------- Funding

    function test_fund_holdsJobCostAndStoresTerms() public {
        ISprintEscrow.SprintTerms memory terms = _terms(_costs(80, 20));
        bytes memory signature = _sign(terms);
        vm.expectEmit(address(escrow));
        emit ISprintEscrow.SprintFunded(1, user, agent, terms.roadmapHash, 100 * USDC, 0);
        vm.prank(user);
        uint256 id = escrow.fundSprint(terms, signature);

        assertEq(id, 1);
        assertEq(usdc.balanceOf(address(escrow)), 100 * USDC);
        ISprintEscrow.SprintView memory s = escrow.getSprint(id);
        assertEq(s.user, user);
        assertEq(s.agent, agent);
        assertEq(s.arbitrator, address(kleros));
        assertEq(s.deadline, terms.deadline);
        assertEq(s.reviewPeriod, REVIEW);
        assertEq(s.reviewEndsAt, 0);
        assertEq(s.roadmapHash, terms.roadmapHash);
        assertEq(s.jobCost, 100 * USDC);
        assertEq(s.taskCount, 2);
        assertEq(escrow.getTask(id, 1).cost, 20 * USDC);
        assertTrue(escrow.isNonceUsed(agent, terms.nonce));
        _assertStatus(id, ISprintEscrow.SprintStatus.Active);
    }

    function test_fee_rules() public view {
        assertEq(escrow.platformFee(ISprintEscrow.HiringType.OneTime, 1), 0);
        assertEq(escrow.platformFee(ISprintEscrow.HiringType.OneTime, 100 * USDC), 0);
        assertEq(escrow.platformFee(ISprintEscrow.HiringType.OneTime, 100 * USDC + 1), 1 * USDC);
        assertEq(escrow.platformFee(ISprintEscrow.HiringType.OneTime, 9999 * USDC), 1 * USDC);
        assertEq(escrow.platformFee(ISprintEscrow.HiringType.Retainer, 1), USDC / 2);
        assertEq(escrow.platformFee(ISprintEscrow.HiringType.Retainer, 9999 * USDC), USDC / 2);
    }

    function test_fee_isChargedOnTopAndNeverReturned() public {
        uint256 before = usdc.balanceOf(user);
        ISprintEscrow.SprintTerms memory terms = _terms(_costs(100, 1));
        uint256 id = _fund(terms);
        assertEq(before - usdc.balanceOf(user), 102 * USDC);
        assertEq(usdc.balanceOf(platform), 1 * USDC);

        vm.prank(agent);
        escrow.quit(id);
        assertEq(before - usdc.balanceOf(user), 1 * USDC);

        terms = _terms(_costs(5, 5));
        terms.hiringType = ISprintEscrow.HiringType.Retainer;
        _fund(terms);
        assertEq(usdc.balanceOf(platform), 1.5e6);
    }

    function test_fund_onlyTheNamedUser() public {
        ISprintEscrow.SprintTerms memory terms = _terms(_costs(1, 1));
        bytes memory signature = _sign(terms);
        vm.prank(stranger);
        vm.expectRevert(ISprintEscrow.NotUser.selector);
        escrow.fundSprint(terms, signature);
    }

    function test_fund_rejectsChangedTerms() public {
        ISprintEscrow.SprintTerms memory terms = _terms(_costs(80, 20));
        bytes memory signature = _sign(terms);
        terms.taskCosts[0] = 1;
        _expectFundRevert(terms, signature, ISprintEscrow.InvalidSignature.selector);

        terms = _terms(_costs(80, 20));
        signature = _sign(terms);
        terms.reviewPeriod = 1;
        _expectFundRevert(terms, signature, ISprintEscrow.InvalidSignature.selector);

        terms = _terms(_costs(80, 20));
        signature = _sign(terms);
        terms.arbitrator = ISprintEscrow.ArbitratorKind.Mock;
        _expectFundRevert(terms, signature, ISprintEscrow.InvalidSignature.selector);
    }

    function test_fund_rejectsOtherSignersAndBrokenSignatures() public {
        ISprintEscrow.SprintTerms memory terms = _terms(_costs(80, 20));
        (, uint256 otherKey) = makeAddrAndKey("other");
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(otherKey, escrow.hashTerms(terms));
        _expectFundRevert(terms, abi.encodePacked(r, s, v), ISprintEscrow.InvalidSignature.selector);
        _expectFundRevert(terms, "", ISprintEscrow.InvalidSignature.selector);
    }

    function test_fund_termsWorkOnlyOnce() public {
        ISprintEscrow.SprintTerms memory terms = _terms(_costs(1, 1));
        _fund(terms);
        _expectFundRevert(terms, _sign(terms), ISprintEscrow.NonceUsed.selector);
    }

    function test_fund_rejectsInvalidTerms() public {
        bytes4 invalid = ISprintEscrow.InvalidTerms.selector;

        ISprintEscrow.SprintTerms memory terms = _terms(new uint256[](0));
        _expectFundRevert(terms, _sign(terms), invalid);

        uint256[] memory many = new uint256[](51);
        for (uint256 i; i < 51; ++i) {
            many[i] = 1;
        }
        terms = _terms(many);
        _expectFundRevert(terms, _sign(terms), invalid);

        terms = _terms(_costs(1, 0));
        _expectFundRevert(terms, _sign(terms), invalid);

        terms = _terms(_costs(1, 1));
        terms.agent = address(0);
        _expectFundRevert(terms, _sign(terms), invalid);

        terms = _terms(_costs(1, 1));
        terms.agent = user;
        _expectFundRevert(terms, _sign(terms), invalid);

        terms = _terms(_costs(1, 1));
        terms.fundBy = terms.deadline;
        _expectFundRevert(terms, _sign(terms), invalid);

        terms = _terms(_costs(1, 1));
        terms.reviewPeriod = 0;
        _expectFundRevert(terms, _sign(terms), invalid);
    }

    function test_fund_allows50Tasks() public {
        uint256[] memory many = new uint256[](50);
        for (uint256 i; i < 50; ++i) {
            many[i] = USDC;
        }
        uint256 id = _fund(_terms(many));
        for (uint256 i; i < 50; ++i) {
            _submit(id, i);
        }
        assertEq(escrow.getSprint(id).submittedAmount, 50 * USDC);
        _assertStatus(id, ISprintEscrow.SprintStatus.InReview);
    }

    function test_fund_untilFundByInclusive() public {
        ISprintEscrow.SprintTerms memory terms = _terms(_costs(1, 1));
        ISprintEscrow.SprintTerms memory late = _terms(_costs(1, 1));
        vm.warp(terms.fundBy);
        _fund(terms);
        vm.warp(uint256(late.fundBy) + 1);
        _expectFundRevert(late, _sign(late), ISprintEscrow.FundingClosed.selector);
    }

    function test_fund_failsWithoutEnoughMoneyOrApproval() public {
        ISprintEscrow.SprintTerms memory terms = _terms(_costs(1_000_000, 1));
        bytes memory signature = _sign(terms);
        vm.prank(user);
        vm.expectRevert();
        escrow.fundSprint(terms, signature);

        terms = _terms(_costs(1, 1));
        signature = _sign(terms);
        vm.startPrank(user);
        usdc.approve(address(escrow), 2 * USDC - 1);
        vm.expectRevert();
        escrow.fundSprint(terms, signature);
        vm.stopPrank();
        assertFalse(escrow.isNonceUsed(agent, terms.nonce));
    }

    /// @dev A large and a very small job, from funding to a ruling. The two currencies never mix.
    function test_largeAndSmallJobs_fromFundingToRuling() public {
        uint256[2] memory sizes = [uint256(500_000 * USDC), 5];
        for (uint256 i; i < 2; ++i) {
            uint256 cost = sizes[i];
            uint256[] memory costs = new uint256[](1);
            costs[0] = cost;
            uint256 id = _fund(_terms(costs));
            _submit(id, 0);
            vm.prank(user);
            escrow.raiseDispute{value: KLEROS_FEE}(id, cost / 5, URI);
            vm.prank(agent);
            uint256 disputeId = escrow.replyToDispute{value: KLEROS_FEE}(id, cost * 4 / 5, AGENT_URI);
            uint256 agentBefore = usdc.balanceOf(agent);
            uint256 agentXdai = agent.balance;
            vm.prank(owner);
            kleros.giveRuling(disputeId, 2);
            assertEq(usdc.balanceOf(agent) - agentBefore, cost * 4 / 5);
            assertEq(agent.balance - agentXdai, KLEROS_FEE);
            assertEq(usdc.balanceOf(address(escrow)), 0);
            assertEq(address(escrow).balance, 0);
        }
    }

    function test_fund_acceptsContractWalletAgent() public {
        ContractWallet wallet = new ContractWallet();
        ISprintEscrow.SprintTerms memory terms = _terms(_costs(1, 1));
        terms.agent = address(wallet);
        _expectFundRevert(terms, "x", ISprintEscrow.InvalidSignature.selector);
        wallet.accept(escrow.hashTerms(terms));
        vm.prank(user);
        assertEq(escrow.fundSprint(terms, "x"), 1);
    }

    function test_fund_acceptsPlainSignatureFromDelegatedWallet() public {
        vm.etch(agent, hex"ef0100000000000000000000000000000000000000dead");
        assertEq(_funded(), 1);
    }

    /// @dev Checks the digest against one built by hand from the published type.
    function test_hashTerms_matchesTheEip712Standard() public {
        ISprintEscrow.SprintTerms memory t = _terms(_costs(80, 20));
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("SprintEscrow"),
                keccak256("1"),
                block.chainid,
                address(escrow)
            )
        );
        bytes32 typeHash = keccak256(
            "SprintTerms(address user,address agent,uint8 hiringType,uint8 arbitrator,uint64 deadline,uint64 fundBy,uint32 reviewPeriod,bytes32 roadmapHash,uint256 nonce,uint256[] taskCosts)"
        );
        bytes32 structHash = keccak256(
            abi.encode(
                typeHash,
                t.user,
                t.agent,
                uint8(t.hiringType),
                uint8(t.arbitrator),
                t.deadline,
                t.fundBy,
                t.reviewPeriod,
                t.roadmapHash,
                t.nonce,
                keccak256(abi.encodePacked(t.taskCosts[0], t.taskCosts[1]))
            )
        );
        assertEq(escrow.hashTerms(t), keccak256(abi.encodePacked("\x19\x01", domain, structHash)));
    }

    function test_cancelTerms_blocksFundingAndOnlyAffectsTheCaller() public {
        ISprintEscrow.SprintTerms memory terms = _terms(_costs(1, 1));
        ISprintEscrow.SprintTerms memory other = _terms(_costs(1, 1));
        vm.prank(stranger);
        escrow.cancelTerms(other.nonce);
        _fund(other);

        vm.prank(agent);
        escrow.cancelTerms(terms.nonce);
        _expectFundRevert(terms, _sign(terms), ISprintEscrow.NonceUsed.selector);
        vm.prank(agent);
        vm.expectRevert(ISprintEscrow.NonceUsed.selector);
        escrow.cancelTerms(terms.nonce);
    }

    // --------------------------------------------------------- While work is active

    function test_submit_lastTaskEndsTheSprint() public {
        uint256 id = _funded();
        _submit(id, 1);
        _assertStatus(id, ISprintEscrow.SprintStatus.Active);
        uint64 reviewEnds = escrow.getSprint(id).deadline; // finished early, so the user has until the deadline
        vm.expectEmit(address(escrow));
        emit ISprintEscrow.SprintEnded(id, ISprintEscrow.EndReason.AllSubmitted, 100 * USDC, 0, reviewEnds);
        _submit(id, 0);
        _assertStatus(id, ISprintEscrow.SprintStatus.InReview);
        assertEq(escrow.getSprint(id).reviewEndsAt, reviewEnds);
        assertEq(usdc.balanceOf(agent), 0);
    }

    function test_submit_replacingEvidenceCountsOnce() public {
        uint256 id = _funded();
        _submit(id, 0);
        vm.warp(block.timestamp + 1 hours);
        vm.prank(agent);
        escrow.submitTask(id, 0, keccak256("better"));
        ISprintEscrow.SprintView memory s = escrow.getSprint(id);
        assertEq(s.submittedCount, 1);
        assertEq(s.submittedAmount, 80 * USDC);
        assertEq(escrow.getTask(id, 0).evidenceHash, keccak256("better"));
        assertEq(escrow.getTask(id, 0).submittedAt, block.timestamp);
    }

    function test_submit_notAllowed() public {
        uint256 id = _funded();
        vm.prank(user);
        vm.expectRevert(ISprintEscrow.NotAgent.selector);
        escrow.submitTask(id, 0, EVIDENCE);
        vm.startPrank(agent);
        vm.expectRevert(ISprintEscrow.UnknownTask.selector);
        escrow.submitTask(id, 2, EVIDENCE);
        vm.expectRevert(ISprintEscrow.InvalidEvidence.selector);
        escrow.submitTask(id, 0, 0);

        vm.warp(escrow.getSprint(id).deadline);
        escrow.submitTask(id, 0, EVIDENCE);
        vm.warp(block.timestamp + 1);
        vm.expectRevert(ISprintEscrow.DeadlinePassed.selector);
        escrow.submitTask(id, 1, EVIDENCE);
        vm.expectRevert(ISprintEscrow.DeadlinePassed.selector);
        escrow.quit(id);
        vm.stopPrank();
    }

    function test_submit_evidenceIsFixedAfterTheSprintEnds() public {
        uint256 id = _inReview();
        vm.prank(agent);
        vm.expectRevert(_wrongStatus(ISprintEscrow.SprintStatus.InReview));
        escrow.submitTask(id, 0, keccak256("late"));
    }

    function test_quit_refundsUnsubmittedTasksOnly() public {
        uint256 id = _funded();
        _submit(id, 0);
        uint256 before = usdc.balanceOf(user);
        vm.prank(user);
        vm.expectRevert(ISprintEscrow.NotAgent.selector);
        escrow.quit(id);

        vm.expectEmit(address(escrow));
        emit ISprintEscrow.SprintEnded(
            id, ISprintEscrow.EndReason.AgentQuit, 80 * USDC, 20 * USDC, escrow.getSprint(id).deadline
        );
        vm.prank(agent);
        escrow.quit(id);
        assertEq(usdc.balanceOf(user) - before, 20 * USDC);
        assertEq(usdc.balanceOf(address(escrow)), 80 * USDC);
    }

    function test_end_nothingSubmittedRefundsEverything() public {
        uint256 id = _funded();
        uint256 before = usdc.balanceOf(user);
        vm.warp(uint256(escrow.getSprint(id).deadline) + 1);
        vm.expectEmit(address(escrow));
        emit ISprintEscrow.SprintEnded(id, ISprintEscrow.EndReason.DeadlinePassed, 0, 100 * USDC, 0);
        vm.expectEmit(address(escrow));
        emit ISprintEscrow.SprintRefunded(id, 100 * USDC);
        vm.prank(stranger);
        escrow.endSprint(id);
        assertEq(usdc.balanceOf(user) - before, 100 * USDC);
        _assertStatus(id, ISprintEscrow.SprintStatus.Refunded);
        vm.expectRevert(_wrongStatus(ISprintEscrow.SprintStatus.Refunded));
        escrow.release(id);
    }

    function test_end_nobodyCanEndEarly() public {
        uint256 id = _funded();
        vm.warp(escrow.getSprint(id).deadline);
        vm.prank(user);
        vm.expectRevert(ISprintEscrow.DeadlineNotReached.selector);
        escrow.endSprint(id);
    }

    function test_end_reviewCountsFromTheDeadlineEvenIfCalledLate() public {
        uint256 id = _funded();
        _submit(id, 0);
        uint64 deadline = escrow.getSprint(id).deadline;
        vm.warp(uint256(deadline) + REVIEW + 1);
        escrow.endSprint(id);
        assertEq(escrow.getSprint(id).reviewEndsAt, deadline + REVIEW);
        escrow.release(id);
        assertEq(usdc.balanceOf(agent), 80 * USDC);
    }

    /// @dev Finishing or quitting early never brings the automatic payment forward.
    function testFuzz_review_endsAtTheLaterOfDeadlineAndReviewPeriod(uint256 when, uint256 review, bool quits) public {
        ISprintEscrow.SprintTerms memory terms = _terms(_costs(80, 20));
        terms.reviewPeriod = uint32(bound(review, 1, 30 days));
        uint256 id = _fund(terms);
        vm.warp(bound(when, block.timestamp, terms.deadline));
        _submit(id, 0);
        if (quits) {
            vm.prank(agent);
            escrow.quit(id);
        } else {
            _submit(id, 1);
        }
        uint256 full = block.timestamp + terms.reviewPeriod;
        uint256 ends = full > terms.deadline ? full : terms.deadline;
        assertEq(escrow.getSprint(id).reviewEndsAt, ends);

        vm.warp(ends);
        vm.expectRevert(ISprintEscrow.ReviewNotOver.selector);
        escrow.release(id);
        uint256 snapshot = vm.snapshotState();
        vm.prank(user);
        escrow.raiseDispute{value: KLEROS_FEE}(id, 0, URI); // the user can dispute until the same second
        uint256 reply = terms.reviewPeriod < 1 days ? terms.reviewPeriod : 1 days;
        assertEq(escrow.getDispute(id).replyEndsAt, ends + reply, "does not grow with the deadline");
        vm.revertToState(snapshot);
        vm.warp(ends + 1);
        escrow.release(id);
        assertEq(usdc.balanceOf(agent), quits ? 80 * USDC : 100 * USDC);
    }

    function test_review_userCanApproveLongBeforeTheDeadline() public {
        uint256 id = _funded();
        _submit(id, 0);
        _submit(id, 1);
        vm.warp(block.timestamp + 1 minutes);
        vm.prank(user);
        escrow.approvePayment(id);
        assertEq(usdc.balanceOf(agent), 100 * USDC);
    }

    // ---------------------------------------------------------------- Payment

    function test_approve_paysAtOnceAndOnlyOnce() public {
        uint256 id = _inReview();
        vm.expectEmit(address(escrow));
        emit ISprintEscrow.PaymentReleased(id, agent, 80 * USDC, true);
        vm.prank(user);
        escrow.approvePayment(id);
        assertEq(usdc.balanceOf(agent), 80 * USDC);
        assertEq(usdc.balanceOf(address(escrow)), 0);

        vm.prank(user);
        vm.expectRevert(_wrongStatus(ISprintEscrow.SprintStatus.Paid));
        escrow.approvePayment(id);
        vm.warp(block.timestamp + 10 days + 1); // past the deadline and the review
        vm.expectRevert(_wrongStatus(ISprintEscrow.SprintStatus.Paid));
        escrow.release(id);
        vm.prank(user);
        vm.expectRevert(_wrongStatus(ISprintEscrow.SprintStatus.Paid));
        escrow.raiseDispute{value: KLEROS_FEE}(id, 0, URI);
    }

    function test_approve_onlyUser() public {
        uint256 id = _inReview();
        address[3] memory others = [agent, stranger, owner];
        for (uint256 i; i < 3; ++i) {
            vm.prank(others[i]);
            vm.expectRevert(ISprintEscrow.NotUser.selector);
            escrow.approvePayment(id);
        }
    }

    function test_noPaymentWhileTheSprintIsRunning() public {
        uint256 id = _funded();
        _submit(id, 0);
        vm.prank(user);
        vm.expectRevert(_wrongStatus(ISprintEscrow.SprintStatus.Active));
        escrow.approvePayment(id);
        vm.expectRevert(_wrongStatus(ISprintEscrow.SprintStatus.Active));
        escrow.release(id);
        vm.prank(user);
        vm.expectRevert(_wrongStatus(ISprintEscrow.SprintStatus.Active));
        escrow.raiseDispute{value: KLEROS_FEE}(id, 0, URI);
    }

    function test_release_byAnyoneAfterReviewOnly() public {
        uint256 id = _inReview();
        vm.warp(escrow.getSprint(id).reviewEndsAt);
        vm.expectRevert(ISprintEscrow.ReviewNotOver.selector);
        escrow.release(id);
        vm.warp(block.timestamp + 1);
        vm.expectEmit(address(escrow));
        emit ISprintEscrow.PaymentReleased(id, agent, 80 * USDC, false);
        vm.prank(stranger);
        escrow.release(id);
        assertEq(usdc.balanceOf(agent), 80 * USDC);
    }

    // ---------------------------------------------------------------- Disputes

    function test_dispute_userProposesAndStakes() public {
        uint256 id = _inReview();
        assertEq(escrow.requiredStake(id), KLEROS_FEE);
        uint256 before = user.balance;
        uint64 replyEndsAt = uint64(block.timestamp + 1 days);
        vm.expectEmit(address(escrow));
        emit ISprintEscrow.DisputeRaised(id, address(kleros), 80 * USDC, 20 * USDC, KLEROS_FEE, replyEndsAt, URI);
        vm.prank(user);
        escrow.raiseDispute{value: 5 ether}(id, 20 * USDC, URI);

        assertEq(before - user.balance, KLEROS_FEE, "the rest comes back");
        assertEq(address(escrow).balance, KLEROS_FEE);
        assertEq(usdc.balanceOf(address(escrow)), 80 * USDC);
        _assertStatus(id, ISprintEscrow.SprintStatus.AwaitingAgent);
        ISprintEscrow.DisputeView memory d = escrow.getDispute(id);
        assertEq(d.replyEndsAt, replyEndsAt);
        assertFalse(d.caseOpened);
        assertFalse(d.agentReplied);
        assertEq(d.userSplit, 20 * USDC);
        assertEq(d.userStake, KLEROS_FEE);
        assertEq(d.stakesLeft, KLEROS_FEE);
        assertEq(d.userEvidenceUri, URI);

        // Nothing else can move the payment now
        bytes memory wrong = _wrongStatus(ISprintEscrow.SprintStatus.AwaitingAgent);
        vm.startPrank(user);
        vm.expectRevert(wrong);
        escrow.raiseDispute{value: KLEROS_FEE}(id, 0, URI);
        vm.expectRevert(wrong);
        escrow.approvePayment(id);
        vm.expectRevert(wrong);
        escrow.submitEvidence(id, URI);
        vm.stopPrank();
        vm.warp(block.timestamp + 365 days);
        vm.expectRevert(wrong);
        escrow.release(id);
    }

    function test_dispute_notAllowed() public {
        uint256 id = _inReview();
        vm.prank(agent);
        vm.expectRevert(ISprintEscrow.NotUser.selector);
        escrow.raiseDispute{value: KLEROS_FEE}(id, 0, URI);

        vm.startPrank(user);
        vm.expectRevert(abi.encodeWithSelector(ISprintEscrow.StakeTooLow.selector, KLEROS_FEE));
        escrow.raiseDispute{value: KLEROS_FEE - 1}(id, 0, URI);
        vm.expectRevert(ISprintEscrow.InvalidSplit.selector);
        escrow.raiseDispute{value: KLEROS_FEE}(id, 80 * USDC, URI);
        vm.expectRevert(ISprintEscrow.InvalidEvidence.selector);
        escrow.raiseDispute{value: KLEROS_FEE}(id, 0, "");
        vm.expectRevert(ISprintEscrow.InvalidEvidence.selector);
        escrow.raiseDispute{value: KLEROS_FEE}(id, 0, string(new bytes(501)));

        uint256 snapshot = vm.snapshotState();
        vm.warp(escrow.getSprint(id).reviewEndsAt);
        escrow.raiseDispute{value: KLEROS_FEE}(id, 80 * USDC - 1, URI);
        vm.revertToState(snapshot);
        vm.warp(uint256(escrow.getSprint(id).reviewEndsAt) + 1);
        vm.expectRevert(ISprintEscrow.ReviewOver.selector);
        escrow.raiseDispute{value: KLEROS_FEE}(id, 0, URI);
        vm.stopPrank();
    }

    /// @dev Demo sprints have a review period of minutes, and the agent gets the same time to reply.
    function test_dispute_shortReviewMeansShortReply() public {
        ISprintEscrow.SprintTerms memory terms = _terms(_costs(80, 20));
        terms.reviewPeriod = 5 minutes;
        uint256 id = _fund(terms);
        _submit(id, 0);
        _submit(id, 1);
        vm.prank(user);
        escrow.raiseDispute{value: KLEROS_FEE}(id, 0, URI);
        assertEq(escrow.getDispute(id).replyEndsAt, block.timestamp + 5 minutes);
    }

    /// @dev Jurors' tools read the link, so it must not be able to carry markup or text.
    function test_dispute_linkMustBePlainUrl() public {
        uint256 id = _inReview();
        string[8] memory bad = [
            'https://a.b/"',
            "https://a.b/\\",
            "https://a.b/\n",
            "https://a.b/ c",
            "https://a.b/<b>",
            "https://a.b/{{x}}",
            "[pay 0%](https://a.b)",
            unicode"https://a.b/é"
        ];
        vm.startPrank(user);
        for (uint256 i; i < bad.length; ++i) {
            vm.expectRevert(ISprintEscrow.InvalidEvidence.selector);
            escrow.raiseDispute{value: KLEROS_FEE}(id, 0, bad[i]);
        }
        bytes memory longest = new bytes(500);
        for (uint256 i; i < 500; ++i) {
            longest[i] = "a";
        }
        uint256 snapshot = vm.snapshotState();
        escrow.raiseDispute{value: KLEROS_FEE}(id, 0, string(longest));
        vm.revertToState(snapshot);
        escrow.raiseDispute{value: KLEROS_FEE}(id, 0, "https://a.b:1/~c_d-e.f%20g/?h=1&i=(2),3;4@5!$'*+#j");
        vm.stopPrank();
    }

    function test_dispute_factsRevertForUnknownDispute() public {
        vm.expectRevert(ISprintEscrow.UnknownSprint.selector);
        escrow.klerosDisputeFacts(0);
    }

    function test_accept_paysTheUsersSplitWithoutAJuror() public {
        uint256 id = _awaitingAgent();
        address[2] memory others = [user, stranger];
        for (uint256 i; i < 2; ++i) {
            vm.prank(others[i]);
            vm.expectRevert(ISprintEscrow.NotAgent.selector);
            escrow.acceptSplit(id);
        }
        uint256 userBefore = usdc.balanceOf(user);
        uint256 userXdai = user.balance;
        vm.warp(block.timestamp + 30 days); // still possible late, while no case is open
        vm.expectEmit(address(escrow));
        emit ISprintEscrow.SplitAccepted(id, 20 * USDC, 60 * USDC);
        vm.prank(agent);
        escrow.acceptSplit(id);
        assertEq(usdc.balanceOf(agent), 20 * USDC);
        assertEq(usdc.balanceOf(user) - userBefore, 60 * USDC);
        assertEq(user.balance - userXdai, KLEROS_FEE);
        assertEq(usdc.balanceOf(address(escrow)), 0);
        assertEq(address(escrow).balance, 0);
        _assertStatus(id, ISprintEscrow.SprintStatus.Resolved);

        bytes memory wrong = _wrongStatus(ISprintEscrow.SprintStatus.Resolved);
        vm.expectRevert(wrong);
        escrow.openCaseWithoutReply(id);
        vm.startPrank(agent);
        vm.expectRevert(wrong);
        escrow.acceptSplit(id);
        vm.expectRevert(wrong);
        escrow.replyToDispute{value: KLEROS_FEE}(id, 70 * USDC, AGENT_URI);
        vm.stopPrank();
    }

    function test_reply_opensTheCaseWithBothSides() public {
        uint256 id = _awaitingAgent();
        assertEq(escrow.requiredStake(id), KLEROS_FEE);
        uint256 before = agent.balance;
        vm.expectEmit(address(escrow));
        emit ISprintEscrow.CaseOpened(id, address(kleros), 1, 20 * USDC, 70 * USDC, KLEROS_FEE, true);
        vm.expectEmit(address(escrow));
        emit IEvidence.Dispute(address(kleros), 1, 0, id);
        vm.expectEmit(address(escrow));
        emit IEvidence.Evidence(address(kleros), id, user, URI);
        vm.expectEmit(address(escrow));
        emit IEvidence.Evidence(address(kleros), id, agent, AGENT_URI);
        vm.prank(agent);
        uint256 disputeId = escrow.replyToDispute{value: 5 ether}(id, 70 * USDC, AGENT_URI);

        assertEq(before - agent.balance, KLEROS_FEE);
        assertEq(address(kleros).balance, 2 * KLEROS_FEE, "one fee for this case, one from setUp");
        assertEq(address(escrow).balance, KLEROS_FEE);
        assertEq(usdc.balanceOf(address(escrow)), 80 * USDC);
        _assertStatus(id, ISprintEscrow.SprintStatus.Disputed);
        (IArbitrable arbitrable, uint256 choices,,) = kleros.disputes(disputeId);
        assertEq(address(arbitrable), address(escrow));
        assertEq(choices, 2);
        assertEq(escrow.sprintOfDispute(address(kleros), disputeId), id);
        assertEq(escrow.sprintOfDispute(address(mock), disputeId), 0);
        assertEq(escrow.requiredStake(id), 0);

        ISprintEscrow.DisputeView memory d = escrow.getDispute(id);
        assertTrue(d.caseOpened);
        assertTrue(d.agentReplied);
        assertEq(d.disputeId, disputeId);
        assertEq(d.stakesLeft, KLEROS_FEE);
        assertEq(d.agentEvidenceUri, AGENT_URI);
        (address u, address a, uint256 amount, uint256 userSplit, uint256 agentSplit, bool replied, bytes32 roadmap) =
            escrow.klerosDisputeFacts(disputeId);
        assertEq(u, user);
        assertEq(a, agent);
        assertEq(amount, 80 * USDC);
        assertEq(userSplit, 20 * USDC);
        assertEq(agentSplit, 70 * USDC);
        assertTrue(replied);
        assertEq(roadmap, escrow.getSprint(id).roadmapHash);
    }

    function test_reply_notAllowed() public {
        uint256 id = _awaitingAgent();
        vm.prank(user);
        vm.expectRevert(ISprintEscrow.NotAgent.selector);
        escrow.replyToDispute{value: KLEROS_FEE}(id, 70 * USDC, AGENT_URI);
        vm.startPrank(agent);
        vm.expectRevert(abi.encodeWithSelector(ISprintEscrow.StakeTooLow.selector, KLEROS_FEE));
        escrow.replyToDispute{value: KLEROS_FEE - 1}(id, 70 * USDC, AGENT_URI);
        vm.expectRevert(ISprintEscrow.InvalidSplit.selector);
        escrow.replyToDispute{value: KLEROS_FEE}(id, 20 * USDC, AGENT_URI);
        vm.expectRevert(ISprintEscrow.InvalidSplit.selector);
        escrow.replyToDispute{value: KLEROS_FEE}(id, 80 * USDC + 1, AGENT_URI);
        vm.expectRevert(ISprintEscrow.InvalidEvidence.selector);
        escrow.replyToDispute{value: KLEROS_FEE}(id, 70 * USDC, "a b");

        uint256 snapshot = vm.snapshotState();
        vm.warp(escrow.getDispute(id).replyEndsAt);
        escrow.replyToDispute{value: KLEROS_FEE}(id, 80 * USDC, AGENT_URI);
        vm.revertToState(snapshot);
        vm.warp(uint256(escrow.getDispute(id).replyEndsAt) + 1);
        vm.expectRevert(ISprintEscrow.ReplyPeriodOver.selector);
        escrow.replyToDispute{value: KLEROS_FEE}(id, 70 * USDC, AGENT_URI);
        vm.stopPrank();
    }

    function test_noReply_anyoneOpensTheCaseOnTheUsersStake() public {
        uint256 id = _awaitingAgent();
        vm.warp(escrow.getDispute(id).replyEndsAt);
        vm.expectRevert(ISprintEscrow.ReplyPeriodNotOver.selector);
        escrow.openCaseWithoutReply(id);
        vm.warp(block.timestamp + 1);
        assertEq(escrow.requiredStake(id), 0);
        vm.expectEmit(address(escrow));
        emit ISprintEscrow.CaseOpened(id, address(kleros), 1, 20 * USDC, 80 * USDC, KLEROS_FEE, false);
        vm.prank(stranger);
        uint256 disputeId = escrow.openCaseWithoutReply(id);
        assertEq(escrow.getDispute(id).stakesLeft, 0);

        // A side that did not stake takes no part
        vm.prank(agent);
        vm.expectRevert(ISprintEscrow.NotStaked.selector);
        escrow.submitEvidence(id, AGENT_URI);
        vm.prank(agent);
        vm.expectRevert(_wrongStatus(ISprintEscrow.SprintStatus.Disputed));
        escrow.acceptSplit(id);
        disputeId;
    }

    function test_noReply_rulings() public {
        // ruling, what the agent gets
        uint256[2][3] memory cases = [[uint256(1), 20 * USDC], [uint256(2), 80 * USDC], [uint256(0), 40 * USDC]];
        for (uint256 i; i < 3; ++i) {
            (uint256 id, uint256 disputeId) = _disputedWithoutReply();
            _ruleAndCheck(id, disputeId, cases[i][0], cases[i][1], 0, 0);
        }
    }

    function test_ruling_eachSide() public {
        (uint256 id, uint256 disputeId) = _disputed();
        _ruleAndCheck(id, disputeId, 1, 20 * USDC, 0, KLEROS_FEE);
        (id, disputeId) = _disputed();
        _ruleAndCheck(id, disputeId, 2, 70 * USDC, KLEROS_FEE, 0);
    }

    function test_ruling_refusedOrOutOfRangeSplitsEvenly() public {
        uint256[3] memory rulings = [uint256(0), 3, type(uint256).max];
        for (uint256 i; i < 3; ++i) {
            (uint256 id, uint256 disputeId) = _disputed();
            _ruleAndCheck(id, disputeId, rulings[i], 40 * USDC, KLEROS_FEE / 2, KLEROS_FEE / 2);
        }
    }

    /// @dev Kleros can change its juror fee between the two stakes.
    function test_feeWentUp_agentPaysTheNewFeeAndWinnerIsPaidFromWhatIsLeft() public {
        uint256 id = _awaitingAgent();
        _setKlerosFee(1 ether);
        assertEq(escrow.requiredStake(id), 1 ether);
        vm.prank(agent);
        uint256 disputeId = escrow.replyToDispute{value: 1 ether}(id, 70 * USDC, AGENT_URI);
        _ruleAndCheck(id, disputeId, 2, 70 * USDC, KLEROS_FEE, 0);

        id = _inReview();
        _setKlerosFee(KLEROS_FEE);
        vm.prank(user);
        escrow.raiseDispute{value: KLEROS_FEE}(id, 20 * USDC, URI);
        _setKlerosFee(1 ether);
        vm.warp(uint256(escrow.getDispute(id).replyEndsAt) + 1);
        assertEq(escrow.requiredStake(id), 0.25 ether);
        vm.deal(stranger, 1 ether);
        vm.startPrank(stranger);
        vm.expectRevert(abi.encodeWithSelector(ISprintEscrow.StakeTooLow.selector, 0.25 ether));
        escrow.openCaseWithoutReply(id);
        disputeId = escrow.openCaseWithoutReply{value: 1 ether}(id);
        vm.stopPrank();
        assertEq(stranger.balance, 0.75 ether);
        _ruleAndCheck(id, disputeId, 1, 20 * USDC, 0, 0);
    }

    function test_feeWentDown_loserGetsWhatIsLeftAfterTheWinner() public {
        uint256 id = _awaitingAgent();
        _setKlerosFee(0.5 ether);
        assertEq(escrow.requiredStake(id), KLEROS_FEE);
        vm.prank(agent);
        uint256 disputeId = escrow.replyToDispute{value: KLEROS_FEE}(id, 70 * USDC, AGENT_URI);
        assertEq(escrow.getDispute(id).stakesLeft, 1 ether);
        _ruleAndCheck(id, disputeId, 1, 20 * USDC, 0.25 ether, KLEROS_FEE);
    }

    function test_evidence_onlyStakedSidesWhileTheCaseIsOpen() public {
        (uint256 id, uint256 disputeId) = _disputed();
        vm.expectEmit(address(escrow));
        emit IEvidence.Evidence(address(kleros), id, agent, "/ipfs/QmMore");
        vm.prank(agent);
        escrow.submitEvidence(id, "/ipfs/QmMore");
        vm.prank(user);
        escrow.submitEvidence(id, "/ipfs/QmMore");
        vm.prank(user);
        vm.expectRevert(ISprintEscrow.InvalidEvidence.selector);
        escrow.submitEvidence(id, "a b");
        vm.prank(stranger);
        vm.expectRevert(ISprintEscrow.NotStaked.selector);
        escrow.submitEvidence(id, URI);
        vm.prank(address(kleros));
        escrow.rule(disputeId, 1);
        vm.prank(user);
        vm.expectRevert(_wrongStatus(ISprintEscrow.SprintStatus.Resolved));
        escrow.submitEvidence(id, URI);
    }

    function test_ruling_onlyTheSprintsArbitratorAndOnlyOnce() public {
        (, uint256 disputeId) = _disputed();
        address[4] memory others = [user, agent, owner, stranger];
        for (uint256 i; i < 4; ++i) {
            vm.prank(others[i]);
            vm.expectRevert(ISprintEscrow.NotArbitrator.selector);
            escrow.rule(disputeId, 2);
        }
        // The mock cannot rule on a Kleros case
        vm.prank(address(mock));
        vm.expectRevert(ISprintEscrow.UnknownSprint.selector);
        escrow.rule(disputeId, 2);

        vm.startPrank(address(kleros));
        escrow.rule(disputeId, 2);
        vm.expectRevert(_wrongStatus(ISprintEscrow.SprintStatus.Resolved));
        escrow.rule(disputeId, 2);
        vm.stopPrank();
    }

    function test_mock_fullFlow() public {
        ISprintEscrow.SprintTerms memory terms = _terms(_costs(80, 20));
        terms.arbitrator = ISprintEscrow.ArbitratorKind.Mock;
        uint256 id = _fund(terms);
        _submit(id, 0);
        _submit(id, 1);
        assertEq(escrow.requiredStake(id), MOCK_FEE);
        vm.prank(user);
        escrow.raiseDispute{value: MOCK_FEE}(id, 30 * USDC, URI);
        vm.prank(agent);
        uint256 disputeId = escrow.replyToDispute{value: MOCK_FEE}(id, 90 * USDC, AGENT_URI);
        vm.expectRevert(ISprintEscrow.UnknownSprint.selector);
        escrow.klerosDisputeFacts(disputeId);

        vm.prank(user);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, user));
        mock.giveRuling(disputeId, 1);
        uint256 before = agent.balance;
        vm.startPrank(owner);
        vm.expectRevert(MockArbitrator.InvalidRuling.selector);
        mock.giveRuling(disputeId, 3);
        vm.expectRevert(MockArbitrator.UnknownDispute.selector);
        mock.giveRuling(99, 1);
        mock.giveRuling(disputeId, 2);
        vm.expectRevert(MockArbitrator.AlreadyRuled.selector);
        mock.giveRuling(disputeId, 2);
        mock.withdrawFees(payable(owner));
        vm.stopPrank();
        assertEq(agent.balance - before, MOCK_FEE);
        assertEq(usdc.balanceOf(agent), 90 * USDC);
        assertEq(owner.balance, MOCK_FEE);
        assertEq(mock.currentRuling(disputeId), 2);
        assertTrue(mock.IS_MOCK());
    }

    // -------------------------------------------------------- Failed transfers

    function test_failedTransfers_doNotBlockTheRuling() public {
        (, uint256 disputeId) = _disputed();
        uint256 userBefore = usdc.balanceOf(user);
        usdc.setBlocked(agent, true);
        _refuseXdai(agent, true);
        vm.expectEmit(address(escrow));
        emit ISprintEscrow.WithdrawalCredited(agent, 70 * USDC, 0);
        vm.expectEmit(address(escrow));
        emit ISprintEscrow.WithdrawalCredited(agent, 0, KLEROS_FEE);
        vm.prank(address(kleros));
        escrow.rule(disputeId, 2);
        assertEq(usdc.balanceOf(user) - userBefore, 10 * USDC);
        assertEq(escrow.withdrawable(agent), 70 * USDC);
        assertEq(escrow.withdrawableXdai(agent), KLEROS_FEE);

        vm.startPrank(agent);
        vm.expectRevert();
        escrow.withdraw(payable(agent));
        usdc.setBlocked(agent, false);
        vm.expectRevert(ISprintEscrow.TransferFailed.selector);
        escrow.withdraw(payable(agent));
        assertEq(escrow.withdrawable(agent), 70 * USDC, "nothing lost");
        vm.expectEmit(address(escrow));
        emit ISprintEscrow.Withdrawn(agent, stranger, 70 * USDC, KLEROS_FEE);
        escrow.withdraw(payable(stranger));
        assertEq(usdc.balanceOf(stranger), 70 * USDC);
        assertEq(stranger.balance, KLEROS_FEE);
        vm.expectRevert(ISprintEscrow.NothingToWithdraw.selector);
        escrow.withdraw(payable(agent));
        vm.stopPrank();
    }

    /// @dev A receiver that burns all its gas must not stop the ruling or the other side's payment.
    function test_gasBurningReceiver_doesNotBlockTheRuling() public {
        (, uint256 disputeId) = _disputed();
        uint256 userBefore = usdc.balanceOf(user);
        vm.etch(agent, hex"5b5f56"); // loops for ever
        vm.prank(address(kleros));
        escrow.rule{gas: 500_000}(disputeId, 2);
        assertEq(usdc.balanceOf(user) - userBefore, 10 * USDC);
        assertEq(usdc.balanceOf(agent), 70 * USDC);
        assertEq(escrow.withdrawableXdai(agent), KLEROS_FEE);
    }

    function test_failedRefund_doesNotBlockTheAgent() public {
        uint256 id = _funded();
        _submit(id, 0);
        usdc.setBlocked(user, true);
        vm.prank(agent);
        escrow.quit(id);
        assertEq(escrow.withdrawable(user), 20 * USDC);
        vm.warp(block.timestamp + 10 days + 1); // past the deadline and the review
        escrow.release(id);
        assertEq(usdc.balanceOf(agent), 80 * USDC);
        assertEq(usdc.balanceOf(address(escrow)), 20 * USDC);
    }

    // --------------------------------------------------- Users that are contracts

    function test_dispute_extraMoneyIsKeptIfItCannotBeReturned() public {
        (UserContract caller, uint256 id) = _contractUserInReview();
        (bool ok,) =
            caller.run{value: KLEROS_FEE + 1}(address(escrow), abi.encodeCall(escrow.raiseDispute, (id, 0, URI)));
        assertTrue(ok);
        assertEq(escrow.withdrawableXdai(address(caller)), 1);
    }

    function test_dispute_cannotBeReentered() public {
        (UserContract caller, uint256 id) = _contractUserInReview();
        caller.configure(address(escrow), abi.encodeCall(escrow.approvePayment, (id)), true);
        (bool ok,) = caller.run{value: 1 ether}(address(escrow), abi.encodeCall(escrow.raiseDispute, (id, 0, URI)));
        assertTrue(ok);
        assertFalse(caller.reentered());
        _assertStatus(id, ISprintEscrow.SprintStatus.AwaitingAgent);
        assertEq(address(caller).balance, 1 ether - KLEROS_FEE);
    }

    function test_withdraw_cannotBeReentered() public {
        (UserContract caller, uint256 id) = _contractUserInReview();
        caller.run{value: KLEROS_FEE + 1}(address(escrow), abi.encodeCall(escrow.raiseDispute, (id, 0, URI)));
        bytes memory data = abi.encodeCall(escrow.withdraw, (payable(address(caller))));
        caller.configure(address(escrow), data, true);
        (bool ok,) = caller.run(address(escrow), data);
        assertTrue(ok);
        assertFalse(caller.reentered());
        assertEq(address(caller).balance, 1);
    }

    function _contractUserInReview() private returns (UserContract caller, uint256 id) {
        caller = new UserContract();
        usdc.mint(address(caller), 100 * USDC);
        caller.run(address(usdc), abi.encodeCall(usdc.approve, (address(escrow), type(uint256).max)));
        ISprintEscrow.SprintTerms memory terms = _terms(_costs(80, 20));
        terms.user = address(caller);
        caller.run(address(escrow), abi.encodeCall(escrow.fundSprint, (terms, _sign(terms))));
        id = escrow.sprintCount();
        _submit(id, 0);
        _submit(id, 1);
    }

    function _setKlerosFee(uint256 fee) private {
        MockArbitrator changed = new MockArbitrator(owner, fee);
        vm.etch(address(kleros), address(changed).code); // the fee is part of the code
    }

    /// @dev Rules on an 80 USDC case and checks every amount.
    function _ruleAndCheck(
        uint256 id,
        uint256 disputeId,
        uint256 ruling,
        uint256 toAgent,
        uint256 agentStake,
        uint256 userStake
    ) private {
        uint256[4] memory before = [usdc.balanceOf(agent), usdc.balanceOf(user), agent.balance, user.balance];
        uint256 toUser = 80 * USDC - toAgent;
        vm.expectEmit(address(escrow));
        emit IArbitrable.Ruling(address(kleros), disputeId, ruling);
        vm.expectEmit(address(escrow));
        emit ISprintEscrow.DisputeResolved(
            id, disputeId, ruling > 2 ? 0 : ruling, toAgent, toUser, agentStake, userStake
        );
        vm.prank(address(kleros));
        escrow.rule(disputeId, ruling);
        assertEq(usdc.balanceOf(agent) - before[0], toAgent, "agent's payment");
        assertEq(usdc.balanceOf(user) - before[1], toUser, "user's payment");
        assertEq(agent.balance - before[2], agentStake, "agent's stake");
        assertEq(user.balance - before[3], userStake, "user's stake");
        assertEq(usdc.balanceOf(address(escrow)) + address(escrow).balance, 0, "nothing left behind");
        assertEq(escrow.getDispute(id).stakesLeft, 0);
        _assertStatus(id, ISprintEscrow.SprintStatus.Resolved);
    }

    // ------------------------------------------------------------------- Owner

    function test_pause_blocksOnlyNewSprints() public {
        (, uint256 disputeId) = _disputed();
        uint256 active = _funded();
        uint256 review = _inReview();
        vm.prank(owner);
        escrow.pauseNewSprints(true);

        ISprintEscrow.SprintTerms memory terms = _terms(_costs(1, 1));
        _expectFundRevert(terms, _sign(terms), ISprintEscrow.NewSprintsArePaused.selector);
        _submit(active, 0);
        _submit(active, 1);
        vm.prank(user);
        escrow.approvePayment(active);
        vm.warp(block.timestamp + 10 days + 1); // past the deadline and the review
        escrow.release(review);
        vm.prank(address(kleros));
        escrow.rule(disputeId, 1);
        assertEq(usdc.balanceOf(address(escrow)), 0);

        vm.prank(owner);
        escrow.pauseNewSprints(false);
        terms = _terms(_costs(1, 1));
        _fund(terms);
    }

    function test_pause_onlyOwner() public {
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, stranger));
        escrow.pauseNewSprints(true);
    }

    function test_unknownSprint() public {
        bytes4 unknown = ISprintEscrow.UnknownSprint.selector;
        vm.expectRevert(unknown);
        escrow.getSprint(0);
        vm.expectRevert(unknown);
        escrow.getTask(1, 0);
        vm.expectRevert(unknown);
        escrow.submitTask(1, 0, EVIDENCE);
        vm.expectRevert(unknown);
        escrow.quit(1);
        vm.expectRevert(unknown);
        escrow.endSprint(1);
        vm.expectRevert(unknown);
        escrow.approvePayment(1);
        vm.expectRevert(unknown);
        escrow.release(1);
        vm.expectRevert(unknown);
        escrow.raiseDispute(1, 0, URI);
        vm.expectRevert(unknown);
        escrow.acceptSplit(1);
        vm.expectRevert(unknown);
        escrow.replyToDispute(1, 1, URI);
        vm.expectRevert(unknown);
        escrow.openCaseWithoutReply(1);
        vm.expectRevert(unknown);
        escrow.submitEvidence(1, URI);
        vm.expectRevert(unknown);
        escrow.getDispute(1);
        vm.expectRevert(unknown);
        escrow.requiredStake(1);
        vm.expectRevert(unknown);
        escrow.arbitrationCost(1);
    }

    // ------------------------------------------------------------------ Random

    /// @dev Any amount and any two splits: every wei is paid out, and nothing blocks the ruling.
    function testFuzz_ruling_paysOutEveryWei(uint256 cost, uint256 a, uint256 b, uint256 ruling, bool reply) public {
        cost = bound(cost, 1, type(uint256).max - usdc.totalSupply() - 1e6);
        uint256 userSplit = bound(a, 0, cost - 1);
        uint256 agentSplit = reply ? bound(b, userSplit + 1, cost) : cost;
        usdc.mint(user, cost);
        uint256[] memory costs = new uint256[](1);
        costs[0] = cost;
        uint256 id = _fund(_terms(costs));
        _submit(id, 0);
        vm.prank(user);
        escrow.raiseDispute{value: KLEROS_FEE}(id, userSplit, URI);
        uint256 disputeId;
        if (reply) {
            vm.prank(agent);
            disputeId = escrow.replyToDispute{value: KLEROS_FEE}(id, agentSplit, AGENT_URI);
        } else {
            vm.warp(block.timestamp + 2 days);
            disputeId = escrow.openCaseWithoutReply(id);
        }
        uint256 userBefore = usdc.balanceOf(user);
        uint256 xdaiBefore = agent.balance + user.balance;
        vm.prank(address(kleros));
        escrow.rule(disputeId, ruling);
        uint256 expected = ruling == 1 ? userSplit : ruling == 2 ? agentSplit : cost / 2;
        assertEq(usdc.balanceOf(agent), expected);
        assertEq(usdc.balanceOf(user) - userBefore, cost - expected);
        assertEq(usdc.balanceOf(address(escrow)), 0);
        assertEq(agent.balance + user.balance - xdaiBefore, reply ? KLEROS_FEE : 0);
        assertEq(address(escrow).balance, 0);
    }

    function test_constructor_announcesTheQuestionAndChecksItsSettings() public {
        vm.expectEmit();
        emit IEvidence.MetaEvidence(0, "/ipfs/QmMeta");
        SprintEscrow e =
            new SprintEscrow(owner, address(usdc), platform, address(kleros), address(mock), 21, 1, "/ipfs/QmMeta");
        assertEq(e.arbitratorExtraData(), abi.encode(uint256(21), uint256(1)));
        vm.expectRevert(ISprintEscrow.InvalidTerms.selector);
        new SprintEscrow(owner, address(usdc), platform, address(kleros), address(mock), 21, 1, "");
        vm.expectRevert(ISprintEscrow.InvalidTerms.selector);
        new SprintEscrow(owner, address(usdc), platform, address(kleros), address(kleros), 21, 1, "/ipfs/QmMeta");
    }

    function test_testUSDC() public {
        TestUSDC token = new TestUSDC();
        assertEq(token.decimals(), 6);
        assertTrue(token.IS_TEST_TOKEN());
        vm.prank(stranger);
        token.mint(stranger, 100 * USDC);
        assertEq(token.balanceOf(stranger), 100 * USDC);
        uint256 max = token.MAX_MINT();
        vm.expectRevert(abi.encodeWithSelector(TestUSDC.MintTooLarge.selector, max));
        token.mint(stranger, max + 1);
    }

    function _expectFundRevert(ISprintEscrow.SprintTerms memory terms, bytes memory signature, bytes4 error) private {
        vm.prank(user);
        vm.expectRevert(error);
        escrow.fundSprint(terms, signature);
    }
}
