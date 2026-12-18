import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SHOOTER_MAP_IDS,
  SHOOTER_MAPS,
  SHOOTER_WEAPONS,
  ShooterMatch,
  sanitizeShooterInput,
} from "../../web/src/game/shooter.ts";

describe("Modern Warfare shooter simulation", () => {
  it("keeps the original field and exposes two distinct balanced arena layouts", () => {
    assert.deepEqual(SHOOTER_MAP_IDS, ["frontline", "ironclad-yard", "dustline"]);
    assert.equal(SHOOTER_MAPS.frontline.halfWidth, 130);
    assert.equal(SHOOTER_MAPS.frontline.halfDepth, 80);
    assert.ok(SHOOTER_MAPS.frontline.obstacles.some((p) => p.kind === "house"));
    assert.ok(SHOOTER_MAPS["ironclad-yard"].obstacles.some((p) => p.kind === "container"));
    assert.ok(SHOOTER_MAPS.dustline.obstacles.some((p) => p.kind === "rock"));
    assert.notDeepEqual(SHOOTER_MAPS["ironclad-yard"].obstacles, SHOOTER_MAPS.dustline.obstacles);

    for (const id of SHOOTER_MAP_IDS) {
      const match = new ShooterMatch(id, 17);
      assert.equal(match.players[0].x, -SHOOTER_MAPS[id].spawnX);
      assert.equal(match.players[1].x, SHOOTER_MAPS[id].spawnX);
      assert.equal(match.players[0].z, match.players[1].z);
    }
  });

  it("sanitizes malformed input and clamps movement to a normalized range", () => {
    const input = sanitizeShooterInput({
      moveX: 9,
      moveY: Number.NaN,
      yaw: Number.POSITIVE_INFINITY,
      pitch: -9,
      fire: "yes",
      sprint: true,
      weapon: 1,
    });
    assert.deepEqual(input, {
      moveX: 1,
      moveY: 0,
      yaw: 0,
      pitch: -0.85,
      fire: false,
      aim: false,
      sprint: true,
      crouch: false,
      reload: false,
      weapon: 1,
    });
  });

  it("moves in every joystick direction, including diagonals", () => {
    const directions = [
      { moveX: -1, moveY: 0, dx: -1, dz: 0 },
      { moveX: 1, moveY: 0, dx: 1, dz: 0 },
      { moveX: 0, moveY: -1, dx: 0, dz: -1 },
      { moveX: 0, moveY: 1, dx: 0, dz: 1 },
      { moveX: -1, moveY: -1, dx: -1, dz: -1 },
      { moveX: 1, moveY: -1, dx: 1, dz: -1 },
      { moveX: -1, moveY: 1, dx: -1, dz: 1 },
      { moveX: 1, moveY: 1, dx: 1, dz: 1 },
    ];
    for (const direction of directions) {
      const match = new ShooterMatch("dustline", 74);
      match.start();
      const player = match.players[0];
      player.x = -32;
      player.z = 0;
      player.yaw = 0;
      match.setInput(0, { ...direction, yaw: 0 });
      for (let i = 0; i < 20; i++) match.tickOnce();
      assert.equal(Math.sign(player.x + 32), direction.dx, `moveX ${direction.moveX}, moveY ${direction.moveY} x`);
      assert.equal(Math.sign(player.z), direction.dz, `moveX ${direction.moveX}, moveY ${direction.moveY} z`);
    }
  });

  it("applies server-calculated hits, headshot damage, and a match-winning kill", () => {
    const match = new ShooterMatch("frontline", 4);
    match.start();
    const [attacker, target] = match.players;
    attacker.x = -5;
    attacker.z = 0;
    attacker.kills = 4;
    target.x = 5;
    target.z = 0;
    target.health = 40;
    match.setInput(0, { yaw: Math.PI / 2, pitch: Math.atan2(0.15, 10), aim: true, fire: true });

    const state = match.tickOnce();
    assert.equal(state.players[1].health, 0);
    assert.equal(state.players[0].kills, 5);
    assert.deepEqual(state.result, { winner: 0, reason: "score" });
    assert.ok(state.events.some((event) => event.type === "hit" && event.headshot));
  });

  it("does not allow shots through solid cover", () => {
    const match = new ShooterMatch("ironclad-yard", 5);
    match.start();
    match.players[0].x = 6;
    match.players[0].z = 0;
    match.players[1].x = 25;
    match.players[1].z = 3;
    match.setInput(0, { yaw: Math.PI / 2, fire: true });

    const state = match.tickOnce();
    assert.equal(state.players[1].health, 100);
    assert.ok(state.events.some((event) => event.type === "shot" && !event.hit));
  });

  it("blocks shots behind a solid prop on every map", () => {
    const cover = {
      frontline: SHOOTER_MAPS.frontline.obstacles.find((prop) => prop.kind === "house")!,
      "ironclad-yard": SHOOTER_MAPS["ironclad-yard"].obstacles.find((prop) => prop.kind === "container")!,
      dustline: SHOOTER_MAPS.dustline.obstacles.find((prop) => prop.kind === "rock")!,
    };
    for (const id of SHOOTER_MAP_IDS) {
      const prop = cover[id];
      const attackerX = prop.x - prop.width / 2 - 5;
      const targetX = prop.x + prop.width / 2 + 5;
      const match = new ShooterMatch(id, 17);
      match.start();
      match.players[0].x = attackerX;
      match.players[0].z = prop.z;
      match.players[1].x = targetX;
      match.players[1].z = prop.z;
      match.setInput(0, { yaw: Math.PI / 2, fire: true });

      const snapshot = match.tickOnce();
      assert.equal(snapshot.players[1].health, 100, `${id} must block the shot`);
      assert.ok(snapshot.events.some((event) => event.type === "shot" && !event.hit), `${id} should report a blocked shot`);
    }
  });

  it("gives the rifle and marksman rifle distinct authoritative damage, fire rate, ammunition, and recoil control", () => {
    assert.notEqual(SHOOTER_WEAPONS[0].magazine, SHOOTER_WEAPONS[1].magazine);
    assert.notEqual(SHOOTER_WEAPONS[0].interval, SHOOTER_WEAPONS[1].interval);
    assert.notEqual(SHOOTER_WEAPONS[0].damage, SHOOTER_WEAPONS[1].damage);
    assert.notEqual(SHOOTER_WEAPONS[0].reload, SHOOTER_WEAPONS[1].reload);

    const fireForTenTicks = (weapon: 0 | 1, aim: boolean) => {
      const match = new ShooterMatch("dustline", 42);
      match.start();
      match.players[0].x = -6;
      match.players[0].z = 25;
      match.players[1].x = 6;
      match.players[1].z = 25;
      match.setInput(0, { weapon, aim, yaw: Math.PI / 2, fire: true });
      const shots = [];
      let snapshot = match.snapshot();
      for (let i = 0; i < 10; i++) {
        snapshot = match.tickOnce();
        shots.push(...snapshot.events.filter((event) => event.type === "shot"));
      }
      return { snapshot, shots };
    };
    const rifle = fireForTenTicks(0, false);
    const dmr = fireForTenTicks(1, false);
    assert.equal(rifle.snapshot.players[0].ammo, 28);
    assert.equal(dmr.snapshot.players[0].ammo, 9);
    assert.ok(rifle.snapshot.players[1].health < 100);
    assert.ok(dmr.snapshot.players[1].health < rifle.snapshot.players[1].health, "the DMR deals more damage per hit");

    const rifleShot = rifle.shots[0];
    const aimedRifle = fireForTenTicks(0, true).shots[0];
    assert.ok(rifleShot?.type === "shot" && aimedRifle?.type === "shot");
    assert.ok(
      Math.abs(Math.atan2(Math.sin(aimedRifle.yaw - Math.PI / 2), Math.cos(aimedRifle.yaw - Math.PI / 2))) <
        Math.abs(Math.atan2(Math.sin(rifleShot.yaw - Math.PI / 2), Math.cos(rifleShot.yaw - Math.PI / 2))),
      "aiming tightens the server-calculated shot spread",
    );

    const longRangeShot = (weapon: 0 | 1) => {
      const match = new ShooterMatch("frontline", 71);
      match.start();
      match.players[0].x = -50;
      match.players[0].z = 70;
      match.players[1].x = 50;
      match.players[1].z = 70;
      match.setInput(0, { weapon, aim: true, yaw: Math.PI / 2, pitch: Math.atan2(0.15, 100), fire: true });
      return match.tickOnce();
    };
    assert.equal(longRangeShot(0).players[1].health, 100, "the assault rifle is less effective beyond its range");
    assert.ok(longRangeShot(1).players[1].health < 100, "the marksman rifle retains precision at range");

    const dmrReload = new ShooterMatch("dustline", 72);
    dmrReload.start();
    dmrReload.setInput(0, { weapon: 1, fire: true, yaw: Math.PI / 2, aim: true });
    dmrReload.tickOnce();
    dmrReload.setInput(0, { weapon: 1, reload: true });
    for (let i = 0; i < SHOOTER_WEAPONS[1].reload + 1; i++) dmrReload.tickOnce();
    assert.equal(dmrReload.players[0].ammo, SHOOTER_WEAPONS[1].magazine);
    assert.equal(dmrReload.players[0].reserve, SHOOTER_WEAPONS[1].reserve - 1);
  });

  it("automatically reloads the selected weapon after its last round", () => {
    const match = new ShooterMatch("dustline", 73);
    match.start();
    const player = match.players[0];
    player.weapon = 1;
    player.ammo = 1;
    player.reserve = 7;
    match.setInput(0, { weapon: 1, yaw: Math.PI / 2, fire: true });

    match.tickOnce();
    assert.equal(player.ammo, 0);
    match.setInput(0, { weapon: 1, yaw: Math.PI / 2 });
    const reloadStart = match.tickOnce();
    assert.equal(player.reloadTicks, SHOOTER_WEAPONS[1].reload);
    assert.ok(reloadStart.events.some((event) => event.type === "reload" && event.weapon === 1));

    for (let i = 0; i < SHOOTER_WEAPONS[1].reload; i++) match.tickOnce();
    assert.equal(player.ammo, 7);
    assert.equal(player.reserve, 0);
  });

  it("slides along cover, reloads from reserve, and respawns after a kill", () => {
    const match = new ShooterMatch("ironclad-yard", 6);
    match.start();
    const [runner, victim] = match.players;
    runner.x = -25;
    runner.z = 0;
    match.setInput(0, { yaw: Math.PI / 2, moveY: 1 });
    for (let i = 0; i < 80; i++) match.tickOnce();
    assert.ok(runner.x < -18.4 && runner.x > -20, "the container blocks movement");

    runner.ammo = 0;
    runner.reserve = 7;
    match.setInput(0, { yaw: Math.PI / 2, reload: true });
    for (let i = 0; i < 60; i++) match.tickOnce();
    assert.equal(runner.ammo, 7);

    runner.x = -10;
    victim.x = 10;
    runner.z = victim.z = 8;
    victim.health = 40;
    match.setInput(0, { yaw: Math.PI / 2, pitch: Math.atan2(0.15, 20), aim: true, fire: true });
    match.tickOnce();
    assert.equal(victim.health, 0);
    for (let i = 0; i < 76; i++) match.tickOnce();
    assert.equal(victim.health, 100);
    assert.equal(victim.deaths, 1);
    assert.equal(victim.x, SHOOTER_MAPS["ironclad-yard"].spawnX);
  });
});
