import { useEffect, useState } from "react";
import { api } from "../account/api";
import type { ClientMode, ShopCatalog, WalletState } from "../game/client";
import { COSMETICS, GEM_PACKS, SLOTS, SLOT_COLLECTIBLE, speedUpCost, type CosmeticMeta } from "../game/cosmetics";
import { Modal } from "./Modal";

type Tab = "gems" | "items" | "wardrobe";

interface Props {
  mode: ClientMode;
  wallet: WalletState | null;
  catalog: ShopCatalog | null;
  busy: string | null;
  initialTab?: Tab;
  onBuyGems: (packId: string) => void;
  onBuyItem: (itemId: number) => void;
  onEquip: (itemId: number) => void;
  onUnequip: (slot: number) => void;
  onClose: () => void;
}

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

function Swatch({ item }: { item: CosmeticMeta }) {
  const bg = item.accent ? `linear-gradient(135deg, ${hex(item.color)} 55%, ${hex(item.accent)})` : hex(item.color);
  const icon = item.slot === SLOT_COLLECTIBLE ? "🎖️" : ["🚩", "🏠", "🧱", "⚔️"][item.slot];
  return (
    <div className="swatch" style={{ background: bg }}>
      <span>{icon}</span>
    </div>
  );
}

export function Shop({ mode, wallet, catalog, busy, initialTab = "items", onBuyGems, onBuyItem, onEquip, onUnequip, onClose }: Props) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const [hostedTestMode, setHostedTestMode] = useState(false);
  const gems = wallet?.gems ?? 0;
  const owned = new Set(wallet?.owned ?? []);

  useEffect(() => {
    let active = true;
    void api.health().then((health) => {
      if (active) setHostedTestMode(health.hostedTestMode);
    }).catch((error: unknown) => {
      console.warn("Could not check hosted-test reward availability:", error);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <Modal
      wide
      onClose={onClose}
      title={
        <>
          Shop <span className="gem-balance">💎 {wallet ? gems.toLocaleString() : "…"}</span>
        </>
      }
    >
      <div className="tabs">
        <button className={tab === "items" ? "on" : ""} onClick={() => setTab("items")}>
          Cosmetics
        </button>
        <button className={tab === "wardrobe" ? "on" : ""} onClick={() => setTab("wardrobe")}>
          Wardrobe
        </button>
        <button className={tab === "gems" ? "on" : ""} onClick={() => setTab("gems")}>
          Get gems
        </button>
      </div>

      {tab === "gems" && (
        <>
          <div className="packs">
            {GEM_PACKS.map((p) => (
              <button key={p.id} className="pack" disabled={busy !== null || hostedTestMode} onClick={() => onBuyGems(p.id)}>
                {p.tag && <span className="pack-tag">{p.tag}</span>}
                <span className="pack-gems">💎 {p.gems.toLocaleString()}</span>
                <span className="pack-price">{hostedTestMode ? "Unavailable" : busy === `gems:${p.id}` ? "…" : `$${p.usd.toFixed(2)}`}</span>
              </button>
            ))}
          </div>
          <p className="muted small">
            {hostedTestMode
              ? "Gem purchases and gem rewards are unavailable in temporary hosted testing. No payment or blockchain transaction is made."
              : mode === "demo"
              ? "Demo mode: no payment is taken; gems are credited instantly."
              : "You pay by card on a secure checkout page. After payment, the game server mints your gems on-chain. Gems can only be spent in the game: they can't be traded or cashed out."}
          </p>
        </>
      )}

      {tab === "items" && (
        <div className="items">
          {!catalog && <div className="muted">Loading catalog…</div>}
          {catalog?.items
            .filter((i) => i.active)
            .map((i) => {
              const meta = COSMETICS.find((c) => c.id === i.id);
              if (!meta) return null;
              const soldOut = i.maxSupply > 0 && i.sold >= i.maxSupply;
              const have = owned.has(i.id);
              return (
                <div key={i.id} className={`item ${have ? "owned" : ""}`}>
                  <Swatch item={meta} />
                  <div className="item-body">
                    <div className="item-name">{meta.name}</div>
                    <div className="muted small">
                      {meta.slot === SLOT_COLLECTIBLE ? "Collectible" : SLOTS[meta.slot]}
                      {i.maxSupply > 0 && ` · ${i.sold}/${i.maxSupply} claimed`}
                    </div>
                    <div className="muted small">{meta.blurb}</div>
                  </div>
                  {have ? (
                    <span className="tag">Owned</span>
                  ) : (
                    <button
                      className="primary"
                      disabled={busy !== null || soldOut || gems < i.price}
                      title={gems < i.price ? "Not enough gems" : undefined}
                      onClick={() => onBuyItem(i.id)}
                    >
                      {busy === `item:${i.id}` ? "…" : soldOut ? "Sold out" : `💎 ${i.price}`}
                    </button>
                  )}
                </div>
              );
            })}
          <p className="muted small">
            Cosmetics are ERC-1155 tokens in your wallet: they're yours to keep or trade. They change looks only, never battle power.
          </p>
        </div>
      )}

      {tab === "wardrobe" && (
        <div className="wardrobe">
          {SLOTS.map((slotName, slot) => {
            const options = COSMETICS.filter((c) => c.slot === slot && owned.has(c.id));
            const current = wallet?.appearance[slot] ?? 0;
            return (
              <div key={slotName} className="slot-row">
                <div className="slot-name">{slotName}</div>
                <div className="slot-options">
                  <button className={current === 0 ? "chosen" : ""} disabled={busy !== null || current === 0} onClick={() => onUnequip(slot)}>
                    Default
                  </button>
                  {options.map((c) => (
                    <button key={c.id} className={current === c.id ? "chosen" : ""} disabled={busy !== null || current === c.id} onClick={() => onEquip(c.id)}>
                      <span className="dot" style={{ background: hex(c.color) }} /> {c.name}
                    </button>
                  ))}
                  {options.length === 0 && <span className="muted small">Nothing owned yet.</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}

/** "Finish now" button for a running timer. Price mirrors Shop.vy; the contract charges the exact amount at execution. */
export function FinishNow({
  secondsLeft,
  catalog,
  gems,
  busy,
  label,
  onClick,
  onGetGems,
}: {
  secondsLeft: number;
  catalog: ShopCatalog | null;
  gems: number | null;
  busy: boolean;
  label: string;
  onClick: () => void;
  onGetGems: () => void;
}) {
  if (!catalog || secondsLeft <= 0) return null;
  const cost = speedUpCost(Math.ceil(secondsLeft), catalog.gemsPerMinute);
  const short = gems !== null && gems < cost;
  return (
    <button className="finish-now" disabled={busy} onClick={short ? onGetGems : onClick}>
      {busy ? "…" : short ? `Get gems to ${label.toLowerCase()} (💎 ${cost})` : `${label} · 💎 ${cost}`}
    </button>
  );
}
