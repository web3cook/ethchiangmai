// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";

import {ISprintEscrow} from "../src/interfaces/ISprintEscrow.sol";
import {IArbitrator} from "../src/interfaces/IKlerosV1.sol";
import {MockArbitrator} from "../src/MockArbitrator.sol";
import {SprintEscrow} from "../src/SprintEscrow.sol";
import {TestUSDC} from "../src/TestUSDC.sol";

interface IKlerosLiquid is IArbitrator {
    function phase() external view returns (uint8);
    function RNGenerator() external view returns (address);
    function passPhase() external;
    function drawJurors(uint256 disputeId, uint256 iterations) external;
    function passPeriod(uint256 disputeId) external;
    function getVote(uint256 disputeId, uint256 round, uint256 voteId)
        external
        view
        returns (address juror, bytes32 commit, uint256 choice, bool voted);
    function getSubcourt(uint96 courtId) external view returns (uint256[] memory children, uint256[4] memory times);
    function castCommit(uint256 disputeId, uint256[] calldata voteIds, bytes32 commit) external;
    function castVote(uint256 disputeId, uint256[] calldata voteIds, uint256 choice, uint256 salt) external;
    function executeRuling(uint256 disputeId) external;
}

/// @notice Runs whole cases through the real Kleros contract on a private copy of Gnosis. Nothing is sent
///         to the network. Skipped unless GNOSIS_RPC_URL is set.
/// @dev Real: the Kleros code, court settings, juror stakes, draw and ruling. Simulated: the passing of
///      time, the random number and the juror's decision.
contract KlerosForkTest is Test {
    IKlerosLiquid constant KLEROS = IKlerosLiquid(0x9C1dA9A04925bDfDedf0f6421bC7EEa8305F9002);
    uint96 constant COURT = 21;

    TestUSDC usdc;
    SprintEscrow escrow;
    address user = makeAddr("sprint escrow fork user");
    address platform = makeAddr("sprint escrow fork platform");
    address agent;
    uint256 agentKey;
    uint256 fee;

    function setUp() public {
        string memory rpc = vm.envOr("GNOSIS_RPC_URL", string(""));
        if (bytes(rpc).length == 0) vm.skip(true);
        vm.createSelectFork(rpc);
        assertEq(block.chainid, 100);
        (agent, agentKey) = makeAddrAndKey("sprint escrow fork agent");
        usdc = new TestUSDC();
        escrow = new SprintEscrow(
            address(this),
            address(usdc),
            platform,
            address(KLEROS),
            address(new MockArbitrator(address(this), 1)),
            COURT,
            1,
            "/ipfs/QmTest"
        );
        usdc.mint(user, 5001e6); // the job and the 1 USDC fee
        vm.prank(user);
        usdc.approve(address(escrow), 5001e6);
        vm.deal(user, 10 ether);
        vm.deal(agent, 10 ether);
    }

    function test_fork_jurorPicksTheAgentsSplit() public {
        (uint256 id, uint256 disputeId) = _openCase(true);
        _runCourt(disputeId, 2, true);
        _assertPaid(4000e6, 10 ether, 10 ether - fee); // the user's stake paid the juror
        _assertClosed(id);
    }

    function test_fork_jurorPicksTheUsersSplitAgainstASilentAgent() public {
        (uint256 id, uint256 disputeId) = _openCase(false);
        _runCourt(disputeId, 1, true);
        _assertPaid(1000e6, 10 ether, 10 ether - fee);
        _assertClosed(id);
    }

    /// @dev With one juror, a juror that never votes means no decision, so 50/50.
    function test_fork_jurorNeverVotes() public {
        (uint256 id, uint256 disputeId) = _openCase(true);
        _runCourt(disputeId, 0, false);
        _assertPaid(2500e6, 10 ether - fee / 2, 10 ether - fee / 2);
        _assertClosed(id);
    }

    /// @dev A job of 5,000 test USDC. The user offers 1,000 and the agent asks for 4,000.
    function _openCase(bool agentReplies) private returns (uint256 id, uint256 disputeId) {
        uint256[] memory costs = new uint256[](1);
        costs[0] = 5000e6;
        ISprintEscrow.SprintTerms memory terms = ISprintEscrow.SprintTerms({
            user: user,
            agent: agent,
            hiringType: ISprintEscrow.HiringType.OneTime,
            arbitrator: ISprintEscrow.ArbitratorKind.Kleros,
            deadline: uint64(vm.getBlockTimestamp() + 2 hours),
            fundBy: uint64(vm.getBlockTimestamp() + 1 hours),
            reviewPeriod: 10 minutes,
            roadmapHash: keccak256("roadmap"),
            nonce: 1,
            taskCosts: costs
        });
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(agentKey, escrow.hashTerms(terms));
        vm.prank(user);
        id = escrow.fundSprint(terms, abi.encodePacked(r, s, v));
        vm.prank(agent);
        escrow.submitTask(id, 0, keccak256("evidence"));

        fee = escrow.requiredStake(id);
        emit log_named_decimal_uint("Juror fee in xDAI", fee, 18);
        vm.prank(user);
        escrow.raiseDispute{value: fee}(id, 1000e6, "/ipfs/QmUser");
        uint256 gasBefore = gasleft();
        if (agentReplies) {
            vm.prank(agent);
            disputeId = escrow.replyToDispute{value: fee}(id, 4000e6, "/ipfs/QmAgent");
        } else {
            vm.warp(vm.getBlockTimestamp() + 10 minutes + 1);
            disputeId = escrow.openCaseWithoutReply(id);
        }
        emit log_named_uint("Gas to open the case", gasBefore - gasleft());
        emit log_named_uint("Dispute number on the copy", disputeId);
    }

    /// @dev What Kleros's helpers and the juror do on the real network.
    function _runCourt(uint256 disputeId, uint256 choice, bool votes) private {
        uint256 start = vm.getBlockTimestamp();
        address rng = KLEROS.RNGenerator();
        vm.mockCall(rng, abi.encodeWithSignature("isCommitPhase()"), abi.encode(true));
        vm.mockCall(rng, abi.encodeWithSignature("currentSeed()"), abi.encode(uint256(12345)));
        while (KLEROS.phase() != 0) {
            vm.warp(vm.getBlockTimestamp() + 2 hours);
            vm.roll(block.number + 1000);
            KLEROS.passPhase();
        }
        vm.warp(vm.getBlockTimestamp() + 1 hours);
        KLEROS.passPhase();
        vm.roll(block.number + 1000);
        KLEROS.passPhase();
        KLEROS.drawJurors(disputeId, 10);
        (address juror,,,) = KLEROS.getVote(disputeId, 0, 0);
        assertTrue(juror != address(0));
        emit log_named_address("Juror drawn from the real stakes", juror);
        vm.expectRevert(); // one juror only
        KLEROS.getVote(disputeId, 0, 1);

        (, uint256[4] memory times) = KLEROS.getSubcourt(COURT);
        uint256[] memory voteIds = new uint256[](1);
        vm.warp(vm.getBlockTimestamp() + times[0]);
        KLEROS.passPeriod(disputeId); // commit
        if (votes) {
            vm.prank(juror);
            KLEROS.castCommit(disputeId, voteIds, keccak256(abi.encodePacked(choice, uint256(7))));
        } else {
            vm.warp(vm.getBlockTimestamp() + times[1]);
        }
        KLEROS.passPeriod(disputeId); // vote
        if (votes) {
            vm.prank(juror);
            KLEROS.castVote(disputeId, voteIds, choice, 7);
        } else {
            vm.warp(vm.getBlockTimestamp() + times[2]);
        }
        KLEROS.passPeriod(disputeId); // appeal
        assertEq(KLEROS.currentRuling(disputeId), choice);
        vm.warp(vm.getBlockTimestamp() + times[3]);
        KLEROS.passPeriod(disputeId); // execution
        KLEROS.executeRuling(disputeId);
        emit log_named_uint("Minutes in court on the copy", (vm.getBlockTimestamp() - start) / 60);
    }

    function _assertClosed(uint256 id) private view {
        assertEq(uint8(escrow.getSprint(id).status), uint8(ISprintEscrow.SprintStatus.Resolved));
        assertEq(address(escrow).balance, 0);
        assertEq(escrow.withdrawable(user) + escrow.withdrawable(agent), 0);
        assertEq(escrow.withdrawableXdai(user) + escrow.withdrawableXdai(agent), 0);
    }

    function _assertPaid(uint256 toAgent, uint256 agentXdai, uint256 userXdai) private view {
        assertEq(usdc.balanceOf(agent), toAgent);
        assertEq(usdc.balanceOf(user), 5000e6 - toAgent);
        assertEq(usdc.balanceOf(platform), 1e6);
        assertEq(agent.balance, agentXdai);
        assertEq(user.balance, userXdai);
    }
}
