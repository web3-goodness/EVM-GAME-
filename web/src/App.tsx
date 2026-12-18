import { lazy, startTransition, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { GameClient } from "./game/client";
import { friendlyError } from "./game/errors";
import { BUILDING_META, UNIT_META } from "./game/meta";
import { Building, liveColony, type ColonySnapshot, type GameConfig, type Unit } from "./game/rules";
import { BarracksPanel } from "./ui/BarracksPanel";
import { BuildingPanel, ColonyOverview } from "./ui/BuildingPanel";
import { ConnectScreen } from "./ui/ConnectScreen";
import { FoundColony } from "./ui/FoundColony";
import { Hud } from "./ui/Hud";
import { FinishNow, Shop } from "./ui/Shop";
import { lookOf } from "./game/cosmetics";
import { Toasts, useToasts } from "./ui/Toasts";
import { ArmyBar } from "./ui/ArmyBar";
import { AttackModal } from "./ui/AttackModal";
import { BattleLog, Leaderboard } from "./ui/Leaderboard";
import type { BattleRecord, ShopCatalog, TargetInfo, WalletState } from "./game/client";
import { profileComplete, type AccountUser } from "./account/api";
import { ChainClient } from "./game/chainClient";
import { useAccount } from "./account/useAccount";
import { AuthScreen } from "./ui/account/AuthScreen";
import { VerifyScreen } from "./ui/account/VerifyScreen";
import { ProfileSetup } from "./ui/account/ProfileSetup";
import { Lobby } from "./ui/account/Lobby";
import { ErrorBoundary } from "./ui/ErrorBoundary";

// The colony map and battle replays use Phaser, a large engine: it loads only when a colony is opened, so the
// lobby (and the Champion Duel) start without it.
const PhaserView = lazy(() => import("./scene/PhaserView").then((m) => ({ default: m.PhaserView })));
const ColonyView3D = lazy(() => import("./scene/ColonyView3D").then((m) => ({ default: m.ColonyView3D })));
// The 3D colony is a preview for now: the 2D map stays the default until the switch is approved.
const COLONY_VIEW_KEY = "empire-wars:colony-view";
const initialColonyView = (): "2d" | "3d" => {
  const q = typeof location !== "undefined" ? new URLSearchParams(location.search).get("colony") : null;
  if (q === "3d" || q === "2d") return q;
  return localStorage.getItem(COLONY_VIEW_KEY) === "3d" ? "3d" : "2d";
};
const LiveShooter = lazy(() => import("./ui/war/LiveShooter").then((m) => ({ default: m.LiveShooter })));
const BattleReplay = lazy(() => import("./ui/BattleReplay").then((m) => ({ default: m.BattleReplay })));

/** Top-level router: account onboarding first, then the lobby, then the colony game. */
export function App() {
  const account = useAccount();
  const [devCode, setDevCode] = useState<string | undefined>();
  const [inColony, setInColony] = useState(false);

  if (account.status === "loading")
    return (
      <div className="center-screen title-bg">
        <div className="loading-brand">⚔</div>
      </div>
    );
  const user = account.user;
  if (!user) return <AuthScreen account={account} onRegistered={setDevCode} />;
  if (!user.emailVerified) return <VerifyScreen account={account} devCode={devCode} />;
  if (!profileComplete(user)) return <ProfileSetup account={account} />;
  if (inColony && user.colonyUnlocked) return <ColonyGame user={user} onExit={() => setInColony(false)} />;
  return <Lobby account={account} onEnterEmpire={() => setInColony(true)} />;
}

/**
 * The colony game, reached from the lobby once colony creation is unlocked. It signs straight in with the
 * account's server-held wallet, so there is no wallet or network to pick. The demo is only an offline fallback.
 */
function ColonyGame({ user, onExit }: { user: AccountUser; onExit: () => void }) {
  const [client, setClient] = useState<GameClient | null>(null);
  const [connecting, setConnecting] = useState(true);
  const [offline, setOffline] = useState<string | null>(null);
  const [cfg, setCfg] = useState<GameConfig | null>(null);
  const [colonyId, setColonyId] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!user.walletAddress) {
      setOffline("Your account has no game wallet yet. Sign out and in again.");
      setConnecting(false);
      return;
    }
    ChainClient.connectCustodial(user.walletAddress, user.username)
      .then((c) => !cancelled && setClient(c))
      .catch((e) => !cancelled && setOffline(friendlyError(e)))
      .finally(() => !cancelled && setConnecting(false));
    return () => {
      cancelled = true;
    };
  }, [user.walletAddress, user.username]);

  useEffect(() => {
    if (!client) return;
    let cancelled = false;
    Promise.all([client.loadConfig(), client.findMyColony()])
      .then(([c, id]) => {
        if (cancelled) return;
        setCfg(c);
        setColonyId(id);
      })
      .catch((e) => !cancelled && setError(friendlyError(e)));
    return () => {
      cancelled = true;
    };
  }, [client]);

  // Leaving the game always returns to the lobby.
  const disconnect = () => {
    setClient(null);
    setCfg(null);
    setColonyId(undefined);
    setError(null);
    onExit();
  };

  if (connecting)
    return (
      <div className="center-screen title-bg">
        <div className="match-card">
          <div className="match-spinner" />
          <h1 className="screen-title">Entering your empire…</h1>
        </div>
      </div>
    );
  if (!client) return <ConnectScreen onConnected={setClient} onBack={onExit} offline={offline} />;
  if (error)
    return (
      <div className="center-screen">
        <div className="card">
          <h2>Something went wrong</h2>
          <p className="muted">{error}</p>
          <button onClick={disconnect}>Back</button>
        </div>
      </div>
    );
  if (!cfg || colonyId === undefined) return <div className="center-screen muted">Loading colony…</div>;
  if (colonyId === null) return <FoundColony client={client} onFounded={setColonyId} onBack={disconnect} />;
  return <Game client={client} cfg={cfg} colonyId={colonyId} onLeave={disconnect} />;
}

