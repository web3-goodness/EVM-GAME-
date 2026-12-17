import { UNIT_META } from "../game/meta";
import { UNITS, type LiveColony } from "../game/rules";

export function ArmyBar({ live, onAttack }: { live: LiveColony; onAttack: () => void }) {
  const total = live.army.reduce((a, b) => a + b, 0);
  return (
    <div className="army-bar">
      <span className="muted small">Army</span>
      {total === 0 ? (
        <span className="muted small">No soldiers yet. Build a Barracks and train some.</span>
      ) : (
        UNITS.map((u) =>
          live.army[u] > 0 ? (
            <span key={u} className="army-unit" title={UNIT_META[u].name}>
              {UNIT_META[u].icon} {live.army[u]}
            </span>
          ) : null,
        )
      )}
      {/* always open: the panel offers the Modern Warfare battle (needs no colony soldiers); raids still need an army */}
      <button className="primary attack-btn push" onClick={onAttack} title={total === 0 ? "Fight a Modern Warfare battle, or raid a colony once you have soldiers" : "Raid a colony or fight a Modern Warfare battle"}>
        ⚔ Attack
      </button>
    </div>
  );
}
