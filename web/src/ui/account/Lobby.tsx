import { lazy, Suspense, useState } from "react";
import type { Account } from "../../account/useAccount";
import { Icon } from "../Icon";
import { Crest, CREST_FIELD } from "./Crest";
import { IntroWar } from "./IntroWar";
import { requestGameplayFullscreen } from "../FullscreenToggle";

// The duel brings in the 3D engine; load it only when the player opens it.
const DuelHub = lazy(() => import("../duel/DuelHub").then((m) => ({ default: m.DuelHub })));
// Modern Warfare: the full 3D battlefield (rifle squads, anti-armour teams, tanks, artillery, two bases, computer commander).
const WarPractice = lazy(() => import("../war/WarPractice").then((m) => ({ default: m.WarPractice })));
const LiveShooter = lazy(() => import("../war/LiveShooter").then((m) => ({ default: m.LiveShooter })));

/** The hub a player sees after onboarding: profile, record, and the gate to the colony game. */
export function Lobby({ account, onEnterEmpire }: { account: Account; onEnterEmpire: () => void }) {
  const user = account.user!;
  const [war, setWar] = useState(false);
  const [modern, setModern] = useState(false);
  const [livePlay, setLivePlay] = useState(false);
  const [duel, setDuel] = useState(false);
  const [recording, setRecording] = useState(false);
  const unlocked = user.colonyUnlocked;
  const { wins, losses, introWars } = user.stats;

  const finishWar = async (won: boolean) => {
    setRecording(true);
    try {
      await account.recordIntroWar(won);
    } finally {
      setRecording(false);
      setWar(false);
    }
  };

  if (duel) {
    return (
      <Suspense fallback={<div className="center-screen title-bg muted">Opening the arena…</div>}>
        <DuelHub me={{ name: user.displayName || user.username, avatar: user.avatar }} onExit={() => setDuel(false)} />
      </Suspense>
    );
  }

  if (livePlay) {
    return (
      <Suspense fallback={<div className="center-screen title-bg muted">Connecting…</div>}>
        <LiveShooter onExit={() => setLivePlay(false)} />
      </Suspense>
    );
  }

  if (modern) {
    return (
      <Suspense fallback={<div className="center-screen title-bg muted">Deploying to the battlefield…</div>}>
        <WarPractice level="medium" onExit={() => setModern(false)} />
      </Suspense>
    );
  }

  if (war) {
    return <IntroWar playerName={user.displayName || user.username} playerAvatar={user.avatar} onDone={finishWar} onCancel={() => setWar(false)} />;
  }

  return (
    <div className="lobby title-bg">
      <header className="lobby-top">
        <div className="brand-inline">
          <span className="brand-mark sm">⚔</span>
          <span className="brand-word">EMPIRE WARS</span>
        </div>
        <div className="profile-chip">
          <span className="chip-avatar"><Crest id={user.avatar} size={30} /></span>
          <span className="chip-names">
            <b>{user.displayName || user.username}</b>
            <span className="muted small">@{user.username}</span>
          </span>
          <button className="signout" onClick={() => account.logout()} title="Sign out of Empire Wars">
            <span aria-hidden="true">⏻</span> Sign out
          </button>
        </div>
      </header>

      <main className="lobby-main">
        <section className="hero-card card">
          <div className="hero-avatar"><Crest id={user.avatar} size={132} /></div>
          <h1 className="screen-title">{user.displayName || user.username}</h1>
          <div className="house-name">{CREST_FIELD[user.avatar ?? ""]?.name ?? "Commander"}{user.country ? ` · ${user.country}` : ""}</div>
          <div className="record">
            <div className="record-stat">
              <b>{introWars}</b>
              <span className="muted small">Battles</span>
            </div>
            <div className="record-stat">
              <b className="ok">{wins}</b>
              <span className="muted small">Won</span>
            </div>
            <div className="record-stat">
              <b className="error">{losses}</b>
              <span className="muted small">Lost</span>
            </div>
          </div>
        </section>

        <section className="lobby-actions">
          {!unlocked ? (
            <div className="action-card primary-action">
              <div className="action-ribbon">First mission</div>
              <h2>Prove yourself in battle</h2>
              <p className="muted">
                Before you raise a colony, lead a war party against a rival commander. Every empire is earned on the battlefield.
              </p>
              <button className="primary big" disabled={recording} onClick={() => setWar(true)}>
                {recording ? "Recording result…" : "Fight your first war ⚔"}
              </button>
            </div>
          ) : (
            <div className="action-card primary-action">
              <div className="action-ribbon gold">Unlocked</div>
              <h2>Your empire awaits</h2>
              <p className="muted">Found your colony, raise buildings, train armies and raid rivals — all recorded on-chain.</p>
              <button className="primary big" onClick={onEnterEmpire}>
                Enter your empire →
              </button>
            </div>
          )}

          <div className="action-card war-card">
            <div className="action-ribbon gold">Live 1v1</div>
            <h2>Modern Warfare</h2>
            <p className="muted">
              A server-run tactical gunfight between two real players. Aim, move, reload, and fight across three distinct maps.
            </p>
            <button className="primary big play-btn" onClick={() => { void requestGameplayFullscreen(); setLivePlay(true); }}>
              ▶ PLAY
            </button>
          </div>

          <div className="action-card classic-war-card">
            <div className="action-ribbon">Classic practice</div>
            <h2>Command Practice</h2>
            <p className="muted">The original army-command battlefield remains available here as a separate practice mode.</p>
            <button className="ghost wide" onClick={() => { void requestGameplayFullscreen(); setModern(true); }}>
              Play classic practice
            </button>
          </div>

          <div className="action-card duel-card">
            <div className="action-ribbon gold">1v1</div>
            <h2>Champion Duel</h2>
            <p className="muted">
              Just you and one rival, warrior against warrior in the Royal Castle Arena. Attack, block, parry, slide and jump. Win
              battle points and XP. Gem rewards are disabled on temporary hosted test servers.
            </p>
            <button className="primary big" onClick={() => { void requestGameplayFullscreen(); setDuel(true); }}>
              Enter the arena <Icon id="duel" size={20} />
            </button>
          </div>

          <div className={`action-card ${unlocked ? "" : "locked"}`}>
            <div className="lock-row">
              <h2>Your colony</h2>
              {!unlocked && <span className="lock-badge">Locked</span>}
            </div>
            <p className="muted">
              {unlocked
                ? "Town Hall, mines, barracks, walls — build and upgrade your stronghold."
                : "Win or complete your first war to unlock colony creation."}
            </p>
            <div className="colony-preview">
              <Icon id="castle" size={30} />
              <Icon id="spearman" size={30} />
              <Icon id="archer" size={30} />
              <Icon id="cavalry" size={30} />
              <Icon id="catapult" size={30} />
            </div>
          </div>
        </section>

        <p className="muted small lobby-foot">
          Signed in as {user.email}
          {!user.emailVerified && " · email not verified"}
        </p>
        <p className="muted small lobby-foot credits">Crest and icon art: game-icons.net by Lorc, Delapouite, Skoll, Felbrigg, HeavenlyDog and Caro Asercion (CC BY 3.0) · textures: Poly Haven (CC0)</p>
      </main>
    </div>
  );
}
