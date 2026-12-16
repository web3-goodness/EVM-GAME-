// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Solidity views of the Vyper economy contracts (src/vyper/*.vy), for tests and scripts.

interface IAccessControlVy {
    function DEFAULT_ADMIN_ROLE() external view returns (bytes32);
    function hasRole(bytes32 role, address account) external view returns (bool);
    function grantRole(bytes32 role, address account) external;
    function revokeRole(bytes32 role, address account) external;
}

interface IGems is IAccessControlVy {
    function MINTER_ROLE() external view returns (bytes32);
    function SPENDER_ROLE() external view returns (bytes32);
    function name() external view returns (string memory);
    function symbol() external view returns (string memory);
    function decimals() external view returns (uint8);
    function balanceOf(address account) external view returns (uint256);
    function totalSupply() external view returns (uint256);
    function allowance(address owner, address spender) external view returns (uint256);
    function order_fulfilled(bytes32 orderId) external view returns (bool);
    function daily_mint_cap() external view returns (uint256);
    function mint(address to, uint256 amount, bytes32 orderId) external;
    function spend(address account, uint256 amount, bytes32 reason) external;
    function set_daily_mint_cap(uint256 cap) external;
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address owner, address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
}

interface ICosmetics {
    function owner() external view returns (address);
    function balanceOf(address owner, uint256 id) external view returns (uint256);
    function safeTransferFrom(address owner, address to, uint256 id, uint256 amount, bytes calldata data) external;
    function set_minter(address minter, bool status) external;
    function is_minter(address minter) external view returns (bool);
    function safe_mint(address owner, uint256 id, uint256 amount, bytes calldata data) external;
    function total_supply(uint256 id) external view returns (uint256);
    function royaltyInfo(uint256 tokenId, uint256 salePrice) external view returns (address, uint256);
    function supportsInterface(bytes4 interfaceId) external view returns (bool);
    function uri(uint256 id) external view returns (string memory);
}

interface IShop is IAccessControlVy {
    struct CatalogEntry {
        uint256 id;
        uint256 price;
        uint8 slot;
        uint256 max_supply;
        uint256 sold;
        bool active;
    }

    function CATALOG_ROLE() external view returns (bytes32);
    function gems_per_minute() external view returns (uint256);
    function set_item(uint256 itemId, uint256 price, uint8 slot, uint256 maxSupply, bool active) external;
    function catalog() external view returns (CatalogEntry[] memory);
    function buy(uint256 itemId) external;
    function speed_up_cost(uint256 secondsLeft) external view returns (uint256);
    function speed_up_upgrade(uint256 colonyId) external;
    function speed_up_training(uint256 colonyId) external;
    function equip(uint256 colonyId, uint256 itemId) external;
    function unequip(uint256 colonyId, uint8 slot) external;
    function appearance(uint256 colonyId) external view returns (uint256[4] memory);
}

interface ITreasury is IAccessControlVy {
    function TREASURER_ROLE() external view returns (bytes32);
    function withdraw(address to, uint256 amount, string calldata memo) external;
    function withdraw_token(address token, address to, uint256 amount, string calldata memo) external;
}
