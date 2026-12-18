import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SHOOTER_HZ, SHOOTER_MAP_IDS, SHOOTER_WEAPON, ShooterMatch } from "../../web/src/game/shooter.ts";
import { ShooterPracticeSession, shooterPracticeBotInput } from "../../web/src/game/shooterPractice.ts";

const stateKind = (session: ShooterPracticeSession) => session.state.kind;

describe("Modern Warfare shooter practice", () => {
  it("offers every shooter map and starts a local practice match on the selected map", () => {
    for (const mapId of SHOOTER_MAP_IDS) {
      const session = new ShooterPracticeSession(() => undefined);
      session.connect();
      assert.equal(stateKind(session), "selecting");
      session.close();
      session.connect();
      assert.equal(stateKind(session), "selecting", "the practice session can remount under React StrictMode");
      session.queue(mapId);
      assert.equal(session.match?.mapId, mapId);
      assert.equal(session.match?.opponent, "Training Rival");
      assert.equal(stateKind(session), "found");
      session.ready();
      assert.equal(stateKind(session), "playing");
      session.close();
    }
  });

  it("uses the single rifle and keeps its magazine while moving toward an opponent", () => {
    for (const mapId of SHOOTER_MAP_IDS) {
      const game = new ShooterMatch(mapId, 73);
      game.start();
      const input = shooterPracticeBotInput(game);
      game.setInput(1, input);

      const state = game.tickOnce();
      assert.equal(state.players[1].ammo, SHOOTER_WEAPON.magazine, `${mapId} does not fire while moving`);
      assert.equal(input.aim, Math.hypot(game.players[0].x - game.players[1].x, game.players[0].z - game.players[1].z) <= SHOOTER_WEAPON.range * 0.9);
      assert.equal(input.fire, false);
    }
  });

  it("fires and damages a stationary player on every map", () => {
    for (const mapId of SHOOTER_MAP_IDS) {
      const game = new ShooterMatch(mapId, 73);
      game.players[0].x = -10;
      game.players[0].z = -24;
      game.players[1].x = 10;
      game.players[1].z = -24;
      game.start();
      for (let tick = 0; tick < SHOOTER_HZ * 20 && game.players[0].health === 100; tick++) {
        game.setInput(1, shooterPracticeBotInput(game));
        game.tickOnce();
      }
      assert.ok(game.players[0].health < 100, `${mapId} training opponent lands a hit`);
    }
  });

  it("can damage a stationary player from the practice spawn on every map", () => {
    for (const mapId of SHOOTER_MAP_IDS) {
      const game = new ShooterMatch(mapId, 73);
      game.start();
      for (let tick = 0; tick < SHOOTER_HZ * 30 && game.players[0].health === 100; tick++) {
        game.setInput(1, shooterPracticeBotInput(game));
        game.tickOnce();
      }
      assert.ok(game.players[0].health < 100, `${mapId} training opponent lands a hit from its practice spawn`);
    }
  });
});
