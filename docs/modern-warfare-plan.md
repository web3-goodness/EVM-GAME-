# Modern Warfare: technical plan (Stage 2)

Decisions taken (2026-12-16):

- A **separate Modern Warfare mode**. The medieval colony raids, their units and the contracts stay as they are.
- **Live PvP** (one commander per whole army, refereed by the game server) **plus practice** against a computer commander
  that plays by exactly the same rules and limits.
- **Off-chain first.** The server decides results and awards points and XP, as ranked duels do. Contracts are untouched
  until the mode is balanced, tested and audited.

## 1. What exists today, and what we reuse

| Piece | Today | In Modern Warfare |
|---|---|---|
| `web/src/game/tactics.ts` | Deterministic 10 Hz integer sim of a raid: squads, orders, towers, walls, replay log | The pattern is reused (integer cm, seeded RNG, input log, replayable). New file `war.ts`: two commanders, new unit kinds |
| `web/src/game/battle.ts` + `BattleMath.sol` | One-shot on-chain raid formula | Not used (off-chain mode) |
| `server/src/duel.ts` | Live matchmaking, WebSocket, server-run sim at 30 Hz, snapshots, input validation, rewards | Same shape: `server/src/war.ts` (queue, rooms, 10 Hz sim, snapshots, rate-limited orders, results) |
| `web/src/three/BattleView.ts`, `environment.ts`, `foliage.ts`, `effects.ts` | Raid battlefield, terrain, trees, particles | Terrain/foliage/effects reused; new `WarView.ts` for camera, selection and units |
| `web/src/three/soldiers.ts` | One full model per unit (fine for ~60) | Replaced for this mode by instanced soldiers (below): hundreds must be cheap |
| `web/src/three/duel/character.ts` | Procedural faces, hair, skin, marks | Reused for close-up faces (LOD 0) and for unit portraits |

## 2. The rules (shared sim `war.ts`, run by the server, predicted/replayed by the client)

- **10 Hz fixed tick**, integer centimetres, seeded RNG, no trigonometry in the sim (lookup tables, as `tactics.ts` does).
- **Field** 260 m × 160 m. Each side has a **base** at one end: HQ, barracks, vehicle depot, ammo store, missile site,
  air-defence site, 2 bunkers, repair bay. Bases are mirror images, so the start is fair.
- **Army budget, same for both sides**: 1,000 supply points and a cap of 160 infantry + 14 vehicles + 4 artillery
  (configurable). Units are deployed from the base during the match: production time and supply cost, no unlimited spawning.
- **Win**: destroy the enemy HQ, or have more "victory points" (enemy value destroyed + HQ damage) when the 15-minute clock ends.

### First unit set (small, polished, balanced; more later)

| Unit | Squad | Role | Notes |
|---|---|---|---|
| Rifle squad | 10 | All-rounder | Medium range, steady fire, can take cover |
| Machine-gun team | 4 | Suppression | Long bursts; suppressed enemies move and shoot worse |
| Marksman team | 2 | Long range | Slow fire, high accuracy, weak up close |
| Anti-armour team | 4 | Counters vehicles | Rockets; poor against infantry |
| Engineers | 6 | Repair, build sandbags | Repair vehicles and structures |
| Light tank | 1 | Fast flanker | Light armour |
| Main battle tank | 1 | Core armour | Turret rotates independently, hull turns with momentum |
| APC | 1 | Carries 1 squad | Light gun, protects passengers |
| Artillery | 1 | Indirect fire | Needs a spotter (any unit with eyes on the target) |
| Missile site (base) | 1 | Strategic strike | See section 4 |

Weapons are game stats only (range, rate of fire, accuracy, reload, magazine, damage against soft or armoured targets),
not real-world specifications.

### Combat model

- Hit chance from weapon accuracy × range falloff × target cover × target moving × shooter suppressed.
- Armour has front, side and rear values: flanking a tank matters.
- Line of sight and cover come from a coarse 2 m grid (buildings, walls, sandbags, forests): cheap and deterministic.
- Suppression builds up under fire and decays; suppressed infantry go prone or into cover by themselves.
- Movement: squads move on a grid flow field (fast for many units); vehicles accelerate and turn at a limited rate,
  and never rotate on the spot instantly.

## 3. One player commands the whole army

Commands are given to **squads and groups**, never to individual soldiers:

- Select: click, drag a box, double-click (all of that type), control groups 1–9, "select all infantry/vehicles".
- Orders: move, attack (unit or ground), attack-move, hold, defend area, follow, patrol, retreat to base, regroup,
  load/unload the APC, build sandbags (engineers), fire artillery, launch missile.
- Formations for group moves (line, column, wedge) keep groups together without overlap.
- Base panel: production queue, supply, ammo, base health, missile and air-defence status.
- Camera: pan, rotate, zoom from close (soldier level) to the whole field, follow unit, jump to base / enemy base, minimap
  (click to move the camera, right-click to order). Phones: one-finger pan, pinch zoom, two-finger rotate, tap to select,
  hold to box-select.

