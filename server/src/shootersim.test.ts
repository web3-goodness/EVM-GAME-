import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SHOOTER_MAP_IDS,
  SHOOTER_MAPS,
  SHOOTER_WEAPON,
  ShooterMatch,
  sanitizeShooterInput,
} from "../../web/src/game/shooter.ts";
import { normalizeJoystick, parseShooterControlLayout, shooterControlStorageKey } from "../../web/src/game/shooterControls.ts";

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
    });
  });

  it("maps joystick directions to camera-relative movement at every facing", () => {
    const directions = [
      { moveX: -1, moveY: 0 },
      { moveX: 1, moveY: 0 },
      { moveX: 0, moveY: -1 },
      { moveX: 0, moveY: 1 },
      { moveX: -1, moveY: -1 },
      { moveX: 1, moveY: -1 },
      { moveX: -1, moveY: 1 },
      { moveX: 1, moveY: 1 },
    ];
    const facings = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
    for (const yaw of facings) {
      for (const direction of directions) {
        const match = new ShooterMatch("dustline", 74);
        match.start();
        const player = match.players[0];
        player.x = 0;
        player.z = 0;
        match.setInput(0, { ...direction, yaw });
        for (let i = 0; i < 20; i++) match.tickOnce();
        const dx = player.x;
        const dz = player.z;
        const right = dx * -Math.cos(yaw) + dz * Math.sin(yaw);
        const forward = dx * Math.sin(yaw) + dz * Math.cos(yaw);
        const sign = (value: number) => Math.abs(value) < 1e-6 ? 0 : Math.sign(value);
        assert.equal(sign(right), direction.moveX, `right at yaw ${yaw}, input ${direction.moveX}/${direction.moveY}`);
        assert.equal(sign(forward), direction.moveY, `forward at yaw ${yaw}, input ${direction.moveX}/${direction.moveY}`);
      }
    }
  });

  it("normalizes joystick drag direction and enables sprint only at its outer edge", () => {
    const left = normalizeJoystick(-50, 0, 100);
    assert.equal(left.moveX, -0.5);
    assert.equal(Math.abs(left.moveY), 0);
    assert.equal(left.sprint, false);
    const up = normalizeJoystick(0, -50, 100);
    assert.equal(up.moveX, 0);
    assert.equal(up.moveY, 0.5);
    assert.equal(up.sprint, false);
    const diagonal = normalizeJoystick(100, 100, 100);
    assert.ok(Math.abs(diagonal.moveX - Math.SQRT1_2) < 1e-12);
    assert.ok(Math.abs(diagonal.moveY + Math.SQRT1_2) < 1e-12);
    assert.equal(diagonal.sprint, true);
    assert.equal(normalizeJoystick(94, 0, 100).sprint, false);
    assert.equal(normalizeJoystick(95, 0, 100).sprint, true);
  });

  it("sprints faster than walking in all cardinal and diagonal joystick directions", () => {
    const directions = [
      [-1, 0], [1, 0], [0, -1], [0, 1],
      [-1, -1], [1, -1], [-1, 1], [1, 1],
    ];
    for (const [moveX, moveY] of directions) {
      const distances = [false, true].map((sprint) => {
        const match = new ShooterMatch("dustline", 45);
        match.start();
        const player = match.players[0];
        player.x = 0;
        player.z = -24;
        match.setInput(0, { moveX, moveY, yaw: 0, sprint });
        match.tickOnce();
        return Math.hypot(player.x, player.z + 24);
      });
      assert.ok(distances[1] > distances[0], `sprint should be faster for moveX ${moveX}, moveY ${moveY}`);
    }
  });

  it("parses per-account control layouts and ignores invalid positions", () => {
    const keyA = shooterControlStorageKey("account-a");
    assert.notEqual(keyA, shooterControlStorageKey("account-b"));
    assert.deepEqual(
      parseShooterControlLayout({ fire: { x: 0.2, y: 0.7 }, aim: { x: 2, y: 0.5 }, other: { x: 0.5, y: 0.5 } }),
      { fire: { x: 0.2, y: 0.7 } },
    );
    assert.deepEqual(parseShooterControlLayout(null), {});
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

  it("fires along the aimed crosshair and keeps hit detection authoritative on the server", () => {
    const match = new ShooterMatch("ironclad-yard", 42);
    match.start();
    const [attacker, target] = match.players;
    attacker.x = -10;
    attacker.z = 10;
    target.x = -10;
    target.z = 20;
    const pitch = Math.atan2(-0.5, 10);
    match.setInput(0, { yaw: 0, pitch, aim: true, fire: true });

    const snapshot = match.tickOnce();
    const shot = snapshot.events.find((event) => event.type === "shot" && event.player === 0);
    assert.ok(shot?.type === "shot");
    assert.equal(shot.hit, true);
    assert.equal(shot.yaw, 0);
    assert.equal(shot.pitch, pitch);
    assert.equal(snapshot.players[0].aiming, true);
    assert.equal(snapshot.players[0].firing, true);
    assert.equal(snapshot.players[0].ammo, SHOOTER_WEAPON.magazine - 1);
    assert.equal(snapshot.players[1].health, 70);
    assert.ok(snapshot.events.some((event) => event.type === "hit" && event.player === 1));

    const miss = new ShooterMatch("ironclad-yard", 43);
    miss.start();
    miss.players[0].x = -10;
    miss.players[0].z = 10;
    miss.players[1].x = -10;
    miss.players[1].z = 20;
    miss.setInput(0, { yaw: Math.PI / 2, pitch, aim: true, fire: true });
    const missSnapshot = miss.tickOnce();
    assert.equal(missSnapshot.players[1].health, 100);
    assert.ok(missSnapshot.events.some((event) => event.type === "shot" && !event.hit));
  });

  it("automatically reloads the single rifle after its last round", () => {
    const match = new ShooterMatch("dustline", 73);
    match.start();
    const player = match.players[0];
    player.ammo = 1;
    player.reserve = 7;
    match.setInput(0, { yaw: Math.PI / 2, fire: true });

    const shot = match.tickOnce();
    assert.equal(player.ammo, 0);
    assert.ok(shot.events.some((event) => event.type === "shot" && event.player === 0));
    match.setInput(0, { yaw: Math.PI / 2 });
    const reloadStart = match.tickOnce();
    assert.equal(player.reloadTicks, SHOOTER_WEAPON.reload);
    assert.ok(reloadStart.events.some((event) => event.type === "reload" && event.player === 0));

    for (let i = 0; i < SHOOTER_WEAPON.reload; i++) match.tickOnce();
    assert.equal(player.ammo, 7);
    assert.equal(player.reserve, 0);

    const manual = new ShooterMatch("dustline", 74);
    manual.start();
    manual.players[0].ammo = 5;
    manual.players[0].reserve = 4;
    manual.setInput(0, { reload: true });
    const manualStart = manual.tickOnce();
    assert.ok(manualStart.events.some((event) => event.type === "reload" && event.player === 0));
    for (let i = 0; i < SHOOTER_WEAPON.reload; i++) manual.tickOnce();
    assert.equal(manual.players[0].ammo, 9);
    assert.equal(manual.players[0].reserve, 0);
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
