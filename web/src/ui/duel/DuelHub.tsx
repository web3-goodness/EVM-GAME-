import { useEffect, useMemo, useRef, useState } from "react";
import { Spoils } from "../Spoils";
import { arsenalFor, BOT_LEVELS, BOT_STYLES, OPPONENTS, WEAPON, WEAPONS, type BotLevel, type BotStyle, type DuelResult, type Fighter, type WeaponId } from "../../game/duel";
import { badgeOf } from "../../game/duelRank";
import { DuelLink, LocalDuelSession, type DuelFrame, type DuelRewards, type DuelSession, type MatchInfo } from "../../game/duelSession";
import { Crest, CREST_FIELD, crestColor, crestPath as crestPathOf } from "../account/Crest";
import { loadAppearance, OPPONENT_LOOKS, saveAppearance, type Appearance } from "../../three/duel/character";
import { ChampionEditor } from "./ChampionEditor";
import { Icon } from "../Icon";
import type { IconId } from "../icons";
import { BadgeChip, DuelArena, type DuelSide } from "./DuelArena";

interface Me {
  name: string;
  avatar: string | null;
}

const MAIN_KEY = "empire-wars:duel-main";
const PRACTICE_KEY = "empire-wars:duel-practice";

/** the difficulty decides how well the chosen opponent executes their style; every level plays by the same rules */
const LEVELS: Record<BotLevel, { title: string; level: number; blurb: string }> = {
  easy: { title: "Easy", level: 3, blurb: "Slow reactions, few combinations, plenty of openings." },
  medium: { title: "Medium", level: 10, blurb: "Basic combinations, blocks and dodges, the odd counter." },
  hard: { title: "Hard", level: 20, blurb: "Good timing, parries, full combos, manages stamina and spacing." },
  perfect: { title: "Perfect", level: 30, blurb: "Reads your habits and changes tactics. No cheating: same health, stamina and timing as you." },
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
  combos: number;
  seconds: number;
}

interface PracticePick {
  level: BotLevel;
  /** one opponent, or up to four fighting together */
  styles: BotStyle[];
}
/** this visit's practice record against each opponent (or group) and level */
type Record_ = Record<string, { w: number; l: number }>;
const recKey = (p: PracticePick) => `${p.styles.join("+")}:${p.level}`;
const groupTitle = (p: PracticePick) => (p.styles.length === 1 ? OPPONENTS[p.styles[0]].title : `${p.styles.length} opponents`);

type Stage =
  | { kind: "setup" }
  | { kind: "queue" }
  | { kind: "fight"; session: DuelSession; sides: DuelSide[]; ranked: boolean; match?: MatchInfo; bot?: PracticePick; label: string }
  | { kind: "result"; result: DuelResult; you: 0 | 1; sides: DuelSide[]; ranked: boolean; rewards: DuelRewards | null; bot?: PracticePick; stats?: TrainingStats };

