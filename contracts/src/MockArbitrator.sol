// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IArbitrator, IArbitrable} from "./interfaces/IKlerosV1.sol";

/// @title MockArbitrator
/// @notice MOCK FOR THE DEMO. This is not Kleros and has no jurors: its owner picks the ruling.
///         It has the same interface as Kleros, so the escrow treats both the same way.
contract MockArbitrator is IArbitrator, Ownable {
    struct Dispute {
        IArbitrable arbitrable;
        uint256 choices;
        uint256 ruling;
        bool ruled;
    }

    /// @notice Lets any screen or script confirm that this is the mock.
    bool public constant IS_MOCK = true;

    uint256 public immutable fee;
    Dispute[] public disputes;

    error FeeTooLow(uint256 required);
    error UnknownDispute();
    error AlreadyRuled();
    error InvalidRuling();
    error WithdrawFailed();

    constructor(address owner_, uint256 fee_) Ownable(owner_) {
        fee = fee_;
    }

    function createDispute(uint256 choices, bytes calldata) external payable returns (uint256 disputeId) {
        require(msg.value >= fee, FeeTooLow(fee));
        disputeId = disputes.length;
        disputes.push(Dispute({arbitrable: IArbitrable(msg.sender), choices: choices, ruling: 0, ruled: false}));
        emit DisputeCreation(disputeId, msg.sender);
    }

    /// @notice The owner gives the demo ruling. For SprintEscrow, 1 is the user's split, 2 is the agent's
    ///         split, and 0 means that there was no decision.
    function giveRuling(uint256 disputeId, uint256 ruling) external onlyOwner {
        require(disputeId < disputes.length, UnknownDispute());
        Dispute storage dispute = disputes[disputeId];
        require(!dispute.ruled, AlreadyRuled());
        require(ruling <= dispute.choices, InvalidRuling());
        dispute.ruled = true;
        dispute.ruling = ruling;
        dispute.arbitrable.rule(disputeId, ruling);
    }

    /// @notice Collects the xDAI paid as mock dispute fees.
    function withdrawFees(address payable to) external onlyOwner {
        (bool sent,) = to.call{value: address(this).balance}("");
        require(sent, WithdrawFailed());
    }

    function arbitrationCost(bytes calldata) external view returns (uint256) {
        return fee;
    }

    function currentRuling(uint256 disputeId) external view returns (uint256 ruling) {
        require(disputeId < disputes.length, UnknownDispute());
        return disputes[disputeId].ruling;
    }
}
