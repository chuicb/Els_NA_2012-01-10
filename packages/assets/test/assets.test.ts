import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { readFile } from "node:fs/promises";
import { lineFromJson, lineMapFromJson, loadEnums, loadInitPhysic, parseManifest } from "../src/index.ts";

const ANALYSIS = join(import.meta.dir, "..", "..", "..", "analysis");

describe("the KOM manifest", () => {
  test("the inventory has the documented shape", async () => {
    const text = await readFile(join(ANALYSIS, "kom_inventory.tsv"), "utf8");
    const manifest = parseManifest(text);
    expect(manifest.entries.length).toBe(54289);
    expect(manifest.byExtension.get("DDS")).toBe(17003);
    expect(manifest.byExtension.get("TGA")).toBe(11523);
    expect(manifest.byExtension.get("LUA")).toBe(3009);
  });
});

describe("the INIT_PHYSIC profiles", () => {
  test("every profile keeps the native values", async () => {
    const profiles = await loadInitPhysic(ANALYSIS);
    expect(Object.keys(profiles).length).toBe(983);

    const swordman = profiles["data036/Elsword_SwordMan.lua"];
    expect(swordman).toBeDefined();
    expect(swordman!.G_ACCEL).toBe(4000);
    expect(swordman!.MAX_G_SPEED).toBe(-2000);
    expect(swordman!.WALK_SPEED).toBe(500);
    expect(swordman!.RUN_SPEED).toBe(740);
    expect(swordman!.JUMP_SPEED).toBe(1500);
    expect(swordman!.DASH_JUMP_SPEED).toBe(2300);
    expect(swordman!.RELOAD_ACCEL).toBe(2000);
  });

  test("no profile has a negative walk, run or dash-jump speed", async () => {
    const profiles = await loadInitPhysic(ANALYSIS);
    for (const [key, profile] of Object.entries(profiles)) {
      expect(profile.WALK_SPEED ?? 0, key).toBeGreaterThanOrEqual(0);
      expect(profile.RUN_SPEED ?? 0, key).toBeGreaterThanOrEqual(0);
      expect(profile.DASH_JUMP_SPEED ?? 0, key).toBeGreaterThanOrEqual(0);
    }
  });

  test("MAX_G_SPEED is zero or negative for every profile", async () => {
    const profiles = await loadInitPhysic(ANALYSIS);
    for (const [key, profile] of Object.entries(profiles)) {
      expect(profile.MAX_G_SPEED ?? 0, key).toBeLessThanOrEqual(0);
    }
  });
});

describe("the line maps", () => {
  test("a known map converts into native line records", async () => {
    const text = await readFile(
      join(ANALYSIS, "linemaps", "data040", "Altera_Battle_Air_Ship_s1_linemap.json"),
      "utf8",
    );
    const raw = JSON.parse(text) as { lines: Array<Record<string, unknown>> };
    const map = lineMapFromJson(raw);

    expect(map.lines.length).toBe(raw.lines.length);
    const first = map.lines[0]!;
    expect(Number.isFinite(first.startPos[0])).toBe(true);
    expect(Number.isFinite(first.startPos[1])).toBe(true);
    expect(Number.isFinite(first.length)).toBe(true);
    expect(first.length).toBeGreaterThanOrEqual(0);
    // the direction is always normalised
    const len = Math.hypot(first.dir[0], first.dir[1], first.dir[2]);
    expect(len).toBeCloseTo(1, 5);
  });

  test("every extracted line map loads and stays finite", async () => {
    const index = JSON.parse(
      await readFile(join(ANALYSIS, "linemaps.json"), "utf8"),
    ) as Array<{ archive: string; script: string; lines: number }>;

    expect(index.length).toBe(443);

    let total = 0;
    for (const entry of index) {
      const [, file = ""] = entry.script.split("/");
      const name = file.replace(/\.lua$/, "");
      const text = await readFile(
        join(ANALYSIS, "linemaps", entry.archive, `${name}.json`),
        "utf8",
      );
      const raw = JSON.parse(text) as { lines: Array<Record<string, unknown>> };
      const map = lineMapFromJson(raw);
      expect(map.lines.length, entry.script).toBe(entry.lines);
      total += map.lines.length;

      for (const line of map.lines) {
        for (const axis of [0, 1, 2] as const) {
          expect(Number.isFinite(line.startPos[axis]), entry.script).toBe(true);
          expect(Number.isFinite(line.endPos[axis]), entry.script).toBe(true);
        }
        expect(Number.isFinite(line.length), entry.script).toBe(true);
      }
    }
    expect(total).toBe(12371);
  });

  test("the enum tables carry the documented LINE_TYPE mapping", async () => {
    const enums = await loadEnums(ANALYSIS);
    const lineType = Object.entries(enums).find(([, table]) =>
      table["LT_NORMAL"] !== undefined && table["LT_CLIFF"] !== undefined,
    );
    expect(lineType).toBeDefined();
    const table = lineType![1];
    expect(table["LT_NORMAL"]).toBe(0);
    expect(table["LT_WALL"]).toBe(1);
    expect(table["LT_POTAL"]).toBe(2);
    expect(table["LT_HOLE"]).toBe(3);
    expect(table["LT_JUMP_UP_REL"]).toBe(4);
    expect(table["LT_JUMP_UP_ABS"]).toBe(5);
    expect(table["LT_BUNGEE"]).toBe(6);
    expect(table["LT_MONSTER_ROAD"]).toBe(7);
    expect(table["LT_UNIT_ROAD"]).toBe(8);
    expect(table["LT_OTHER_ROAD"]).toBe(9);
    expect(table["LT_CLIFF"]).toBe(10);
  });
});

describe("the line record conversion", () => {
  test("a missing field keeps the native default", () => {
    const line = lineFromJson({
      LINE_NUM: 3,
      START_POS: [0, 0, 0],
      END_POS: [10, 0, 0],
    });
    expect(line.lineNum).toBe(3);
    expect(line.lineType).toBe(0);
    expect(line.enable).toBe(true);
    expect(line.stopFactor).toBe(1);
    expect(line.canPass).toBe(true);
    expect(line.monsterAllowed).toBe(true);
    expect(line.underwaterBuoyancy).toBe(0.6);
    expect(line.underwaterResistance).toBe(0.8);
    expect(line.underwaterAnimSpeed).toBe(0.9);
    expect(line.underwaterVarianceOxygen).toBe(-1);
    expect(Number.isNaN(line.teleportLine)).toBe(true);
    expect(Number.isNaN(line.beforeLine)).toBe(true);
  });

  test("an underwater line switches the dust type", () => {
    const line = lineFromJson({
      LINE_NUM: 0,
      IS_UNDERWATER: true,
      START_POS: [0, 0, 0],
      END_POS: [10, 0, 0],
    });
    expect(line.dustType).toBe(1);
  });
});
