# pragma version ~=0.4.3
"""
@title Gems
@notice Empire Wars premium currency.
        - Bought with a card: the payment backend (MINTER_ROLE) mints after the payment is confirmed.
        - Spent in the Shop (SPENDER_ROLE), which burns them.
        - NOT transferable between players. That keeps Gems an in-game currency rather than a
          tradeable financial asset, and stops account farming / gem resale.
@dev Exposes the read side of ERC-20 (balanceOf, totalSupply, decimals...) so wallets and indexers can
     display balances; transfer, transferFrom and approve always revert.
     Safety rails for the minter key: every payment order can be fulfilled once, and total minting per
     UTC day is capped.
"""

from snekmate.auth import access_control

initializes: access_control

exports: (
    access_control.DEFAULT_ADMIN_ROLE,
    access_control.hasRole,
    access_control.getRoleAdmin,
    access_control.grantRole,
    access_control.revokeRole,
    access_control.renounceRole,
    access_control.supportsInterface,
)

MINTER_ROLE: public(constant(bytes32)) = keccak256("MINTER_ROLE")
SPENDER_ROLE: public(constant(bytes32)) = keccak256("SPENDER_ROLE")

name: public(constant(String[25])) = "Empire Wars Gems"
symbol: public(constant(String[5])) = "GEMS"
decimals: public(constant(uint8)) = 0

balanceOf: public(HashMap[address, uint256])
totalSupply: public(uint256)

# payment order id => already fulfilled (webhooks can be delivered more than once)
order_fulfilled: public(HashMap[bytes32, bool])
daily_mint_cap: public(uint256)
minted_on_day: public(HashMap[uint256, uint256])


event Transfer:
    sender: indexed(address)
    receiver: indexed(address)
    value: uint256


event GemsPurchased:
    buyer: indexed(address)
    amount: uint256
    order_id: indexed(bytes32)


event GemsSpent:
    account: indexed(address)
    amount: uint256
    reason: indexed(bytes32)


event DailyMintCapSet:
    cap: uint256


@deploy
def __init__(daily_mint_cap_: uint256):
    access_control.__init__()
    self.daily_mint_cap = daily_mint_cap_
    log DailyMintCapSet(cap=daily_mint_cap_)


@external
def mint(to: address, amount: uint256, order_id: bytes32):
    """
    @notice Credit Gems for a confirmed payment. `order_id` is the payment provider's id (hashed).
    """
    access_control._check_role(MINTER_ROLE, msg.sender)
    assert to != empty(address), "Gems: mint to zero address"
    assert amount > 0, "Gems: zero amount"
    assert not self.order_fulfilled[order_id], "Gems: order already fulfilled"

    day: uint256 = block.timestamp // 86400
    minted_today: uint256 = self.minted_on_day[day] + amount
    assert minted_today <= self.daily_mint_cap, "Gems: daily mint cap reached"

    self.minted_on_day[day] = minted_today
    self.order_fulfilled[order_id] = True
    self.balanceOf[to] += amount
    self.totalSupply += amount
    log Transfer(sender=empty(address), receiver=to, value=amount)
    log GemsPurchased(buyer=to, amount=amount, order_id=order_id)


@external
def spend(account: address, amount: uint256, reason: bytes32):
    """
    @notice Burn Gems from `account` for a purchase. Only the Shop may call this, and the Shop only ever
            spends from the player calling it.
    """
    access_control._check_role(SPENDER_ROLE, msg.sender)
    balance: uint256 = self.balanceOf[account]
    assert balance >= amount, "Gems: not enough gems"
    self.balanceOf[account] = balance - amount
    self.totalSupply -= amount
    log Transfer(sender=account, receiver=empty(address), value=amount)
    log GemsSpent(account=account, amount=amount, reason=reason)


@external
def set_daily_mint_cap(cap: uint256):
    access_control._check_role(access_control.DEFAULT_ADMIN_ROLE, msg.sender)
    self.daily_mint_cap = cap
    log DailyMintCapSet(cap=cap)


# ---------------------------------------------------------------- non-transferable ERC-20 surface


@external
@view
def allowance(owner: address, spender: address) -> uint256:
    return 0


@external
def transfer(to: address, amount: uint256) -> bool:
    raise "Gems: not transferable"


@external
def transferFrom(owner: address, to: address, amount: uint256) -> bool:
    raise "Gems: not transferable"


@external
def approve(spender: address, amount: uint256) -> bool:
    raise "Gems: not transferable"
