# pragma version ~=0.4.3
"""
@title Cosmetics
@notice Empire Wars skins: banners, roof themes, wall styles, troop colours and season passes.
        ERC-1155 tokens that players own and can trade. Cosmetics never change battle results.
@dev Built from snekmate's audited ERC-1155 and ERC-2981 (royalties) modules. Only minters (the Shop)
     can create new tokens. Royalties on secondary sales go to the Treasury.
"""

from ethereum.ercs import IERC165

implements: IERC165

from snekmate.auth import ownable

initializes: ownable

from snekmate.tokens import erc1155

initializes: erc1155[ownable := ownable]

from snekmate.extensions import erc2981

initializes: erc2981[ownable := ownable]

exports: (
    ownable.owner,
    erc1155.safeTransferFrom,
    erc1155.safeBatchTransferFrom,
    erc1155.balanceOf,
    erc1155.balanceOfBatch,
    erc1155.setApprovalForAll,
    erc1155.isApprovedForAll,
    erc1155.uri,
    erc1155.total_supply,
    erc1155.exists,
    erc1155.is_minter,
    erc1155.set_minter,
    erc1155.set_uri,
    erc1155.safe_mint,
    erc1155.burn,
    erc1155.transfer_ownership,
    erc1155.renounce_ownership,
    erc2981.royaltyInfo,
    erc2981.set_default_royalty,
    erc2981.set_token_royalty,
)

name: public(constant(String[25])) = "Empire Wars Cosmetics"
symbol: public(constant(String[5])) = "EWCOS"

# ERC-165, ERC-1155, ERC-1155 Metadata URI, ERC-2981
_SUPPORTED_INTERFACES: constant(bytes4[4]) = [0x01FFC9A7, 0xD9B67A26, 0x0E89341C, 0x2A55205A]


@deploy
def __init__(base_uri_: String[80], royalty_receiver: address, royalty_bps: uint96):
    ownable.__init__()
    erc1155.__init__(base_uri_)
    erc2981.__init__()
    erc2981._set_default_royalty(royalty_receiver, royalty_bps)


@external
@view
def supportsInterface(interface_id: bytes4) -> bool:
    return interface_id in _SUPPORTED_INTERFACES