function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() / 1000), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

function Game({ client, cfg, colonyId, onLeave }: { client: GameClient; cfg: GameConfig; colonyId: string; onLeave: () => void }) {
  const [snap, setSnap] = useState<ColonySnapshot | null>(null);
  const [selected, setSelected] = useState<Building | null>(null);
  const [colonyView, setColonyView] = useState(initialColonyView);
  // A transition, and one Suspense boundary per view: otherwise React hides the mounted 2D map (display: none) while
  // the 3D code loads, and Phaser, finding its container 0x0, throws "Framebuffer status: Incomplete Attachment".
  const switchView = () =>
    startTransition(() =>
      setColonyView((v) => {
        const next = v === "3d" ? "2d" : "3d";
        localStorage.setItem(COLONY_VIEW_KEY, next);
        return next;
      }),
    );
  const [busy, setBusy] = useState<string | null>(null);
  const [panel, setPanel] = useState<"attack" | "leaderboard" | "log" | null>(null);
  const [replay, setReplay] = useState<BattleRecord | null>(null);
  const [shooterPractice, setShooterPractice] = useState(false);
  const [shopTab, setShopTab] = useState<"gems" | "items" | "wardrobe" | null>(null);
  const [wallet, setWallet] = useState<WalletState | null>(null);
  const [catalog, setCatalog] = useState<ShopCatalog | null>(null);
  const { items: toastItems, push: toast } = useToasts();
  const now = useNow(250);
  const sec = Math.floor(now);

  const refresh = useCallback(async () => {
    try {
      setSnap(await client.loadColony(colonyId));
    } catch (e) {
      toast(friendlyError(e), "error");
    }
  }, [client, colonyId, toast]);

  const refreshEconomy = useCallback(async () => {
    try {
      const [w, c] = await Promise.all([client.wallet(colonyId), client.shopCatalog()]);
      setWallet(w);
      setCatalog(c);
    } catch (e) {
      console.warn("Shop unavailable:", e);
    }
  }, [client, colonyId]);

  useEffect(() => {
    refresh();
    refreshEconomy();
    const t = setInterval(() => {
      refresh();
      refreshEconomy();
    }, client.mode === "demo" ? 5000 : 10000);
    return () => clearInterval(t);
  }, [refresh, refreshEconomy, client.mode]);

  // Back from card checkout: the payment server mints gems once the payment webhook arrives.
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    const status = q.get("checkout");
    if (!status) return;
    history.replaceState(null, "", location.pathname);
    if (status === "success") {
      toast("Payment received. Your gems will arrive in a few seconds.", "success");
      let n = 0;
      const t = setInterval(() => (++n > 10 ? clearInterval(t) : refreshEconomy()), 3000);
      return () => clearInterval(t);
    }
    toast("Checkout cancelled. No payment was taken.", "info");
  }, [refreshEconomy, toast]);

  const look = useMemo(() => lookOf(wallet?.appearance), [wallet]);

  // Recompute the live view once per second (resources tick, timers count down).
  const live = useMemo(() => (snap ? liveColony(snap, cfg, sec) : null), [snap, cfg, sec]);

  // Announce finished upgrades and training.
  const prev = useRef(live);
  useEffect(() => {
    const p = prev.current;
    prev.current = live;
    if (!p || !live) return;
    if (p.upgrading && !live.upgrading) {
      toast(`${BUILDING_META[p.upgradeTarget].name} reached level ${live.levels[p.upgradeTarget]}!`, "success");
      refresh();
    }
    if (p.queue && !live.queue) toast(`${UNIT_META[p.queue.unit].name}s are ready for battle.`, "success");
  }, [live, refresh, toast]);

  const run = async (label: string, fn: () => Promise<void>, done: string) => {
    setBusy(label);
    try {
      await fn();
      toast(done, "success");
    } catch (e) {
      toast(friendlyError(e), "error");
    } finally {
      setBusy(null);
      refresh();
      refreshEconomy();
    }
  };

  const buyGems = async (packId: string) => {
    setBusy(`gems:${packId}`);
    try {
      const url = await client.buyGems(packId);
      if (url) {
        location.href = url; // hosted card checkout
        return;
      }
      toast("Gems added to your wallet.", "success");
    } catch (e) {
      toast(friendlyError(e), "error");
    } finally {
      setBusy(null);
      refreshEconomy();
    }
  };
  const buyItem = (id: number) => run(`item:${id}`, () => client.buyItem(id), "Purchased! Equip it in the Wardrobe.");
  const equip = (id: number) => run("equip", () => client.equip(colonyId, id), "Equipped.");
  const unequip = (slot: number) => run("equip", () => client.unequip(colonyId, slot), "Back to the default look.");
  const speedUpUpgrade = () => run("speedup", () => client.speedUpUpgrade(colonyId), "Finished instantly!");
  const speedUpTraining = () => run("speedup", () => client.speedUpTraining(colonyId), "Troops are ready!");

  const upgrade = (b: Building) =>
    run(
      "upgrade",
      () => client.startUpgrade(colonyId, b),
      live && live.levels[b] === 0 ? `Construction of the ${BUILDING_META[b].name} started.` : `${BUILDING_META[b].name} upgrade started.`,
    );
  const train = (u: Unit, n: number) =>
    run("train", () => client.train(colonyId, u, n), `Training ${n} ${UNIT_META[u].name}${n > 1 ? "s" : ""}.`);

  const launch = async (target: TargetInfo, sent: number[]) => {
    setBusy("attack");
    try {
      const record = await client.attack(colonyId, target.id, sent);
      setPanel(null);
      setReplay(record);
    } catch (e) {
      toast(friendlyError(e), "error");
    } finally {
      setBusy(null);
      refresh();
    }
  };

  if (!snap || !live) return <div className="center-screen muted">Loading colony…</div>;

  return (
    <div className="game">
      <Hud
        client={client}
        name={snap.name}
        live={live}
        now={now}
        trophies={snap.trophies}
        shieldUntil={snap.shieldUntil}
        onLeaderboard={() => setPanel("leaderboard")}
        onLog={() => setPanel("log")}
        onLeave={onLeave}
        gems={wallet?.gems ?? null}
        onShop={() => setShopTab("items")}
      />
      <div className="main">
        <div className="map">
          <ErrorBoundary what="colony map" onBack={onLeave}>
            <Suspense key={colonyView} fallback={<div className="center-screen muted">Loading the colony map…</div>}>
              {colonyView === "3d" ? (
                <ColonyView3D live={live} selected={selected} look={look} onSelect={setSelected} />
              ) : (
                <PhaserView live={live} selected={selected} look={look} onSelect={setSelected} />
              )}
            </Suspense>
          </ErrorBoundary>
          <div className="map-hint">
            {colonyView === "3d" ? "Click a building · drag to turn · right-drag to move · scroll to zoom" : "Click a building · drag to move · scroll to zoom"}
          </div>
          <button className="map-view-toggle ghost small" onClick={switchView} title="Switch between the 3D town and the classic map">
            {colonyView === "3d" ? "Classic map" : "3D view (preview)"}
          </button>
          <ArmyBar live={live} onAttack={() => setPanel("attack")} />
        </div>
        <aside className="side">
          {selected === null ? (
            <ColonyOverview cfg={cfg} live={live} onSelect={setSelected} />
          ) : (
            <>
              <BuildingPanel
                cfg={cfg}
                live={live}
                building={selected}
                now={now}
                busy={busy}
                onUpgrade={upgrade}
                onClose={() => setSelected(null)}
                finishNow={
                  <FinishNow
                    label="Finish now"
                    secondsLeft={live.upgradeEndsAt - now}
                    catalog={catalog}
                    gems={wallet?.gems ?? null}
                    busy={busy === "speedup"}
                    onClick={speedUpUpgrade}
                    onGetGems={() => setShopTab("gems")}
                  />
                }
              />
              {selected === Building.Barracks && live.levels[Building.Barracks] > 0 && (
                <BarracksPanel
                  cfg={cfg}
                  live={live}
                  now={now}
                  busy={busy}
                  onTrain={train}
                  finishNow={
                    live.queue && (
                      <FinishNow
                        label="Train now"
                        secondsLeft={live.queue.finishesAt - now}
                        catalog={catalog}
                        gems={wallet?.gems ?? null}
                        busy={busy === "speedup"}
                        onClick={speedUpTraining}
                        onGetGems={() => setShopTab("gems")}
                      />
                    )
                  }
                />
              )}
            </>
          )}
        </aside>
      </div>
      {panel === "attack" && (
        <AttackModal
          client={client}
          cfg={cfg}
          myId={colonyId}
          live={live}
          myTrophies={snap.trophies}
          busy={busy === "attack"}
          onLaunch={launch}
          onClose={() => setPanel(null)}
          onShooterPractice={() => {
            setPanel(null);
            setShooterPractice(true);
          }}
        />
      )}
      {shooterPractice && (
        <ErrorBoundary what="Modern Warfare practice" onBack={() => setShooterPractice(false)}>
          <Suspense fallback={<div className="war center-screen muted">Deploying to the battlefield…</div>}>
            <LiveShooter mode="practice" onExit={() => setShooterPractice(false)} />
          </Suspense>
        </ErrorBoundary>
      )}
      {panel === "leaderboard" && <Leaderboard client={client} myId={colonyId} onClose={() => setPanel(null)} />}
      {panel === "log" && (
        <BattleLog
          client={client}
          myId={colonyId}
          onReplay={(b) => {
            setPanel(null);
            setReplay(b);
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {replay && (
        <ErrorBoundary what="battle replay" onBack={() => setReplay(null)}>
        <Suspense fallback={null}>
          <BattleReplay record={replay} cfg={cfg} myId={colonyId} mode={client.mode} myLook={look} onClose={() => setReplay(null)} />
        </Suspense>
        </ErrorBoundary>
      )}
      {shopTab && (
        <Shop
          mode={client.mode}
          wallet={wallet}
          catalog={catalog}
          busy={busy}
          initialTab={shopTab}
          onBuyGems={buyGems}
          onBuyItem={buyItem}
          onEquip={equip}
          onUnequip={unequip}
          onClose={() => setShopTab(null)}
        />
      )}
      <Toasts items={toastItems} />
    </div>
  );
}
