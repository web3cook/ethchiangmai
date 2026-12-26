// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ISprintEscrow} from "../src/interfaces/ISprintEscrow.sol";
import {Base} from "./Base.t.sol";

/// @notice Random sequences of every action, by the right callers, with transfers of both currencies that sometimes fail.
contract SprintEscrowInvariantTest is Base {
    uint256 internal settled;

    function setUp() public override {
        super.setUp();
        bytes4[] memory selectors = new bytes4[](12);
        selectors[0] = this.doFund.selector;
        selectors[1] = this.doSubmit.selector;
        selectors[2] = this.doQuit.selector;
        selectors[3] = this.doEnd.selector;
        selectors[4] = this.doApprove.selector;
        selectors[5] = this.doRelease.selector;
        selectors[6] = this.doDispute.selector;
        selectors[7] = this.doRule.selector;
        selectors[8] = this.doWorld.selector;
        selectors[9] = this.doAccept.selector;
        selectors[10] = this.doReply.selector;
        selectors[11] = this.doNoReply.selector;
        targetContract(address(this));
        targetSelector(FuzzSelector({addr: address(this), selectors: selectors}));
    }

    function doFund(uint256 a, uint256 b) external {
        uint256[] memory costs = new uint256[](2);
        costs[0] = bound(a, 1, 500 * USDC);
        costs[1] = bound(b, 1, 500 * USDC);
        _fund(_terms(costs));
    }

    function doSubmit(uint256 seed, uint256 task) external {
        _submit(_pick(seed, ISprintEscrow.SprintStatus.Active), task % 2);
    }

    function doQuit(uint256 seed) external {
        uint256 id = _pick(seed, ISprintEscrow.SprintStatus.Active);
        vm.prank(agent);
        escrow.quit(id);
    }

    function doEnd(uint256 seed) external {
        escrow.endSprint(_pick(seed, ISprintEscrow.SprintStatus.Active));
    }

    function doApprove(uint256 seed) external {
        uint256 id = _pick(seed, ISprintEscrow.SprintStatus.InReview);
        vm.prank(user);
        escrow.approvePayment(id);
    }

    function doRelease(uint256 seed) external {
        escrow.release(_pick(seed, ISprintEscrow.SprintStatus.InReview));
    }

    function doDispute(uint256 seed, uint256 split) external {
        uint256 id = _pick(seed, ISprintEscrow.SprintStatus.InReview);
        split = bound(split, 0, escrow.getSprint(id).submittedAmount - 1);
        vm.deal(user, user.balance + 2 ether);
        vm.prank(user);
        escrow.raiseDispute{value: 2 ether}(id, split, URI);
    }

    function doAccept(uint256 seed) external {
        uint256 id = _pick(seed, ISprintEscrow.SprintStatus.AwaitingAgent);
        vm.prank(agent);
        escrow.acceptSplit(id);
    }

    function doReply(uint256 seed, uint256 split) external {
        uint256 id = _pick(seed, ISprintEscrow.SprintStatus.AwaitingAgent);
        split = bound(split, escrow.getDispute(id).userSplit + 1, escrow.getSprint(id).submittedAmount);
        vm.deal(agent, agent.balance + 2 ether);
        vm.prank(agent);
        escrow.replyToDispute{value: 2 ether}(id, split, AGENT_URI);
    }

    function doNoReply(uint256 seed) external {
        escrow.openCaseWithoutReply(_pick(seed, ISprintEscrow.SprintStatus.AwaitingAgent));
    }

    function doRule(uint256 seed, uint256 ruling) external {
        uint256 id = _pick(seed, ISprintEscrow.SprintStatus.Disputed);
        uint256 disputeId = escrow.getDispute(id).disputeId;
        vm.prank(address(kleros));
        // Must never fail for an open dispute
        try escrow.rule(disputeId, ruling % 4) {
            settled++;
        } catch {
            settled = type(uint256).max;
        }
    }

    function doWorld(uint256 time, bool blockAgent, bool blockUser) external {
        vm.warp(block.timestamp + bound(time, 0, 4 days));
        usdc.setBlocked(agent, blockAgent);
        usdc.setBlocked(user, blockUser);
        _refuseXdai(agent, blockUser);
        _refuseXdai(user, blockAgent);
    }

    /// @dev The escrow always holds exactly what it owes, no more and no less.
    function invariant_balanceEqualsWhatIsOwed() public view {
        uint256 owed = escrow.withdrawable(user) + escrow.withdrawable(agent);
        uint256 owedXdai = escrow.withdrawableXdai(user) + escrow.withdrawableXdai(agent);
        for (uint256 id = 1; id <= escrow.sprintCount(); ++id) {
            ISprintEscrow.SprintView memory s = escrow.getSprint(id);
            if (s.status == ISprintEscrow.SprintStatus.Active) owed += s.jobCost;
            if (
                s.status == ISprintEscrow.SprintStatus.InReview || s.status == ISprintEscrow.SprintStatus.Disputed
                    || s.status == ISprintEscrow.SprintStatus.AwaitingAgent
            ) owed += s.submittedAmount;
            owedXdai += escrow.getDispute(id).stakesLeft;
        }
        assertEq(usdc.balanceOf(address(escrow)), owed, "test USDC");
        assertEq(address(escrow).balance, owedXdai, "xDAI");
        assertTrue(settled != type(uint256).max, "a ruling was blocked");
    }

    /// @dev A sprint in the wanted status. Reverts if there is none, which the fuzzer ignores.
    function _pick(uint256 seed, ISprintEscrow.SprintStatus wanted) private view returns (uint256) {
        uint256 count = escrow.sprintCount();
        for (uint256 i; i < count; ++i) {
            uint256 id = (seed % count + i) % count + 1;
            if (_status(id) == wanted) return id;
        }
        revert("none");
    }
}
