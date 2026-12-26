// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title TestUSDC
/// @notice TEST MONEY FOR THE DEMO, WITH NO VALUE. It is not USDC, not made by Circle and not backed by
///         anything. Anyone can create any amount for free.
contract TestUSDC is ERC20 {
    /// @notice Lets any screen or script confirm that this is test money.
    bool public constant IS_TEST_TOKEN = true;
    uint256 public constant MAX_MINT = 1_000_000e6; // 1,000,000 per call

    error MintTooLarge(uint256 max);

    constructor() ERC20("Test USDC (no value)", "tUSDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        require(amount <= MAX_MINT, MintTooLarge(MAX_MINT));
        _mint(to, amount);
    }
}
