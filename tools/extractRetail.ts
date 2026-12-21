#!/usr/bin/env node
/**
 * Mines the client's own Lua scripts with the VM and writes the retail data the
 * recreation runs on.
 *
 *   node --experimental-strip-types tools/extractRetail.ts            # full dump
 *   node --experimental-strip-types tools/extractRetail.ts --players  # player classes only
 *   node --experimental-strip-types tools/extractRetail.ts --summary  # counts, no files
 *
 * Output (git-ignored, it is retail data): `out/data/retail.json`
 *   { enums, units: { <script>: { source, system, physic, component, motion, ai, states } } }
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { KomArchive } from '../src/kom/kom.ts';
import { decodeLua, parseLuaChunk, type LuaChunk } from '../src/kom/lua.ts';
import { LuaTable, luaToJS, runChunk, type LuaValue } from '../src/kom/luavm.ts';

const DATA = 'data';
const OUT = 'out/data/retail.json';
/** Enum modules the unit scripts reference by name. */
const ENUM_SCRIPTS = ['Enum.lua'];
/**
 * A playable class is a script that defines physics *and* a Z combo state
 * (`ESSI_COMBO_Z1`, `LESI_COMBO_Z1`, `AVSI_COMBO_Z1`, … — the prefix is the
 * class' own abbreviation).
 */
const isPlayerScript = (globals: Map<string, LuaValue>): boolean =>
  globals.has('INIT_PHYSIC') && [...globals.keys()].some((key) => key.endsWith('_COMBO_Z1'));

/** A state table is any table with animation/attack timing fields. */
const STATE_FIELDS = ['ANIM_NAME', 'PLAY_TYPE', 'ATTACK_TIME0', 'DAMAGE_DATA'];
const isStateTable = (value: LuaValue): boolean => {
  if (!(value instanceof LuaTable)) return false;
  const keys = [...value.hash.keys()].map(String);
  return STATE_FIELDS.some((field) => keys.includes(field));
};

const args = new Set(process.argv.slice(2));
const playersOnly = args.has('--players');
const summaryOnly = args.has('--summary');

async function load(archive: string, name: string): Promise<LuaChunk | null> {
  const kom = await KomArchive.openFile(join(DATA, archive));
  try {
    const entry = kom.find(name);
    if (!entry) return null;
    return parseLuaChunk(decodeLua(await kom.read(entry)).bytes);
  } finally {
    await kom.close();
  }
}

/** Enum tables (DAMAGE_TYPE, HIT_TYPE, X2_LAYER, …) so extracted data is numeric. */
const enums: Record<string, unknown> = {};
for (const archive of readdirSync(DATA).filter((n) => n.endsWith('.kom'))) {
  const kom = await KomArchive.openFile(join(DATA, archive));
  try {
    for (const name of ENUM_SCRIPTS) {
      if (!kom.find(name)) continue;
      const chunk = parseLuaChunk(decodeLua(await kom.read(name)).bytes);
      const { globals } = runChunk(chunk, { limit: 20_000_000 });
      for (const [key, value] of globals) {
        if (key === 'TRUE') enums.TRUE = 1;
        else if (key === 'FALSE') enums.FALSE = 0;
        else if (value instanceof LuaTable) enums[key] = luaToJS(value);
      }
      console.log(`enums  ${archive}:${name} · ${Object.keys(enums).length} tables`);
    }
  } finally {
    await kom.close();
  }
}

const enumGlobals: Record<string, LuaValue> = { TRUE: true, FALSE: false };
for (const [name, value] of Object.entries(enums)) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) continue;
  const table = new LuaTable(name);
  for (const [key, member] of Object.entries(value as Record<string, unknown>)) {
    table.set(key, typeof member === 'number' ? member : null);
  }
  enumGlobals[name] = table;
}

interface UnitRecord {
  source: string;
  player: boolean;
  comboTree?: unknown;
  system?: unknown;
  physic?: unknown;
  component?: unknown;
  motion?: unknown;
  ai?: unknown;
  states?: Record<string, unknown>;
}

const units: Record<string, UnitRecord> = {};
const stats = { scripts: 0, parsed: 0, ran: 0, failed: 0, players: 0, withPhysic: 0 };
const failures: string[] = [];

const INIT_KEYS = ['INIT_SYSTEM', 'INIT_PHYSIC', 'INIT_COMPONENT', 'INIT_MOTION', 'INIT_AI'];

for (const archive of readdirSync(DATA).filter((n) => n.endsWith('.kom'))) {
  const kom = await KomArchive.openFile(join(DATA, archive));
  try {
    for (const entry of kom.entries) {
      if (!entry.name.toLowerCase().endsWith('.lua') || entry.size > 2_000_000) continue;
      stats.scripts++;
      let chunk: LuaChunk;
      try {
        chunk = parseLuaChunk(decodeLua(await kom.read(entry)).bytes);
        stats.parsed++;
      } catch (error) {
        failures.push(`${entry.name}: parse ${(error as Error).message}`);
        continue;
      }
      const source = chunk.main.source;
      if (!/\\Npc\\|\\Major\\|\\World\\|\\Dungeon\\|SQUARE_UNIT|\\Eve\\/i.test(source)) continue;
      let globals: Map<string, LuaValue>;
      try {
        ({ globals } = runChunk(chunk, { globals: enumGlobals, limit: 20_000_000 }));
        stats.ran++;
      } catch (error) {
        stats.failed++;
        failures.push(`${entry.name}: run ${(error as Error).message}`);
        continue;
      }
      const player = isPlayerScript(globals);
      const physic = globals.get('INIT_PHYSIC');
      if (!physic && !player) continue;
      if (physic) stats.withPhysic++;
      if (player) stats.players++;
      if (playersOnly && !player) continue;

      const record: UnitRecord = { source, player };
      for (const key of INIT_KEYS) {
        const value = globals.get(key);
        if (value !== undefined) {
          const field = key.replace('INIT_', '').toLowerCase() as 'system';
          record[field] = luaToJS(value);
        }
      }
      if (player) {
        const states: Record<string, unknown> = {};
        for (const [key, value] of globals) {
          if (isStateTable(value)) states[key] = luaToJS(value);
        }
        record.states = states;
        // Combo input trees live in `ComboTree.lua`; note the path for follow-up.
        const tree = globals.get('INIT_COMBO_TREE');
        if (tree) record.comboTree = luaToJS(tree);
      }
      units[entry.name] = record;
    }
  } finally {
    await kom.close();
  }
}

const summary = {
  scripts: stats.scripts,
  parsed: stats.parsed,
  ran: stats.ran,
  failed: stats.failed,
  players: stats.players,
  units: Object.keys(units).length,
};
console.log(summary);
if (failures.length) console.log(`first failures:\n  ${failures.slice(0, 5).join('\n  ')}`);

const players = Object.entries(units).filter(([, unit]) => unit.player);
for (const [name, unit] of players) {
  const physic = unit.physic as Record<string, number> | undefined;
  console.log(
    `${name.padEnd(28)} ${String(unit.states ? Object.keys(unit.states).length : 0).padStart(3)} states  ` +
      `walk ${physic?.WALK_SPEED} run ${physic?.RUN_SPEED} jump ${physic?.JUMP_SPEED} ` +
      `g ${physic?.G_ACCEL} maxfall ${physic?.MAX_G_SPEED}`,
  );
}

if (!summaryOnly) {
  mkdirSync('out/data', { recursive: true });
  writeFileSync(OUT, JSON.stringify({ generatedFrom: 'data/*.kom', enums, units }, null, 1));
  console.log(`wrote ${OUT}`);
}
