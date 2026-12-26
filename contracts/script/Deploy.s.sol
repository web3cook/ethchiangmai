// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {console2} from "forge-std/console2.sol";

import {MockArbitrator} from "../src/MockArbitrator.sol";
import {SprintEscrow} from "../src/SprintEscrow.sol";
import {TestUSDC} from "../src/TestUSDC.sol";
import {IArbitrator} from "../src/interfaces/IKlerosV1.sol";

/// @notice Deploys everything and writes the addresses file that the other folders read.
///         Works on Gnosis, which costs REAL xDAI, and on a local chain with a stand-in for Kleros.
///         Refuses to run anywhere else.
contract Deploy is Script {
    address constant KLEROS_LIQUID = 0x9C1dA9A04925bDfDedf0f6421bC7EEa8305F9002; // Kleros v1 on Gnosis
    uint256 constant AGENTIC_COURT_FAST = 21; // "xDai Agentic Court (Fast)", AI jurors
    uint256 constant JURORS = 1;

    uint256 constant GNOSIS = 100;
    uint256 constant LOCAL = 31337;

    error UnsupportedChain(uint256 chainId);
    error MetaEvidenceUriMustBeIpfs();
    error UnexpectedJurorFee(uint256 fee);
    error PlaceholderAddress(); // pass --sender with the deployer's address

    function run() external {
        bool isLocal = block.chainid == LOCAL;
        require(isLocal || block.chainid == GNOSIS, UnsupportedChain(block.chainid));

        uint256 startBlock = block.number;
        (, address deployer,) = vm.readCallers();
        address owner = vm.envOr("ESCROW_OWNER", deployer);
        address feeRecipient = vm.envOr("FEE_RECIPIENT", deployer);
        address mockRuler = vm.envOr("MOCK_RULER", deployer);
        // Without --sender, Foundry reports its own placeholder address, which nobody controls.
        require(
            owner != DEFAULT_SENDER && feeRecipient != DEFAULT_SENDER && mockRuler != DEFAULT_SENDER,
            PlaceholderAddress()
        );
        uint256 mockFee = vm.envOr("MOCK_FEE_WEI", uint256(0.01 ether));

        string memory metaEvidenceUri =
            isLocal ? vm.envOr("META_EVIDENCE_URI", string("/ipfs/local")) : vm.envString("META_EVIDENCE_URI");
        require(vm.indexOf(metaEvidenceUri, "/ipfs/") == 0, MetaEvidenceUriMustBeIpfs());

        if (!isLocal) {
            uint256 fee = IArbitrator(KLEROS_LIQUID).arbitrationCost(abi.encode(AGENTIC_COURT_FAST, JURORS));
            console2.log("Juror fee now, in wei of xDAI:", fee);
            require(fee != 0 && fee <= 2 ether, UnexpectedJurorFee(fee));
        }

        vm.startBroadcast();
        TestUSDC usdc = new TestUSDC();
        MockArbitrator mock = new MockArbitrator(mockRuler, mockFee);
        address kleros = isLocal ? address(new MockArbitrator(mockRuler, 0.75 ether)) : KLEROS_LIQUID;
        SprintEscrow escrow = new SprintEscrow(
            owner, address(usdc), feeRecipient, kleros, address(mock), AGENTIC_COURT_FAST, JURORS, metaEvidenceUri
        );
        vm.stopBroadcast();

        console2.log("SprintEscrow  ", address(escrow));
        console2.log("TestUSDC      ", address(usdc));
        console2.log("MockArbitrator", address(mock));

        // A dry run must not publish addresses that hold no contract.
        if (!vm.isContext(VmSafe.ForgeContext.ScriptBroadcast)) return;
        string memory json = "deployment";
        vm.serializeUint(json, "chainId", block.chainid);
        vm.serializeUint(json, "startBlock", startBlock);
        vm.serializeAddress(json, "SprintEscrow", address(escrow));
        vm.serializeAddress(json, "TestUSDC", address(usdc));
        vm.serializeAddress(json, "MockArbitrator", address(mock));
        vm.serializeAddress(json, "KlerosLiquid", kleros);
        vm.serializeUint(json, "courtId", AGENTIC_COURT_FAST);
        vm.serializeUint(json, "jurors", JURORS);
        string memory output = vm.serializeString(json, "metaEvidenceUri", metaEvidenceUri);
        vm.writeJson(output, string.concat("deployments/", vm.toString(block.chainid), ".json"));
    }
}