## 4. Missiles and air defence (balanced, not a win button)

- **One missile site per base.** It holds 2 missiles. Each missile costs supply and needs 60 s to prepare, with 120 s
  between launches.
- Target: anywhere in the enemy half. Blast radius 12 m. Damage to structures is capped (it can never take more than 35%
  of the HQ by itself).
- **Warning**: the target side sees a red marker and a countdown from launch (about 8 s of flight).
- **Air defence** at each base intercepts with a 55% chance (upgradeable). The engineers can repair it; it can be destroyed.
- Everything comes from validated server events: the client only draws launch, flight, interception and impact.
- A short picture-in-picture (not a forced camera move) shows the launch. You keep commanding during it.

## 5. Server authority and networking

- The server runs `war.ts` for each match (as it runs the duel). Clients send **orders only**, which are checked for
  ownership of the units, rate limits, valid targets and affordability. Anything else is ignored.
- **Snapshots at 10 Hz**: position, facing and state per unit, quantised and sent as a delta against the last
  acknowledged snapshot. Estimate: 300 entities ≈ 10–15 KB/s per player. Combat events (shots, hits, explosions,
  missiles) are sent as compact events.
- The client interpolates between snapshots (100 ms buffer) and gives instant feedback (selection, order markers)
  without predicting combat.
- Practice runs the same sim locally with an **AI commander**: same budget, same production, same rules. It scouts,
  builds a mixed army, holds the centre, flanks, focuses on weak points, uses artillery and missiles, and retreats damaged
  vehicles. Difficulty only changes how well it decides (reaction time, micro-management, reading your army), never
  its stats.
- Anti-cheat: the server owns production, supply, ammo, damage, missiles and the result. Results and rewards are written
  once, by the server. The duel's reward and anti-farming rules are reused.

## 6. Rendering hundreds of soldiers at 60 fps

- **Instanced soldiers.** One merged body mesh per uniform. The pose is computed in the vertex shader from per-instance
  data (gait phase, aim, state), so 300 soldiers cost a handful of draw calls instead of 300 × 20.
- **LOD**: detailed head and face (from `character.ts`) only within about 15 m of the camera. Mid-distance uses a simple
  head. Far uses a low-poly silhouette with every-other-frame animation.
- Variety without cost: per-instance skin tone, face/hair/helmet variant, uniform colour and gear from small atlases.
  Men and women in mixed squads.
- Vehicles: a few hundred triangles each, separate turret and gun, scrolling track texture, damage states (smoke, fire,
  wreck).
- Shadows only near the camera (cascaded). Effects pooled with hard caps (muzzle flash, tracers, smoke, explosions,
  craters as decals).
- Targets (measured, reported honestly): Intel HD 620, 60 fps median at the medium quality setting with ~250 units;
  modern desktop GPU, 60 fps at high; mid-range phones, 30–60 fps at the low setting. Champion Duel performance must
  stay unchanged.

## 7. Battlefield

- Biomes: temperate farmland and desert town first. Roads, fields, forests, a ruined village in the middle, ridges,
  and a river with two bridges (choke points).
- Structures: bases, sandbags, bunkers, walls, craters (shell holes appear where explosions hit), debris and wrecks.
- Lighting: time of day, light weather (haze, dust).

## 8. Stages (each ends with typecheck, tests, production build, browser test and screenshots; no commit without approval)

| Stage | Deliverable | Evidence |
|---|---|---|
| 3a | `war.ts` sim: field, bases, rifle squads, tanks, orders, line of sight, cover, production, win rules; unit tests; AI commander v1 | Sim tests; 200 AI-vs-AI games show both sides win about equally (fairness) |
| 3b | `WarView`: terrain, bases, instanced soldiers with walk/run/aim/fire/reload/fall, tank models, selection and command UI, minimap | Screenshots and a video; frame times with 100 / 250 units |
| 4 | Full first unit set: MG, marksman, anti-armour, engineers, APC, artillery; suppression; cover behaviour; damage states | Balance tests (each unit has a counter); screenshots |
| 5 | Missile site, air defence, warnings, interception, base damage | Sim tests for limits and caps; video of a launch and an interception |
| 6 | `server/src/war.ts`: queue, rooms, snapshots, order validation, results; two real accounts in two browsers | Recorded two-account match: deploy, orders, tanks, missile, base damage, server result |
| 7 | Performance pass on HD 620, desktop and phone emulation; review package | Measurements, before/after, list of limitations |

## 9. Risks and honest limits

- Everything is procedural (no bought or downloaded models). Soldiers and tanks will look clean and readable but
  stylised, like the duel champions, not photographic.
- Several hundred animated soldiers on a phone needs the low setting (fewer visible soldiers rendered as far LOD).
- Balance takes iterations. The AI-vs-AI fairness test and per-unit counter tests catch the worst problems before players do.
- This is several weeks of work. Each stage is usable and reviewable on its own.
