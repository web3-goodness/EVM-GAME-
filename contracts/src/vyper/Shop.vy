# pragma version ~=0.4.3
"""
@title Shop
@notice Where Gems are spent:
        - Cosmetics: banners, roof themes, wall styles, troop colours (ERC-1155, minted on purchase).
        - Speed-ups: finish a building upgrade or a training batch now (priced per remaining minute).
        - Wardrobe: equip owned cosmetics on your colony. An item stops showing if you sell it.
@dev Gems only ever buy looks and time, never combat power. The Shop only spends Gems from `msg.sender`.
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


interface IGems:
    def spend(account: address, amount: uint256, reason: bytes32): nonpayable


interface ICosmetics:
    def safe_mint(owner: address, id: uint256, amount: uint256, data: Bytes[1_024]): nonpayable
    def balanceOf(owner: address, id: uint256) -> uint256: view


interface IColonyNFT:
    def ownerOf(token_id: uint256) -> address: view


interface IColonyCore:
    def upgradeInfo(colony_id: uint256) -> (bool, uint8, uint64): view
    def finishUpgradeNow(colony_id: uint256): nonpayable


interface IBarracks:
    def queueOf(colony_id: uint256) -> (uint8, uint32, uint64): view
    def finishTrainingNow(colony_id: uint256): nonpayable


CATALOG_ROLE: public(constant(bytes32)) = keccak256("CATALOG_ROLE")
SLOTS: public(constant(uint8)) = 4  # 0 banner, 1 roofs, 2 walls, 3 troops
COLLECTIBLE: public(constant(uint8)) = 255  # owned but not equippable (e.g. season pass)
MAX_ITEMS: constant(uint256) = 256

_REASON_ITEM: constant(bytes32) = keccak256("SHOP_ITEM")
_REASON_SPEEDUP_BUILD: constant(bytes32) = keccak256("SPEEDUP_BUILD")
_REASON_SPEEDUP_TRAIN: constant(bytes32) = keccak256("SPEEDUP_TRAIN")


struct Item:
    price: uint256
    slot: uint8
    max_supply: uint256  # 0 = unlimited
    sold: uint256
    active: bool


struct CatalogEntry:
    id: uint256
    price: uint256
    slot: uint8
    max_supply: uint256
    sold: uint256
    active: bool


gems: public(immutable(IGems))
cosmetics: public(immutable(ICosmetics))
colonies: public(immutable(IColonyNFT))
core: public(immutable(IColonyCore))
barracks: public(immutable(IBarracks))

gems_per_minute: public(uint256)
items: public(HashMap[uint256, Item])
listed: public(HashMap[uint256, bool])
item_ids: public(DynArray[uint256, MAX_ITEMS])
equipped: public(HashMap[uint256, HashMap[uint8, uint256]])


event ItemListed:
    item_id: indexed(uint256)
    price: uint256
    slot: uint8
    max_supply: uint256
    active: bool


event ItemBought:
    buyer: indexed(address)
    item_id: indexed(uint256)
    price: uint256


event SpedUp:
    colony_id: indexed(uint256)
    kind: uint8  # 0 = building upgrade, 1 = training
    gems: uint256


event Equipped:
    colony_id: indexed(uint256)
    slot: uint8
    item_id: uint256


event GemsPerMinuteSet:
    gems_per_minute: uint256


@deploy
def __init__(
    gems_: IGems,
    cosmetics_: ICosmetics,
    colonies_: IColonyNFT,
    core_: IColonyCore,
    barracks_: IBarracks,
    gems_per_minute_: uint256,
):
    access_control.__init__()
    access_control._grant_role(CATALOG_ROLE, msg.sender)
    gems = gems_
    cosmetics = cosmetics_
    colonies = colonies_
    core = core_
    barracks = barracks_
    self.gems_per_minute = gems_per_minute_


# ---------------------------------------------------------------- catalog


@external
def set_item(item_id: uint256, price: uint256, slot: uint8, max_supply: uint256, active: bool):
    access_control._check_role(CATALOG_ROLE, msg.sender)
    assert item_id != 0, "Shop: invalid item id"
    assert price > 0, "Shop: free items not allowed"
    assert slot < SLOTS or slot == COLLECTIBLE, "Shop: invalid slot"
    sold: uint256 = self.items[item_id].sold
    assert max_supply == 0 or max_supply >= sold, "Shop: supply below sold"
    if not self.listed[item_id]:
        self.listed[item_id] = True
        self.item_ids.append(item_id)
    self.items[item_id] = Item(price=price, slot=slot, max_supply=max_supply, sold=sold, active=active)
    log ItemListed(item_id=item_id, price=price, slot=slot, max_supply=max_supply, active=active)


@external
@view
def catalog() -> DynArray[CatalogEntry, MAX_ITEMS]:
    out: DynArray[CatalogEntry, MAX_ITEMS] = []
    for item_id: uint256 in self.item_ids:
        item: Item = self.items[item_id]
        out.append(
            CatalogEntry(
                id=item_id,
                price=item.price,
                slot=item.slot,
                max_supply=item.max_supply,
                sold=item.sold,
                active=item.active,
            )
        )
    return out


@external
def set_gems_per_minute(gems_per_minute_: uint256):
    access_control._check_role(access_control.DEFAULT_ADMIN_ROLE, msg.sender)
    self.gems_per_minute = gems_per_minute_
    log GemsPerMinuteSet(gems_per_minute=gems_per_minute_)


# ---------------------------------------------------------------- buying


@external
@nonreentrant
def buy(item_id: uint256):
    item: Item = self.items[item_id]
    assert item.active, "Shop: not for sale"
    assert item.max_supply == 0 or item.sold < item.max_supply, "Shop: sold out"
    assert staticcall cosmetics.balanceOf(msg.sender, item_id) == 0, "Shop: already owned"
    self.items[item_id].sold = item.sold + 1
    extcall gems.spend(msg.sender, item.price, _REASON_ITEM)
    extcall cosmetics.safe_mint(msg.sender, item_id, 1, b"")
    log ItemBought(buyer=msg.sender, item_id=item_id, price=item.price)


@external
@view
def speed_up_cost(seconds_left: uint256) -> uint256:
    return self._speed_up_cost(seconds_left)


@external
@nonreentrant
def speed_up_upgrade(colony_id: uint256):
    self._only_colony_owner(colony_id)
    upgrading: bool = False
    target: uint8 = 0
    ends_at: uint64 = 0
    upgrading, target, ends_at = staticcall core.upgradeInfo(colony_id)
    assert upgrading, "Shop: nothing to speed up"
    cost: uint256 = self._speed_up_cost(convert(ends_at, uint256) - block.timestamp)
    extcall gems.spend(msg.sender, cost, _REASON_SPEEDUP_BUILD)
    extcall core.finishUpgradeNow(colony_id)
    log SpedUp(colony_id=colony_id, kind=0, gems=cost)


@external
@nonreentrant
def speed_up_training(colony_id: uint256):
    self._only_colony_owner(colony_id)
    unit: uint8 = 0
    remaining: uint32 = 0
    finishes_at: uint64 = 0
    unit, remaining, finishes_at = staticcall barracks.queueOf(colony_id)
    assert remaining > 0 and convert(finishes_at, uint256) > block.timestamp, "Shop: nothing to speed up"
    cost: uint256 = self._speed_up_cost(convert(finishes_at, uint256) - block.timestamp)
    extcall gems.spend(msg.sender, cost, _REASON_SPEEDUP_TRAIN)
    extcall barracks.finishTrainingNow(colony_id)
    log SpedUp(colony_id=colony_id, kind=1, gems=cost)


# ---------------------------------------------------------------- wardrobe


@external
def equip(colony_id: uint256, item_id: uint256):
    self._only_colony_owner(colony_id)
    assert self.listed[item_id], "Shop: unknown item"
    slot: uint8 = self.items[item_id].slot
    assert slot < SLOTS, "Shop: not equippable"
    assert staticcall cosmetics.balanceOf(msg.sender, item_id) > 0, "Shop: you don't own this"
    self.equipped[colony_id][slot] = item_id
    log Equipped(colony_id=colony_id, slot=slot, item_id=item_id)


@external
def unequip(colony_id: uint256, slot: uint8):
    self._only_colony_owner(colony_id)
    assert slot < SLOTS, "Shop: invalid slot"
    self.equipped[colony_id][slot] = 0
    log Equipped(colony_id=colony_id, slot=slot, item_id=0)


@external
@view
def appearance(colony_id: uint256) -> uint256[4]:
    """
    @notice What the colony shows in each slot. Items the colony's owner no longer holds are ignored.
    """
    owner: address = staticcall colonies.ownerOf(colony_id)
    out: uint256[4] = empty(uint256[4])
    for s: uint256 in range(4):
        item_id: uint256 = self.equipped[colony_id][convert(s, uint8)]
        if item_id != 0 and staticcall cosmetics.balanceOf(owner, item_id) > 0:
            out[s] = item_id
    return out


# ---------------------------------------------------------------- internal


@internal
@view
def _only_colony_owner(colony_id: uint256):
    assert staticcall colonies.ownerOf(colony_id) == msg.sender, "Shop: not your colony"


@internal
@view
def _speed_up_cost(seconds_left: uint256) -> uint256:
    if seconds_left == 0:
        return 0
    return (seconds_left + 59) // 60 * self.gems_per_minute
