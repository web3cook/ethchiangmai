// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

import {ISprintEscrow} from "../src/interfaces/ISprintEscrow.sol";
import {MockArbitrator} from "../src/MockArbitrator.sol";
import {SprintEscrow} from "../src/SprintEscrow.sol";

/// @dev A token that can refuse transfers to one address, as real USDC can.
contract BlockingUSDC is ERC20 {
    mapping(address => bool) public blocked;

    constructor() ERC20("Test", "T") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setBlocked(address account, bool isBlocked) external {
        blocked[account] = isBlocked;
    }

    function _update(address from, address to, uint256 value) internal override {
        require(!blocked[to], "blocked");
        super._update(from, to, value);
    }
}

abstract contract Base is Test {
    uint256 internal constant USDC = 1e6;
    uint256 internal constant KLEROS_FEE = 0.75 ether;
    uint256 internal constant MOCK_FEE = 0.01 ether;
    uint32 internal constant REVIEW = 3 days;
    bytes32 internal constant EVIDENCE = keccak256("evidence");
    string internal constant URI = "/ipfs/QmUser/evidence.json";

    string internal constant AGENT_URI = "/ipfs/QmAgent/evidence.json";

    BlockingUSDC internal usdc;
    MockArbitrator internal kleros; // stands in for xKlerosLiquid, which has the same interface
    MockArbitrator internal mock;
    SprintEscrow internal escrow;

    address internal owner = makeAddr("owner");
    address internal platform = makeAddr("platform");
    address internal user = makeAddr("user");
    address internal stranger = makeAddr("stranger");
    address internal agent;
    uint256 internal agentKey;
    uint256 internal nextNonce;

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        (agent, agentKey) = makeAddrAndKey("agent");
        kleros = new MockArbitrator(owner, KLEROS_FEE);
        mock = new MockArbitrator(owner, MOCK_FEE);
        // Moves the Kleros dispute numbers away from the mock's
        kleros.createDispute{value: KLEROS_FEE}(2, "");
        usdc = new BlockingUSDC();
        escrow = new SprintEscrow(owner, address(usdc), platform, address(kleros), address(mock), 21, 1, "/ipfs/QmMeta");
        usdc.mint(user, 1_000_000 * USDC);
        vm.prank(user);
        usdc.approve(address(escrow), type(uint256).max);
        vm.deal(user, 100 ether); // real xDAI, for stakes only
        vm.deal(agent, 100 ether);
    }

    function _costs(uint256 a, uint256 b) internal pure returns (uint256[] memory costs) {
        costs = new uint256[](2);
        costs[0] = a * USDC;
        costs[1] = b * USDC;
    }

    function _terms(uint256[] memory costs) internal returns (ISprintEscrow.SprintTerms memory) {
        return ISprintEscrow.SprintTerms({
            user: user,
            agent: agent,
            hiringType: ISprintEscrow.HiringType.OneTime,
            arbitrator: ISprintEscrow.ArbitratorKind.Kleros,
            deadline: uint64(block.timestamp + 10 days),
            fundBy: uint64(block.timestamp + 1 days),
            reviewPeriod: REVIEW,
            roadmapHash: keccak256(abi.encode("roadmap", nextNonce)),
            nonce: nextNonce++,
            taskCosts: costs
        });
    }

    function _sign(ISprintEscrow.SprintTerms memory terms) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(agentKey, escrow.hashTerms(terms));
        return abi.encodePacked(r, s, v);
    }

    function _fund(ISprintEscrow.SprintTerms memory terms) internal returns (uint256 id) {
        bytes memory signature = _sign(terms);
        vm.prank(user);
        id = escrow.fundSprint(terms, signature);
    }

    /// @dev 80 + 20 USDC, the example in US-22.
    function _funded() internal returns (uint256) {
        return _fund(_terms(_costs(80, 20)));
    }

    function _submit(uint256 id, uint256 task) internal {
        vm.prank(agent);
        escrow.submitTask(id, task, EVIDENCE);
    }

    /// @dev The 80 USDC task was submitted, the 20 USDC task was not, and the agent quit.
    function _inReview() internal returns (uint256 id) {
        id = _funded();
        _submit(id, 0);
        vm.prank(agent);
        escrow.quit(id);
    }

    /// @dev The user says 20 of the 80 USDC was earned.
    function _awaitingAgent() internal returns (uint256 id) {
        id = _inReview();
        vm.prank(user);
        escrow.raiseDispute{value: KLEROS_FEE}(id, 20 * USDC, URI);
    }

    /// @dev The agent says 70 of the 80 USDC was earned, so the case is with the juror.
    function _disputed() internal returns (uint256 id, uint256 disputeId) {
        id = _awaitingAgent();
        vm.prank(agent);
        disputeId = escrow.replyToDispute{value: KLEROS_FEE}(id, 70 * USDC, AGENT_URI);
    }

    function _disputedWithoutReply() internal returns (uint256 id, uint256 disputeId) {
        id = _awaitingAgent();
        vm.warp(uint256(escrow.getDispute(id).replyEndsAt) + 1);
        vm.prank(stranger);
        disputeId = escrow.openCaseWithoutReply(id);
    }

    /// @dev Makes an address refuse every xDAI payment, as a contract without a receive function does.
    function _refuseXdai(address account, bool refuse) internal {
        vm.etch(account, refuse ? bytes(hex"5f5ffd") : bytes(""));
    }

    function _status(uint256 id) internal view returns (ISprintEscrow.SprintStatus) {
        return escrow.getSprint(id).status;
    }

    function _assertStatus(uint256 id, ISprintEscrow.SprintStatus expected) internal view {
        assertEq(uint8(_status(id)), uint8(expected), "status");
    }

    function _wrongStatus(ISprintEscrow.SprintStatus current) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(ISprintEscrow.WrongStatus.selector, current);
    }
}
