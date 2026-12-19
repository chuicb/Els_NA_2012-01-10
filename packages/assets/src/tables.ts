/**
 * Loading of the data-driven tables that were recovered from the shipped
 * Lua bytecode (see tools/extract_init_tables.py, tools/extract_linemaps.py
 * and tools/extract_enums.py).
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createLineData,
  deriveLineGeometry,
  applyLinePostProcess,
  LineMap,
  type LineData,
} from "@elsword/physics";
import type { RawInitPhysic, RawInitSystem } from "@elsword/physics";

/** The JSON shape of one extracted line-map script. */
interface RawLineMap {
  lines: Array<Record<string, unknown>>;
}

function asNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asBool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function asVec3(value: unknown): [number, number, number] | undefined {
  if (!Array.isArray(value) || value.length !== 3) return undefined;
  const out: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const v = value[i];
    if (typeof v !== "number") return undefined;
    out[i] = v;
  }
  return out;
}

/** Converts one extracted JSON line into the native line record. */
export function lineFromJson(raw: Record<string, unknown>): LineData {
  const line = createLineData();

  line.lineNum = asNumber(raw["LINE_NUM"], Number.NaN);
  line.lineType = asNumber(raw["LINE_TYPE"], 0);
  line.enable = asBool(raw["ENABLE"], true);
  line.dustType = asNumber(raw["DUST_TYPE"], 0);
  line.potalGroup = asNumber(raw["POTAL_GROUP"], Number.NaN);
  line.stopFactor = asNumber(raw["STOP_FACTOR"], 1.0);
  line.canDown = asBool(raw["CAN_DOWN"], true);
  line.beforeLine = asNumber(raw["BEFORE_LINE"], Number.NaN);
  line.nextLine = asNumber(raw["NEXT_LINE"], Number.NaN);
  line.lineSet = asNumber(raw["LINE_SET"], Number.NaN);
  line.speed = asNumber(raw["SPEED"], 0);
  line.jumpSpeedX = asNumber(raw["JUMP_SPEED_X"], 0);
  line.jumpSpeedY = asNumber(raw["JUMP_SPEED_Y"], 0);
  line.teleportLine = asNumber(raw["TELEPORT_LINE"], Number.NaN);
  line.enableWallJump = asBool(raw["ENABLE_WALL_JUMP"], false);
  line.monsterAllowed = asBool(raw["MONSTER_ALLOWED"], true);
  line.canPass = asBool(raw["CAN_PASS"], true);
  line.cliffHeight = asNumber(raw["CLIFF_HEIGHT"], 0);
  line.cameraIndex = asNumber(raw["CAMERA_INDEX"], Number.NaN);
  line.otherRoadUp = asBool(raw["OTHER_ROAD_UP"], false);
  line.triggerId = asNumber(raw["TRIGGER_ID"], Number.NaN);
  line.triggerOnLine = asBool(raw["TRIGGER_ON_LINE"], true);
  line.isUnderwater = asBool(raw["IS_UNDERWATER"], false);
  line.underwaterHeight = asNumber(raw["UNDERWATER_HEIGHT"], 0);
  line.underwaterBuoyancy = asNumber(raw["UNDERWATER_BUOYANCY"], 0.6);
  line.underwaterResistance = asNumber(raw["UNDERWATER_RESISTANCE"], 0.8);
  line.underwaterAnimSpeed = asNumber(raw["UNDERWATER_ANIMSPEED"], 0.9);
  line.underwaterVarianceOxygen = asNumber(raw["UNDERWATER_VARIANCEOXYEN"], -1.0);
  line.unitColorR = asNumber(raw["UNIT_COLOR_R"], 0);
  line.unitColorG = asNumber(raw["UNIT_COLOR_G"], 0);
  line.unitColorB = asNumber(raw["UNIT_COLOR_B"], 0);
  line.forceChangeColor = asBool(raw["FORCE_CHANGE_COLOR"], false);
  line.tempLineMap = asBool(raw["TEMP_LINE_MAP"], false);
  line.lineDepth = asNumber(raw["LINE_DEPTH"], 0);
  if (typeof raw["FOOT_DUST_NAME"] === "string") {
    line.footDustName = raw["FOOT_DUST_NAME"];
  }

  const start = asVec3(raw["START_POS"]);
  const end = asVec3(raw["END_POS"]);
  if (start) line.startPos = start;
  if (end) line.endPos = end;

  applyLinePostProcess(line);
  deriveLineGeometry(line);
  return line;
}

/** Builds a `LineMap` from an extracted JSON document. */
export function lineMapFromJson(raw: RawLineMap): LineMap {
  const map = new LineMap();
  for (const entry of raw.lines) {
    map.add(lineFromJson(entry));
  }
  map.linkLines();
  return map;
}

/** Reads one extracted line-map document. */
export async function loadLineMap(
  root: string,
  archive: string,
  script: string,
): Promise<LineMap> {
  const path = join(root, "linemaps", archive, `${script}.json`);
  const text = await readFile(path, "utf8");
  return lineMapFromJson(JSON.parse(text) as RawLineMap);
}

/** The index of every extracted line-map script. */
export interface LineMapIndexEntry {
  archive: string;
  script: string;
  lines: number;
  other_calls: number;
}

export async function loadLineMapIndex(root: string): Promise<LineMapIndexEntry[]> {
  const text = await readFile(join(root, "linemaps.json"), "utf8");
  return JSON.parse(text) as LineMapIndexEntry[];
}

/** The `INIT_PHYSIC` profiles, keyed by `<archive>/<script>`. */
export type InitPhysicTable = Record<string, RawInitPhysic>;

export async function loadInitPhysic(root: string): Promise<InitPhysicTable> {
  const text = await readFile(join(root, "init_physic.json"), "utf8");
  return JSON.parse(text) as InitPhysicTable;
}

/** The `INIT_SYSTEM` profiles, keyed by `<archive>/<script>`. */
export type InitSystemTable = Record<string, RawInitSystem>;

export async function loadInitSystem(root: string): Promise<InitSystemTable> {
  const text = await readFile(join(root, "init_system.json"), "utf8");
  return JSON.parse(text) as InitSystemTable;
}

/** The global enumeration tables (LINE_TYPE, LINE_DUST_TYPE, …). */
export type EnumTables = Record<string, Record<string, number>>;

export async function loadEnums(root: string): Promise<EnumTables> {
  const text = await readFile(join(root, "enums.json"), "utf8");
  return JSON.parse(text) as EnumTables;
}
