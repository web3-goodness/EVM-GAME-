import { GameError } from "./client";
import { BUILDING_META, UNIT_META, fmtTime } from "./meta";
import { RESOURCE_NAMES } from "./rules";

const n = (x: unknown) => Number(x as bigint | number);

const MESSAGES: Record<string, (a: readonly unknown[]) => string> = {
  AlreadyFounded: () => "This wallet already founded a colony.",
  InvalidName: () => "Colony names must be 3 to 24 characters.",
  NotColonyOwner: () => "You don't own this colony.",
  UnknownColony: () => "That colony doesn't exist.",
  BuilderBusy: (a) => `Your builder is busy for another ${fmtTime(n(a[0]) - Math.floor(Date.now() / 1000))}.`,
  MaxLevelReached: () => "This building is already at max level.",
  TownHallTooLow: (a) => `Upgrade your Town Hall to level ${n(a[0])} first.`,
  InsufficientResources: (a) =>
    `Not enough ${RESOURCE_NAMES[n(a[0])]}: you have ${n(a[1]).toLocaleString()}, need ${n(a[2]).toLocaleString()}.`,
  ZeroCount: () => "Choose at least one unit.",
  TrainingBusy: () => "The barracks is still training the current batch.",
  BarracksTooLow: (a) => `Requires ${BUILDING_META[5].name} level ${n(a[0])}.`,
  ArmyFull: (a) => `Not enough army space: ${n(a[0])} used + ${n(a[1])} needed > ${n(a[2])} capacity.`,
  NotEnoughUnits: (a) => `Not enough ${UNIT_META[n(a[0])].name}s.`,
  CannotAttackSelf: () => "You can't attack your own colony.",
  AlreadyInBattle: () => "One of these colonies is already in a battle.",
  TargetShielded: (a) => `That colony is shielded for another ${fmtTime(n(a[0]) - Math.floor(Date.now() / 1000))}.`,
  OutOfRange: (a) => `Too weak a target: you have ${n(a[0])} trophies, they have ${n(a[1])}. Pick someone closer to your level.`,
  NoUnitsSent: () => "Send at least one soldier.",
  // Vyper economy contracts (string reverts)
  "Gems: not enough gems": () => "Not enough gems. Top up in the Shop.",
  "Gems: not transferable": () => "Gems can't be transferred between players.",
  "Shop: not for sale": () => "That item isn't for sale.",
  "Shop: sold out": () => "Sold out: every copy of this limited item has been claimed.",
  "Shop: already owned": () => "You already own this item.",
  "Shop: nothing to speed up": () => "Nothing to speed up: it's already finished.",
  "Shop: not your colony": () => "You don't own this colony.",
  "Shop: you don't own this": () => "Buy this item before equipping it.",
  "Shop: not equippable": () => "This is a collectible and can't be equipped.",
  "Shop: unknown item": () => "Unknown item.",
  "Shop: unknown pack": () => "Unknown gem pack.",
};

export function friendlyError(e: unknown): string {
  if (e instanceof GameError) return MESSAGES[e.errorName]?.(e.args) ?? `Transaction reverted: ${e.errorName}`;
  if (e instanceof Error) {
    const msg = (e as { shortMessage?: string }).shortMessage ?? e.message;
    return msg.length > 160 ? msg.slice(0, 160) + "…" : msg;
  }
  return String(e);
}