/** Champion Duel: one warrior against one warrior, for battle points, gems and XP when available. */
export function DuelHub({ me, onExit }: { me: Me; onExit: () => void }) {
  const [stage, setStage] = useState<Stage>({ kind: "setup" });
  const [main, setMain] = useState<WeaponId>(() => {
    const v = localStorage.getItem(MAIN_KEY) as WeaponId | null;
    return v && WEAPONS.includes(v) ? v : "sword";
  });
  const [practiceOpts, setPracticeOpts] = useState<PracticePick>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(PRACTICE_KEY) ?? "");
      const styles = (Array.isArray(v.styles) ? v.styles : [v.style]).filter((x: BotStyle, i: number, a: BotStyle[]) => BOT_STYLES.includes(x) && a.indexOf(x) === i).slice(0, 4);
      return { level: BOT_LEVELS.includes(v.level) ? v.level : "medium", styles: styles.length ? styles : ["swordsman"] };
    } catch {
      return { level: "medium", styles: ["swordsman"] };
    }
  });
  const [look, setLook] = useState<Appearance>(loadAppearance);
  const [editing, setEditing] = useState(false);
  const myLook = { cloth: crestColor(me.avatar), steel: "bright" as const, build: 1, who: look };
  const [record, setRecord] = useState<Record_>({});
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
    const sides: DuelSide[] = match.players.map((p, i) => ({ name: p.name, crest: p.avatar, level: p.level, points: p.points, arsenal: p.arsenal, look: i === match.you ? myLook : undefined }));
    setStage({ kind: "fight", session: l.session, sides, ranked: true, match, label: "Ranked" });
  });

  // ranked: the server's verdict and rewards
  useEffect(() => {
    const l = link.current;
    if (stage.kind === "result" && stage.ranked && !stage.rewards && l?.ended) setStage({ ...stage, rewards: l.ended.rewards });
  });

  /** a training session: no clock, it ends when one of you falls (or you leave) */
  const practice = (pick: PracticePick) => {
    const mine = arsenalFor(main);
    const opps = pick.styles.map((st) => ({ st, o: OPPONENTS[st], arsenal: arsenalFor(OPPONENTS[st].weapon) }));
    const session = new LocalDuelSession(
      { name: me.name, arsenal: mine },
      opps.map(({ o, arsenal }) => ({ name: o.name, arsenal })),
      pick.level,
      { untimed: true, styles: pick.styles, seed: Date.now() % 100000 },
    );
    setStage({
      kind: "fight",
      session,
      ranked: false,
      bot: pick,
      label: `Training · ${opps.length > 1 ? `${opps.length} rivals · ` : ""}${LEVELS[pick.level].title}`,
      sides: [
        { name: me.name, crest: me.avatar, level: link.current?.profile?.level ?? 1, arsenal: mine, look: myLook },
        ...opps.map(({ st, o, arsenal }) => ({
          name: o.name, crest: o.crest, level: LEVELS[pick.level].level, arsenal, title: o.title,
          look: { cloth: o.cloth, steel: o.steel, build: o.build, who: OPPONENT_LOOKS[st] },
        })),
      ],
    });
  };
  /** tap a card to put that opponent in (or take them out of) the group; with four in, a new pick replaces the earliest */
  const toggleOpp = (st: BotStyle) =>
    setPracticeOpts((p) => {
      if (p.styles.includes(st)) return p.styles.length > 1 ? { ...p, styles: p.styles.filter((x) => x !== st) } : p;
      return { ...p, styles: [...p.styles, st].slice(-4) };
    });
  /** how many fight at once: adds the next opponents in the roster, or drops the last ones picked */
  const setOppCount = (n: number) =>
    setPracticeOpts((p) => {
      const styles = p.styles.slice(0, n);
      for (const st of BOT_STYLES) if (styles.length < n && !styles.includes(st)) styles.push(st);
      return { ...p, styles };
    });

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
        dodges: m.dodges, evades: m.evades, combos: m.combos, seconds: Math.round(stage.session.duel.clock / 30),
      };
      const pick = stage.bot;
      const r = f.result;
      if (pick && r && r.winner !== -1) {
        const k = recKey(pick);
        setRecord((rec) => ({ ...rec, [k]: { w: (rec[k]?.w ?? 0) + (r.winner === you ? 1 : 0), l: (rec[k]?.l ?? 0) + (r.winner === you ? 0 : 1) } }));
      }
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
    const why = result.reason === "ko" ? (outcome === "win" ? "Your rival is down." : "You were knocked down.") : result.reason === "time" ? "Five minutes up: decided on remaining health (within 1% is a draw)." : outcome === "win" ? "Your rival left the arena." : "You left the duel.";
    const s = stage.stats;
    return (
      <div className="lobby title-bg duel-hub">
        <div className={`card duel-result ${outcome}`}>
          <div className="duel-result-crests">
            <Crest id={stage.sides[you].crest} size={84} />
            <span className="vs">VS</span>
            <Crest id={stage.sides[1 - you].crest} size={84} />
          </div>
          {!stage.ranked && <div className="result-kicker">Practice complete</div>}
          <h1 className="screen-title">{title}</h1>
          {stage.ranked && <p className="muted">{why}</p>}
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
            <p className="result-sub">
              {stage.sides.length > 2 ? `${stage.sides.length - 1} opponents` : `${stage.sides[1].name} · ${stage.sides[1].title?.replace(/^The /, "") ?? ""}`} · {LEVELS[stage.bot?.level ?? "medium"].title}
              {stage.bot && record[recKey(stage.bot)] && <span className="result-score">{record[recKey(stage.bot)].w}–{record[recKey(stage.bot)].l}</span>}
            </p>
          )}
          {stage.rewards?.note && <p className="muted small">{stage.rewards.note}</p>}
          {stage.ranked && <Spoils stake={stage.rewards?.stakes} settled={link.current?.settled} />}
          {profile && stage.ranked && (
            <div className="duel-rank-line">
              <BadgeChip points={profile.points} big />
              <RankProgress points={profile.points} />
            </div>
          )}
          {s && (
            <>
              <div className="result-main">
                <Stat label="Damage dealt" value={s.dealt} />
                <Stat label="Damage received" value={s.taken} />
                <Stat label="Accuracy" value={s.swings ? `${Math.round((s.landed / s.swings) * 100)}%` : "–"} />
                <Stat label="Attacks landed" value={`${s.landed} / ${s.swings}`} />
              </div>
              <div className="result-minor">
                <span>Blocks <b>{s.blocked}</b></span>
                <span>Parries <b>{s.parries}</b></span>
                <span>Dodges <b>{s.dodges}</b></span>
                <span>Combos <b>{s.combos}</b></span>
                <span>Duration <b>{Math.floor(s.seconds / 60)}:{String(s.seconds % 60).padStart(2, "0")}</b></span>
              </div>
            </>
          )}
          <div className="duel-result-actions">
            {stage.ranked ? (
              <button className="primary big" onClick={ranked}>Find another rival</button>
            ) : (
              <button className="primary big" onClick={() => practice(stage.bot ?? practiceOpts)}>Rematch</button>
            )}
            {stage.ranked ? (
              <button className="ghost wide" onClick={() => setStage({ kind: "setup" })}>Change weapon</button>
            ) : (
              <div className="result-row">
                <button className="ghost" onClick={() => setStage({ kind: "setup" })}>Change opponent</button>
                <button className="ghost" onClick={() => setStage({ kind: "setup" })}>Change difficulty</button>
              </div>
            )}
            <button className="link" onClick={onExit}>Return to lobby</button>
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
          <div className="champ-badge">
            <Crest id={me.avatar} size={96} />
            <button className="ghost small" onClick={() => setEditing(true)}>Customise champion</button>
          </div>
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
              You're matched with a rival of your own badge first; the search widens only if nobody is near your level. The server referees every attack.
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
          <div className="action-card practice-card">
            <h2>Training</h2>
            <div className="opp-count">
              <span className="muted small">Opponents</span>
              <div className="seg" role="radiogroup" aria-label="Number of opponents">
                {[1, 2, 3, 4].map((n) => (
                  <button key={n} role="radio" aria-checked={practiceOpts.styles.length === n} className={practiceOpts.styles.length === n ? "on" : ""} onClick={() => setOppCount(n)}>
                    {n}
                  </button>
                ))}
              </div>
              <span className="muted small">{practiceOpts.styles.length > 1 ? "Tap cards to choose who. Tab switches target." : "Tap a card to choose."}</span>
            </div>
            <div className="opponents" aria-label="Opponents">
              {BOT_STYLES.map((st) => {
                const o = OPPONENTS[st];
                const idx = practiceOpts.styles.indexOf(st);
                const on = idx >= 0;
                const rec = record[recKey({ styles: [st], level: practiceOpts.level })];
                return (
                  <div key={st} className="opp-wrap">
                  <button role="checkbox" aria-checked={on} className={`opp-card ${on ? "on" : ""}`} style={{ ["--opp" as string]: o.cloth }} onClick={() => (practiceOpts.styles.length === 1 ? setPracticeOpts((p) => ({ ...p, styles: [st] })) : toggleOpp(st))}>
                    {on && practiceOpts.styles.length > 1 && <span className="opp-num">{idx + 1}</span>}
                    <Crest id={o.crest} size={44} />
                    <span className="opp-text">
                      <b>{o.title}</b>
                      <span className="muted small">{o.name}</span>
                      <span className="opp-tags">
                        <span className="tag">{o.style}</span>
                        <span className="tag"><Icon id={o.weapon as IconId} size={12} /> {WEAPON[o.weapon].name}</span>
                        {rec && <span className="tag rec">{rec.w}–{rec.l}</span>}
                      </span>
                      <span className="muted small opp-blurb">{o.blurb}</span>
                    </span>
                  </button>
                  </div>
                );
              })}
            </div>
            <div className="seg diff-seg" role="radiogroup" aria-label="Difficulty">
              {BOT_LEVELS.map((lv, i) => (
                <button key={lv} role="radio" aria-checked={practiceOpts.level === lv} className={`${lv} ${practiceOpts.level === lv ? "on" : ""}`} onClick={() => setPracticeOpts((p) => ({ ...p, level: lv }))}>
                  <span className="pips" aria-hidden>
                    {BOT_LEVELS.map((x, j) => (
                      <i key={x} className={j <= i ? "on" : ""} />
                    ))}
                  </span>
                  {LEVELS[lv].title}
                </button>
              ))}
            </div>
            <p className="muted small diff-blurb">{LEVELS[practiceOpts.level].blurb}</p>
            <p className="muted small">Training earns no points or gems.</p>
            <button className="primary wide" disabled={stage.kind === "queue"} onClick={() => practice(practiceOpts)}>
              Start training · {groupTitle(practiceOpts)} · {LEVELS[practiceOpts.level].title}
            </button>
          </div>
        </section>
        {editing && (
          <ChampionEditor
            value={look}
            cloth={myLook.cloth}
            crest={crestPathOf(me.avatar)}
            weapon={main}
            onClose={() => setEditing(false)}
            onSave={(a) => {
              saveAppearance(a);
              setLook(a);
              setEditing(false);
            }}
          />
        )}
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
