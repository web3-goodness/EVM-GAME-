import { useEffect, useMemo, useRef, useState } from "react";
import { arsenalFor, BOT_LEVELS, WEAPON, WEAPONS, type BotLevel, type DuelResult, type Fighter, type WeaponId } from "../../game/duel";
import { badgeOf } from "../../game/duelRank";
import { DuelLink, LocalDuelSession, type DuelFrame, type DuelRewards, type DuelSession, type MatchInfo } from "../../game/duelSession";
import { Crest, CREST_FIELD } from "../account/Crest";
import { Icon } from "../Icon";
import type { IconId } from "../icons";
import { BadgeChip, DuelArena, type DuelSide } from "./DuelArena";

interface Me {
  name: string;
  avatar: string | null;
}

const MAIN_KEY = "empire-wars:duel-main";
const PRACTICE_KEY = "empire-wars:duel-practice";

const LEVELS: Record<BotLevel, { title: string; rival: string; crest: string; main: WeaponId; level: number; blurb: string }> = {
  easy: { title: "Easy", rival: "Squire Edrin", crest: "stag", main: "sword", level: 1, blurb: "Slow to react, rarely blocks, leaves plenty of openings. Learn the controls." },
  medium: { title: "Medium", rival: "Ser Aldric of Thornwatch", crest: "wolf", main: "axe", level: 5, blurb: "Blocks and dodges now and then, chains two blows, punishes some mistakes." },
  hard: { title: "Hard", rival: "Dame Isolde the Iron", crest: "eagle", main: "longsword", level: 12, blurb: "Quick guard, parries, three-hit combos, manages stamina and punishes whiffs." },
  perfect: { title: "Perfect", rival: "The Grey Champion", crest: "bear", main: "hammer", level: 30, blurb: "Near-flawless timing, parries and counters, learns your habits. Same rules as you." },
};

/** Load the arena code ahead of time while the player is still choosing (it's the biggest part of the duel). */
const preloadArena = () => import("./DuelArena");

interface TrainingStats {
  dealt: number;
  taken: number;
  swings: number;
  landed: number;
  blocked: number;
  parries: number;
  dodges: number;
  evades: number;
  seconds: number;
}

type Stage =
  | { kind: "setup" }
  | { kind: "queue" }
  | { kind: "fight"; session: DuelSession; sides: [DuelSide, DuelSide]; ranked: boolean; match?: MatchInfo; bot?: BotLevel; label: string }
  | { kind: "result"; result: DuelResult; you: 0 | 1; sides: [DuelSide, DuelSide]; ranked: boolean; rewards: DuelRewards | null; bot?: BotLevel; stats?: TrainingStats };

