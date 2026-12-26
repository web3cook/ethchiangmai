// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @dev The parts of Kleros v1 that this project uses. Kleros on Gnosis is version 1, and follows the
///      ERC-792 (arbitration) and ERC-1497 (evidence) standards. Names and event layouts must match
///      the standards exactly, because Kleros's own tools read them.

/// @notice ERC-792, the court. On Gnosis this is xKlerosLiquid.
interface IArbitrator {
    event DisputeCreation(uint256 indexed _disputeID, address indexed _arbitrable);

    /// @dev Kleros draws one juror for each full juror fee sent, so send exactly the cost.
    function createDispute(uint256 _choices, bytes calldata _extraData) external payable returns (uint256 disputeID);

    /// @param _extraData `abi.encode(uint256 courtId, uint256 jurors)`
    function arbitrationCost(bytes calldata _extraData) external view returns (uint256 cost);

    function currentRuling(uint256 _disputeID) external view returns (uint256 ruling);
}

/// @notice ERC-792, a contract that Kleros can rule on.
interface IArbitrable {
    event Ruling(address indexed _arbitrator, uint256 indexed _disputeID, uint256 _ruling);

    function rule(uint256 _disputeID, uint256 _ruling) external;
}

/// @notice ERC-1497, how jurors find the question and the evidence. `_evidence` is a link to a JSON file.
interface IEvidence {
    event MetaEvidence(uint256 indexed _metaEvidenceID, string _evidence);

    event Dispute(
        address indexed _arbitrator, uint256 indexed _disputeID, uint256 _metaEvidenceID, uint256 _evidenceGroupID
    );

    event Evidence(
        address indexed _arbitrator, uint256 indexed _evidenceGroupID, address indexed _party, string _evidence
    );
}
