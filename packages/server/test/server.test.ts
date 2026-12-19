import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, hashPassword } from "../src/db.ts";
import { StageRoom, TICK_MS } from "../src/stage.ts";
import { applyInitPhysic, DEFAULT_UNIT_PHYSICS } from "@elsword/physics";

const tempDirs: string[] = [];

function makeStore(): Store {
  const dir = mkdtempSync(join(tmpdir(), "elsword-test-"));
  tempDirs.push(dir);
  return new Store(join(dir, "test.sqlite"));
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("the SQLite store", () => {
  test("an account can be created and found again", () => {
    const store = makeStore();
    const created = store.createAccount("elsword", hashPassword("pw", "salt"));
    expect(created.name).toBe("elsword");
    expect(store.findAccount("elsword")).not.toBeNull();
    expect(store.findAccount("nobody")).toBeNull();
    store.close();
  });

  test("the password hash is stable and salted", () => {
    expect(hashPassword("pw", "salt")).toBe(hashPassword("pw", "salt"));
    expect(hashPassword("pw", "salt")).not.toBe(hashPassword("pw", "pepper"));
    expect(hashPassword("pw", "salt")).not.toBe(hashPassword("pw2", "salt"));
  });

  test("a character belongs to its account", () => {
    const store = makeStore();
    const account = store.createAccount("elsword", hashPassword("pw", "salt"));
    const character = store.createCharacter(account.id, "Aisha", "Swordman");
    expect(character.className).toBe("Swordman");
    expect(character.level).toBe(1);

    const list = store.charactersOf(account.id);
    expect(list.length).toBe(1);
    expect(list[0]!.name).toBe("Aisha");
    expect(list[0]!.accountId).toBe(account.id);
    store.close();
  });

  test("the position of a character survives a save", () => {
    const store = makeStore();
    const account = store.createAccount("elsword", hashPassword("pw", "salt"));
    const character = store.createCharacter(account.id, "Aisha", "Swordman");
    store.savePosition(character.id, 42, 100, 200, 300);

    const [saved] = store.charactersOf(account.id);
    expect(saved!.mapId).toBe(42);
    expect(saved!.posX).toBe(100);
    expect(saved!.posY).toBe(200);
    expect(saved!.posZ).toBe(300);
    store.close();
  });

  test("the last stage visit is returned", () => {
    const store = makeStore();
    const account = store.createAccount("elsword", hashPassword("pw", "salt"));
    const character = store.createCharacter(account.id, "Aisha", "Swordman");
    store.recordVisit(character.id, 1, "data001/map.lua", 0, 0, 0);
    store.recordVisit(character.id, 2, "data002/map.lua", 10, 20, 30);

    const visit = store.lastVisit(character.id);
    expect(visit).not.toBeNull();
    expect(visit!.mapId).toBe(2);
    expect(visit!.lineMapScript).toBe("data002/map.lua");
    store.close();
  });
});

describe("the stage room", () => {
  const physics = applyInitPhysic(DEFAULT_UNIT_PHYSICS, {
    G_ACCEL: 4000,
    MAX_G_SPEED: -2000,
    WALK_SPEED: 500,
    RUN_SPEED: 740,
    JUMP_SPEED: 1500,
    DASH_JUMP_SPEED: 2300,
  });

  test("a unit without input stays in place", () => {
    const room = new StageRoom({ mapId: 1, lineMap: null, lineMapScript: "" });
    const unit = room.addUnit(1, "Aisha", physics);
    for (let i = 0; i < 10; i++) room.step(unit, 0, 0, 0, TICK_MS / 1000);

    expect(unit.motion.position[0]).toBe(0);
    expect(unit.motion.speed).toBe(0);
    expect(unit.state).toBe(0);
  });

  test("holding right moves the unit to the right", () => {
    const room = new StageRoom({ mapId: 1, lineMap: null, lineMapScript: "" });
    const unit = room.addUnit(1, "Aisha", physics);
    room.step(unit, 0, 1, 0, TICK_MS / 1000);

    // the run speed is walk * 1.3, the axis is saturated at 1.0
    expect(unit.motion.speed).toBeCloseTo(500 * 1.2999999523162842, 4);
    expect(unit.motion.position[0]).toBeGreaterThan(0);
    expect(unit.state).toBe(2); // run
  });

  test("a grounded unit does not fall without a line map", () => {
    const room = new StageRoom({ mapId: 1, lineMap: null, lineMapScript: "" });
    const unit = room.addUnit(1, "Aisha", physics);
    for (let i = 0; i < 30; i++) room.step(unit, 0, 0, 0, TICK_MS / 1000);
    expect(unit.motion.position[1]).toBe(0);
    expect(unit.motion.verticalSpeed).toBe(0);
  });

  test("a jump raises the unit and gravity brings it back down", () => {
    const room = new StageRoom({ mapId: 1, lineMap: null, lineMapScript: "" });
    const unit = room.addUnit(1, "Aisha", physics);

    room.step(unit, 0x20, 0, 0, TICK_MS / 1000);
    expect(unit.motion.verticalSpeed).toBeGreaterThan(0);
    expect(unit.grounded).toBe(false);

    let peak = unit.motion.position[1];
    for (let i = 0; i < 120; i++) {
      room.step(unit, 0, 0, 0, TICK_MS / 1000);
      if (unit.motion.position[1] > peak) peak = unit.motion.position[1];
    }
    expect(peak).toBeGreaterThan(0);
    expect(unit.motion.verticalSpeed).toBeLessThan(0);
  });

  test("the snapshot carries every unit", () => {
    const room = new StageRoom({ mapId: 1, lineMap: null, lineMapScript: "" });
    room.addUnit(1, "Aisha", physics);
    room.addUnit(2, "Rena", physics);
    const snapshot = room.snapshot();
    expect(snapshot.units.length).toBe(2);
    expect(snapshot.units.map((u) => u.id).sort()).toEqual([1, 2]);
  });
});