/** Champion Duel: one warrior against one warrior, for battle points, gems and XP. */
export function DuelHub({ me, onExit }: { me: Me; onExit: () => void }) {
  const [stage, setStage] = useState<Stage>({ kind: "setup" });
  const [main, setMain] = useState<WeaponId>(() => {
    const v = localStorage.getItem(MAIN_KEY) as WeaponId | null;
    return v && WEAPONS.includes(v) ? v : "sword";
  });
  const [practiceOpts, setPracticeOpts] = useState<{ level: BotLevel; untimed: boolean }>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(PRACTICE_KEY) ?? "");
      if (BOT_LEVELS.includes(v.level)) return { level: v.level, untimed: !!v.untimed };
    } catch {
      /* default */
    }
    return { level: "medium", untimed: false };
  });
  const link = useRef<DuelLink | null>(null);
  const [, force] = useState(0);
  const linkState = link.current?.status;

  // the duel server connection, for ranked play and your duel record
  useEffect(() => {
    const l = new DuelLink();
    l.onChange = () => force((n) => n + 1);
    l.connect();
    link.current = l;
    void preloadArena();
    return () => l.close();
  }, []);

  useEffect(() => localStorage.setItem(MAIN_KEY, main), [main]);
  useEffect(() => localStorage.setItem(PRACTICE_KEY, JSON.stringify(practiceOpts)), [practiceOpts]);

  // ranked: when the server pairs us, go to the arena
  useEffect(() => {
    const l = link.current;
    if (!l || stage.kind !== "queue" || l.status.kind !== "match" || !l.session) return;
    const match = l.status.match;
    const sides = match.players.map((p) => ({ name: p.name, crest: p.avatar, level: p.level, points: p.points, arsenal: p.arsenal })) as [DuelSide, DuelSide];
    setStage({ kind: "fight", session: l.session, sides, ranked: true, match, label: "Ranked" });
  });

  // ranked: the server's verdict and rewards
  useEffect(() => {
    const l = link.current;
    if (stage.kind === "result" && stage.ranked && !stage.rewards && l?.ended) setStage({ ...stage, rewards: l.ended.rewards });
  });

  const practice = (level: BotLevel, untimed: boolean) => {
    const bot = LEVELS[level];
    const mine = arsenalFor(main);
    const theirs = arsenalFor(bot.main);
    const session = new LocalDuelSession({ name: me.name, arsenal: mine }, { name: bot.rival, arsenal: theirs }, level, { untimed, seed: Date.now() % 100000 });
    setStage({
      kind: "fight",
      session,
      ranked: false,
      bot: level,
      label: `Practice · ${bot.title}`,
      sides: [
        { name: me.name, crest: me.avatar, level: link.current?.profile?.level ?? 1, arsenal: mine },
        { name: bot.rival, crest: bot.crest, level: bot.level, arsenal: theirs },
      ],
    });
  };

  const ranked = () => {
    link.current?.queue(main);
    setStage({ kind: "queue" });
  };

  const finished = (f: DuelFrame) => {
    if (stage.kind !== "fight") return;
    const you = stage.session.you;
    let stats: TrainingStats | undefined;
    if (stage.session instanceof LocalDuelSession) {
      const m: Fighter = stage.session.duel.fighters[you];
      stats = {
        dealt: Math.round(m.dealt), taken: Math.round(m.taken), swings: m.swings, landed: m.landed, blocked: m.blocked, parries: m.parries,
        dodges: m.dodges, evades: m.evades, seconds: Math.round(stage.session.duel.clock / 30),
      };
    }
    setStage({ kind: "result", result: f.result!, you, sides: stage.sides, ranked: stage.ranked, rewards: stage.ranked ? (link.current?.ended?.rewards ?? null) : null, bot: stage.bot, stats });
  };

  if (stage.kind === "fight") {
    return (
      <div className="introwar">
        <DuelArena session={stage.session} sides={stage.sides} label={stage.label} onFinished={finished} onForfeit={() => stage.session.forfeit()} />
      </div>
    );
  }

  const profile = link.current?.profile;

  if (stage.kind === "result") {
    const { result, you } = stage;
    const outcome = result.winner === -1 ? "draw" : result.winner === you ? "win" : "loss";
    const title = outcome === "win" ? "Victory" : outcome === "loss" ? "Defeat" : "Draw";
    const why = result.reason === "ko" ? (outcome === "win" ? "Your rival is down." : "You were knocked down.") : result.reason === "time" ? "Time ran out: decided on remaining health." : outcome === "win" ? "Your rival left the arena." : "You left the duel.";
    const s = stage.stats;
    return (
      <div className="lobby title-bg duel-hub">
        <div className={`card duel-result ${outcome}`}>
          <div className="duel-result-crests">
            <Crest id={stage.sides[you].crest} size={84} />
            <span className="vs">VS</span>
            <Crest id={stage.sides[1 - you].crest} size={84} />
          </div>
          <h1 className="screen-title">{title}</h1>
          <p className="muted">{why}</p>
          {stage.ranked ? (
            stage.rewards ? (
              <div className="reward-row">
                <Reward icon="trophy" value={signed(stage.rewards.points)} label="Battle points" />
                <Reward icon="gems" value={`+${stage.rewards.gems}`} label="Gems" />
                <Reward icon="xp" value={`+${stage.rewards.xp}`} label="XP" />
              </div>
            ) : (
              <p className="muted small">The server is recording the result…</p>
            )
          ) : (
            <p className="muted small">
              Practice · {LEVELS[stage.bot ?? "medium"].title}: no points or gems (ranked duels against players earn those).
            </p>
          )}
          {stage.rewards?.note && <p className="muted small">{stage.rewards.note}</p>}
          {profile && stage.ranked && (
            <div className="duel-rank-line">
              <BadgeChip points={profile.points} big />
              <RankProgress points={profile.points} />
            </div>
          )}
          {s && (
            <div className="training-stats">
              <Stat label="Damage dealt" value={s.dealt} />
              <Stat label="Damage taken" value={s.taken} />
              <Stat label="Blows landed" value={`${s.landed} / ${s.swings}`} />
              <Stat label="Accuracy" value={s.swings ? `${Math.round((s.landed / s.swings) * 100)}%` : "–"} />
              <Stat label="Blocks" value={s.blocked} />
              <Stat label="Parries" value={s.parries} />
              <Stat label="Dodges (evaded)" value={`${s.dodges} (${s.evades})`} />
              <Stat label="Duration" value={`${Math.floor(s.seconds / 60)}:${String(s.seconds % 60).padStart(2, "0")}`} />
            </div>
          )}
          <div className="duel-result-actions">
            {stage.ranked ? (
              <button className="primary big" onClick={ranked}>Find another rival</button>
            ) : (
              <button className="primary big" onClick={() => practice(stage.bot ?? practiceOpts.level, practiceOpts.untimed)}>Rematch</button>
            )}
            <button className="ghost wide" onClick={() => setStage({ kind: "setup" })}>{stage.ranked ? "Change weapon" : "Change difficulty or weapon"}</button>
            <button className="link" onClick={onExit}>Back to the lobby</button>
          </div>
        </div>
      </div>
    );
  }

  const online = linkState?.kind === "ready" || linkState?.kind === "queued" || linkState?.kind === "match";
  const band = linkState?.kind === "queued" ? linkState.band : "";
  return (
    <div className="lobby title-bg duel-hub">
      <header className="lobby-top">
        <button className="link" onClick={() => { if (stage.kind === "queue") link.current?.cancel(); onExit(); }}>← Lobby</button>
        <div className="brand-inline">
          <Icon id="duel" size={22} />
          <span className="brand-word">CHAMPION DUEL</span>
        </div>
        <span />
      </header>

      <main className="duel-main">
        <section className="card duel-profile">
          <Crest id={me.avatar} size={96} />
          <div>
            <h2 className="screen-title sm">{me.name}</h2>
            <div className="house-name">{CREST_FIELD[me.avatar ?? ""]?.name ?? "Champion"}</div>
            {profile ? (
              <>
                <div className="duel-rank-line">
                  <BadgeChip points={profile.points} big />
                  <RankProgress points={profile.points} />
                </div>
                <div className="record">
                  <div className="record-stat"><b>{profile.points}</b><span className="muted small">Trophies</span></div>
                  <div className="record-stat"><b>{profile.level}</b><span className="muted small">Level</span></div>
                  <div className="record-stat"><b className="ok">{profile.wins}</b><span className="muted small">Won</span></div>
                  <div className="record-stat"><b className="error">{profile.losses}</b><span className="muted small">Lost</span></div>
                  <div className="record-stat"><b>{profile.draws}</b><span className="muted small">Drawn</span></div>
                  <div className="record-stat"><b>{profile.gemsEarned}</b><span className="muted small">Gems won</span></div>
                </div>
              </>
            ) : (
              <p className="muted small">{linkState?.kind === "error" ? linkState.message : "Connecting to the duel server…"}</p>
            )}
          </div>
        </section>

        <section className="card">
          <h2 className="section-title">Your armoury</h2>
          <p className="muted small">
            Choose your main weapon: you enter the arena with it drawn. Mid-fight you can switch to any other weapon you own
            (Switch button, or keys 1–5). Every champion always carries a shield on the left arm.
          </p>
          <div className="weapon-grid">
            {WEAPONS.map((w) => {
              const spec = WEAPON[w];
              const on = w === main;
              return (
                <button key={w} className={`weapon-card ${on ? "on" : ""}`} onClick={() => setMain(w)} onPointerEnter={() => void preloadArena()}>
                  {on && <span className="slot">Main</span>}
                  <span className="unlock ok small">Unlocked</span>
                  <Icon id={w as IconId} size={44} />
                  <b>{spec.name}</b>
                  <span className="muted small">{spec.blurb}</span>
                  <WeaponStats id={w} />
                  <ul className="traits">
                    {spec.traits.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </button>
              );
            })}
          </div>
        </section>

        <section className="duel-modes">
          <div className="action-card primary-action">
            <div className="action-ribbon gold">Ranked 1v1</div>
            <h2>Fight another player</h2>
            <p className="muted">
              You're matched with a rival of your own badge first; the search widens only if nobody is near your level. The server referees every blow.
            </p>
            <div className="reward-row small">
              <Reward icon="trophy" value="+30" label="pts / win" />
              <Reward icon="gems" value="+15" label="gems / win" />
              <Reward icon="xp" value="+60" label="XP / win" />
            </div>
            {stage.kind === "queue" ? (
              <Searching band={band} onCancel={() => { link.current?.cancel(); setStage({ kind: "setup" }); }} />
            ) : (
              <button className="primary big" disabled={!online} onClick={ranked}>
                {online ? "Find a rival ⚔" : linkState?.kind === "error" ? "Duel server offline" : "Connecting…"}
              </button>
            )}
            {linkState?.kind === "error" && (linkState.code === "verify" || linkState.code === "cooldown") && <p className="error small">{linkState.message}</p>}
          </div>
          <div className="action-card">
            <h2>Practice</h2>
            <p className="muted">Train against a computer champion. It follows the same rules as you; harder levels just decide better.</p>
            <div className="difficulty" role="radiogroup" aria-label="Difficulty">
              {BOT_LEVELS.map((lv) => {
                const b = LEVELS[lv];
                return (
                  <button key={lv} role="radio" aria-checked={practiceOpts.level === lv} className={`diff-row ${lv} ${practiceOpts.level === lv ? "on" : ""}`} onClick={() => setPracticeOpts((o) => ({ ...o, level: lv }))}>
                    <Crest id={b.crest} size={38} />
                    <span>
                      <b>{b.title}</b> <span className="muted small">· {b.rival}</span>
                      <span className="muted small">{b.blurb}</span>
                    </span>
                    <span className="pips" aria-hidden>
                      {BOT_LEVELS.map((x, i) => (
                        <i key={x} className={i <= BOT_LEVELS.indexOf(lv) ? "on" : ""} />
                      ))}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="seg practice-len">
              <button className={!practiceOpts.untimed ? "on" : ""} onClick={() => setPracticeOpts((o) => ({ ...o, untimed: false }))}>3-minute match</button>
              <button className={practiceOpts.untimed ? "on" : ""} onClick={() => setPracticeOpts((o) => ({ ...o, untimed: true }))}>Unlimited</button>
            </div>
            <button className="primary wide" disabled={stage.kind === "queue"} onClick={() => practice(practiceOpts.level, practiceOpts.untimed)}>
              Start practice · {LEVELS[practiceOpts.level].title}
            </button>
          </div>
        </section>
        <p className="muted small lobby-foot credits">
          Rewards: win +30 battle points, +15 gems, +60 XP · loss −12 points, +25 XP · gems for up to 10 wins a day · repeat matches against the same rival
          pay XP only after 3 a day · leaving 3 matches in a day pauses ranked for 2 minutes.
        </p>
      </main>
    </div>
  );
}

function RankProgress({ points }: { points: number }) {
  const b = badgeOf(points);
  if (b.next === null) return <span className="muted small">Top of the ladder</span>;
  const next = badgeOf(b.next);
  return (
    <span className="rank-progress">
      <span className="rank-bar">
        <i style={{ width: `${Math.round(b.progress * 100)}%` }} />
      </span>
      <span className="muted small">
        {b.next - points} to {next.name}
      </span>
    </span>
  );
}

function Searching({ band, onCancel }: { band: string; onCancel: () => void }) {
  const [s, setS] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setS((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="searching">
      <div className="spinner" />
      <span>
        Searching {band || "your division"}… {s}s
      </span>
      <button className="link" onClick={onCancel}>Cancel</button>
    </div>
  );
}

function Reward({ icon, value, label }: { icon: IconId; value: string; label: string }) {
  return (
    <div className="reward">
      <Icon id={icon} size={22} />
      <b>{value}</b>
      <span className="muted small">{label}</span>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="tstat">
      <b>{value}</b>
      <span className="muted small">{label}</span>
    </div>
  );
}

function WeaponStats({ id }: { id: WeaponId }) {
  const s = WEAPON[id];
  const rows = useMemo(() => {
    const l = s.light[0];
    return [
      ["Damage", (s.light.reduce((a, x) => a + x.damage, 0) / s.light.length + s.heavy.damage / 2) / 30],
      ["Speed", 1 - (l.windup - 9) / 10],
      ["Reach", (l.range - 1.6) / 1.8],
      ["Guard", (s.block - 0.6) / 0.35],
    ] as [string, number][];
  }, [s]);
  return (
    <div className="wstats">
      {rows.map(([k, v]) => (
        <div key={k} className="wstat">
          <span>{k}</span>
          <i style={{ width: `${Math.round(Math.max(0.1, Math.min(1, v)) * 100)}%` }} />
        </div>
      ))}
    </div>
  );
}

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
