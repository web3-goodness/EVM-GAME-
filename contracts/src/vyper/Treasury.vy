# pragma version ~=0.4.3
"""
@title Treasury
@notice Holds the game's on-chain funds: cosmetic royalties (ETH and tokens) and, from Phase 5, the
        season prize pool. Withdrawals need TREASURER_ROLE; on mainnet that role belongs to a Safe
        multisig so no single key can move funds.
"""

from ethereum.ercs import IERC20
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

TREASURER_ROLE: public(constant(bytes32)) = keccak256("TREASURER_ROLE")


event Received:
    sender: indexed(address)
    amount: uint256


event Withdrawn:
    to: indexed(address)
    amount: uint256
    memo: String[64]


event TokenWithdrawn:
    token: indexed(address)
    to: indexed(address)
    amount: uint256
    memo: String[64]


@deploy
def __init__():
    access_control.__init__()


@external
@payable
def __default__():
    log Received(sender=msg.sender, amount=msg.value)


@external
@nonreentrant
def withdraw(to: address, amount: uint256, memo: String[64]):
    access_control._check_role(TREASURER_ROLE, msg.sender)
    assert to != empty(address), "Treasury: zero address"
    assert amount <= self.balance, "Treasury: insufficient ETH"
    raw_call(to, b"", value=amount)
    log Withdrawn(to=to, amount=amount, memo=memo)


@external
@nonreentrant
def withdraw_token(token: IERC20, to: address, amount: uint256, memo: String[64]):
    access_control._check_role(TREASURER_ROLE, msg.sender)
    assert to != empty(address), "Treasury: zero address"
    assert extcall token.transfer(to, amount, default_return_value=True), "Treasury: transfer failed"
    log TokenWithdrawn(token=token.address, to=to, amount=amount, memo=memo)
