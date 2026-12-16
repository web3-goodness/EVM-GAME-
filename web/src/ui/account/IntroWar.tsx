import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { DEFAULT_CONFIG, Unit } from "../../game/rules";
import { TICK_HZ, type BattleSetup, type TacticalResult } from "../../game/tactics";
import type { Biome } from "../../three/environment";
import { Icon } from "../Icon";
import type { IconId } from "../icons";
import { Stars } from "../Modal";
import { Crest, CREST_FIELD } from "./Crest";

// The 3D engine (three.js) loads only when the battle starts, so the site itself opens fast.
const CommandBattle = lazy(() => import("../battle/CommandBattle").then((m) => ({ default: m.CommandBattle })));
const BIOME_LABEL: Record<Biome, string> = { grassland: "Grassland", forest: "Forest", snow: "Snowfields", desert: "Desert" };

// Stand-in opponents that "play like a normal user": a light garrison on a low-level base. [TH,GM,Farm,IM,Store,Barr,Tower,Wall]
const OPPONENTS: { name: string; avatar: string; biome: Biome; levels: number[]; garrison: number[] }[] = [
  { name: "Redhollow Camp", avatar: "boar", biome: "grassland", levels: [1, 1, 1, 0, 1, 0, 0, 0], garrison: [2, 0, 0, 0] },
  { name: "Thornwatch", avatar: "wolf", biome: "forest", levels: [2, 1, 1, 1, 1, 1, 0, 1], garrison: [2, 1, 0, 0] },
  { name: "Greyfen Hold", avatar: "bear", biome: "snow", levels: [2, 1, 1, 1, 1, 1, 0, 1], garrison: [3, 2, 0, 0] },
  { name: "Duskmoor Watch", avatar: "raven", biome: "desert", levels: [2, 2, 1, 1, 1, 1, 0, 1], garrison: [2, 2, 0, 0] },
];

// Every recruit starts the tutorial war with the same war party. Tuned with simulated commanders: a new player
// always wins, but how well you command decides 1, 2 or 3 stars (see src/game/tactics.ts).
const STARTER_ARMY = [10, 8, 0, 0];
const BATTLE_SECONDS = 120;

const MATCH_NAMES = ["Ashford", "Volkov", "Okonkwo", "Reyes", "Haddad", "Nakamura", "Mbeki", "Sterling"];
const TROOP: Record<number, { icon: IconId; name: string }> = {
  [Unit.Spearman]: { icon: "spearman", name: "Spearmen" },
  [Unit.Archer]: { icon: "archer", name: "Archers" },
  [Unit.Cavalry]: { icon: "cavalry", name: "Knights" },
  [Unit.Catapult]: { icon: "catapult", name: "Catapults" },
};

