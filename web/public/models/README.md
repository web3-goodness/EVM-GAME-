# Realistic soldiers (Mixamo)

The game ships with built-in stand-in soldiers. Put free Mixamo characters here and the battles use them
automatically: no code changes needed. Horses and catapults are not on Mixamo, so knights and catapults keep the
built-in models.

## 1. Download from Mixamo (free)

1. Go to https://www.mixamo.com and sign in with a free Adobe account.
2. **Characters** tab: pick a soldier for each role, for example:
   - Spearman: *Castle Guard 01* (or *Knight D Pelegrini*)
   - Archer: *Erika Archer*
3. With the character selected, click **Download**: Format **FBX Binary (.fbx)**, Pose **T-pose**.
   Save as `spearman.fbx` / `archer.fbx`.
4. **Animations** tab (with the same character selected). For each one below, tick **In Place** if offered, then
   **Download** with Format **FBX Binary**, Skin **Without Skin**, 30 fps:

   | Save as | Search Mixamo for |
   |---|---|
   | `*-idle.fbx` | "Idle" (spearman: "Sword And Shield Idle") |
   | `*-walk.fbx` | "Walking" |
   | `*-run.fbx` | "Running" |
   | `*-attack.fbx` | spearman: "Stabbing" or "Sword And Shield Slash"; archer: "Standing Draw Arrow" |
   | `*-hit.fbx` | "Hit Reaction" |
   | `*-death.fbx` | "Dying" or "Falling Back Death" |
   | `*-victory.fbx` | "Victory" or "Cheering" |

   (`*` = `spearman` or `archer`.)

## 2. Install

1. Copy all the `.fbx` files into this folder (`web/public/models/`).
2. Copy `manifest.example.json` to `manifest.json`. Remove any animation you didn't download (idle is the minimum).
3. Optional: `"tint"` lists material names to recolour in each player's house colour. `"weapon"` is
   `spear`, `sword`, `bow` or `none` (if the character already holds one).
4. Reload the game. Open a battle: the soldiers are now the Mixamo characters.

If a file can't be loaded the game logs a warning and falls back to the built-in soldier for that unit.

## Licence

Mixamo characters and animations are royalty-free for use in games (commercial included). Adobe does not allow
redistributing the raw files on their own, so don't publish this folder separately from the game.
