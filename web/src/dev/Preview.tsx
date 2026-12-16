// Development-only previews (npm run dev): open http://localhost:5173/?preview=battle&biome=forest
// to jump straight into a commanded battle, or ?preview=crests for the house crests. Not included in builds.

import { useMemo } from "react";
import { DEFAULT_CONFIG } from "../game/rules";
import { TICK_HZ, type BattleSetup } from "../game/tactics";
import type { Biome } from "../three/environment";
import { CommandBattle } from "../ui/battle/CommandBattle";
import { AVATAR_IDS } from "../ui/account/avatars";
import { Crest, CREST_FIELD } from "../ui/account/Crest";
import { arsenalFor, type BotLevel, type WeaponId } from "../game/duel";
import { LocalDuelSession } from "../game/duelSession";
import { DuelArena } from "../ui/duel/DuelArena";
import { DuelHub } from "../ui/duel/DuelHub";

export function Preview({ kind }: { kind: string }) {
  const q = new URLSearchParams(location.search);
  if (kind === "crests") {
    return (
      <div className="center-screen title-bg">
        <div className="card" style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 24, padding: 32 }}>
          {AVATAR_IDS.map((id) => (
            <div key={id} style={{ display: "grid", justifyItems: "center", gap: 8 }}>
              <Crest id={id} size={120} />
              <div className="house-name">{CREST_FIELD[id].name}</div>
            </div>
          ))}
        </div>
      </div>
    );
  }
  if (kind === "duel") return <DuelPreview weapon={(q.get("weapon") as WeaponId) || "sword"} rival={(q.get("rival") as WeaponId) || "axe"} bot={(q.get("bot") as BotLevel) || "medium"} />;
  if (kind === "duelhub") return <DuelHub me={{ name: "Commander Ayo", avatar: "lion" }} onExit={() => undefined} />;
  const biome = (q.get("biome") as Biome) || "grassland";
  const level = Number(q.get("level") || 2);
  return <BattlePreview biome={biome} level={level} />;
}

function BattlePreview({ biome, level }: { biome: Biome; level: number }) {
  const setup = useMemo<BattleSetup>(
    () => ({
      cfg: DEFAULT_CONFIG,
      levels: [level, Math.max(1, level - 1), Math.max(1, level - 1), Math.max(1, level - 1), Math.max(1, level - 1), level, level >= 3 ? level - 1 : 0, Math.max(1, level - 1)],
      army: level >= 3 ? [12, 10, 4, 2] : [10, 8, 0, 0],
      garrison: [3, 2, level >= 3 ? 1 : 0, 0],
      seed: 4242n,
      durationTicks: 120 * TICK_HZ,
    }),
    [level],
  );
  return (
    <div className="introwar">
      <CommandBattle setup={setup} biome={biome} attacker={{ name: "Commander Ayo", crest: "lion" }} defender={{ name: "Thornwatch", crest: "wolf" }} onEnd={(r) => console.log("battle result", r)} />
    </div>
  );
}

function DuelPreview({ weapon, rival, bot }: { weapon: WeaponId; rival: WeaponId; bot: BotLevel }) {
  const session = useMemo(
    () => new LocalDuelSession({ name: "Commander Ayo", arsenal: arsenalFor(weapon) }, { name: "Ser Aldric", arsenal: arsenalFor(rival) }, bot, { seed: 11 }),
    [weapon, rival, bot],
  );
  return (
    <div className="introwar">
      <DuelArena
        session={session}
        label={`Practice · ${bot}`}
        sides={[
          { name: "Commander Ayo", crest: "lion", level: 4, points: 760, arsenal: arsenalFor(weapon) },
          { name: "Ser Aldric", crest: "wolf", level: 5, arsenal: arsenalFor(rival) },
        ]}
        onFinished={(f) => console.log("duel over", f.result)}
        onForfeit={() => session.forfeit()}
      />
    </div>
  );
}