function randomSeed(): bigint {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return BigInt("0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""));
}

type Phase = "matching" | "ready" | "fighting" | "result";

/** The gated first war. Win or lose, finishing it unlocks colony creation. */
export function IntroWar({ playerName, playerAvatar, onDone, onCancel }: { playerName: string; playerAvatar: string | null; onDone: (won: boolean) => void; onCancel: () => void }) {
  const [phase, setPhase] = useState<Phase>("matching");
  const opponent = useMemo(() => OPPONENTS[Math.floor(Math.random() * OPPONENTS.length)], []);
  const setup = useMemo<BattleSetup>(
    () => ({ cfg: DEFAULT_CONFIG, levels: opponent.levels, army: STARTER_ARMY, garrison: opponent.garrison, seed: randomSeed(), durationTicks: BATTLE_SECONDS * TICK_HZ }),
    [opponent],
  );
  const [result, setResult] = useState<TacticalResult | null>(null);
  const [flash, setFlash] = useState(MATCH_NAMES[0]);
  const won = (result?.stars ?? 0) > 0;

  // Matchmaking animation.
  useEffect(() => {
    if (phase !== "matching") return;
    const spin = setInterval(() => setFlash(MATCH_NAMES[Math.floor(Math.random() * MATCH_NAMES.length)]), 110);
    const done = setTimeout(() => {
      clearInterval(spin);
      setPhase("ready");
    }, 1900);
    return () => {
      clearInterval(spin);
      clearTimeout(done);
    };
  }, [phase]);

  const onEnd = useCallback((r: TacticalResult) => {
    setResult(r);
    setPhase("result");
  }, []);

  if (phase === "matching" || phase === "ready") {
    return (
      <div className="introwar">
        <div className="match-screen title-bg">
          {phase === "matching" ? (
            <div className="match-card">
              <div className="match-spinner" />
              <h1 className="screen-title">Finding an opponent…</h1>
              <p className="muted">Matching you with a commander near your level</p>
              <div className="match-flash">⚔ {flash}</div>
            </div>
          ) : (
            <div className="versus-card card">
              <div className="step-badge">Your first war</div>
              <div className="versus">
                <div className="fighter you">
                  <Crest id={playerAvatar} size={112} />
                  <div className="fighter-name">{playerName}</div>
                  <div className="muted small">{CREST_FIELD[playerAvatar ?? ""]?.name}</div>
                  <ArmyRow army={STARTER_ARMY} />
                </div>
                <div className="vs">VS</div>
                <div className="fighter foe">
                  <Crest id={opponent.avatar} size={112} />
                  <div className="fighter-name">{opponent.name}</div>
                  <div className="muted small">{CREST_FIELD[opponent.avatar]?.name}</div>
                  <ArmyRow army={opponent.garrison} />
                </div>
              </div>
              <div className="battlefield-tag">
                Battlefield: <b>{BIOME_LABEL[opponent.biome]}</b> · {BATTLE_SECONDS / 60} minutes
              </div>
              <ul className="brief">
                <li>Send in your squads where you choose, then command them: charge, hold, target a building, retreat, war cry.</li>
                <li>Spearmen break walls and hold the line; archers shoot over walls from behind them.</li>
                <li>Raze half the base for a star, the Town Hall for another, everything for the third.</li>
              </ul>
              <button className="primary big" onClick={() => setPhase("fighting")}>
                March to battle ⚔
              </button>
              <button className="link" onClick={onCancel}>
                Back
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="introwar">
      <Suspense
        fallback={
          <div className="cb-loading">
            <div className="match-spinner" />
            <div>Preparing the battlefield…</div>
          </div>
        }
      >
        <CommandBattle setup={setup} biome={opponent.biome} attacker={{ name: playerName, crest: playerAvatar }} defender={{ name: opponent.name, crest: opponent.avatar }} onEnd={onEnd} />
      </Suspense>
      {phase === "result" && result && (
        <div className="report cb-report">
          <div className={`report-card ${won ? "good" : "bad"}`}>
            <h2>{won ? "Victory!" : "Hard-fought defeat"}</h2>
            <Stars n={result.stars} />
            <div className="big-num">{(result.destructionBps / 100).toFixed(0)}% destroyed</div>
            <div className="report-lines">
              <span>Your losses: <b>{result.attackerLosses.reduce((a, b) => a + b, 0)}</b></span>
              <span>Defenders slain: <b>{result.garrisonLosses.reduce((a, b) => a + b, 0)}</b></span>
              <span>Time: <b>{Math.round(result.ticks / TICK_HZ)}s</b></span>
            </div>
            <p className="muted">
              {won
                ? "Well fought, commander. You've earned the right to build your own empire."
                : "A tough first battle, but every great commander started somewhere. Your colony awaits."}
            </p>
            <button className="primary wide" onClick={() => onDone(won)}>
              Claim your colony →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ArmyRow({ army }: { army: number[] }) {
  return (
    <div className="army-row">
      {army.map((n, u) =>
        n > 0 ? (
          <span key={u} className="army-chip" title={TROOP[u].name}>
            <Icon id={TROOP[u].icon} size={16} /> {n}
          </span>
        ) : null,
      )}
    </div>
  );
}
