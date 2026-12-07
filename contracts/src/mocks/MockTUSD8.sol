// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";

/// @notice LOCAL DEVELOPMENT AND TESTS ONLY. Stand-in for tUSD8 (6 decimals, EIP-2612 permit) on Anvil.
///         On Aevum Testnet AgentRouter uses the official tUSD8 at 0x456569838f1d43009A91ebA4263147Afd7233483.
contract MockTUSD8 is ERC20, ERC20Permit {
    constructor() ERC20("Mock tUSD8 (local only)", "tUSD8") ERC20Permit("Mock tUSD8 (local only)") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// @notice Open mint, standing in for the public faucet in local development.
    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}
