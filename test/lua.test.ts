/**
 * Lua layer tests: the XOR keystream recovered from `sub_40FE30`, the 5.1
 * bytecode parser, the disassembler, and the VM running the client's own
 * character script.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { KomArchive } from '../src/kom/kom.ts';
import {
  LUA_XOR_KEY,
  decodeLua,
  disassemble,
  isLuaBytecode,
  luaNumbers,
  luaStrings,
  parseLuaChunk,
  xorLua,
} from '../src/kom/lua.ts';
import { LuaTable, luaToJS, runChunk } from '../src/kom/luavm.ts';
import { CLIENT_PHYSICS, GRAVITY, pxPerFrame } from '../src/engine/unit.ts';

const load = async (archive: string, name: string) => {
  const kom = await KomArchive.openFile(`data/${archive}`);
  try {
    return await kom.read(name);
  } finally {
    await kom.close();
  }
};

test('the keystream is the client\'s three dwords, applied per dword', () => {
  const src = new Uint8Array(12);
  const keyBytes = (index: number, byte: number): number => (LUA_XOR_KEY[index] >>> (byte * 8)) & 0xff;
  for (let i = 0; i < 4; i++) src[i] = keyBytes(0, i) ^ 0x11;
  for (let i = 0; i < 4; i++) src[4 + i] = keyBytes(1, i) ^ 0x22;
  for (let i = 0; i < 4; i++) src[8 + i] = keyBytes(2, i) ^ 0x33;
  const plain = xorLua(src);
  assert.deepEqual([...plain], new Array(12).fill(0).map((_, i) => (i < 4 ? 0x11 : i < 8 ? 0x22 : 0x33)));
  assert.deepEqual([...xorLua(plain)], [...src], 'the keystream is its own inverse');
  assert.deepEqual([...LUA_XOR_KEY.map((v) => v >>> 0)], [0xc6f8aa02, 0x2647abdc, 0x9800bbef]);
});

test('a shipped .lua payload decrypts to Lua 5.1 bytecode', async () => {
  const raw = await load('data036.kom', 'Elsword_SwordMan.lua');
  assert.equal(isLuaBytecode(raw), false, 'on disk it is still encrypted');
  const decoded = decodeLua(raw);
  assert.equal(decoded.encrypted, true);
  assert.deepEqual([...decoded.bytes.slice(0, 5)], [0x1b, 0x4c, 0x75, 0x61, 0x51]);
});

test('the bytecode parser reads the header, prototype and source path', async () => {
  const chunk = parseLuaChunk(decodeLua(await load('data036.kom', 'Elsword_SwordMan.lua')).bytes);
  assert.equal(chunk.version, 0x51);
  assert.equal(chunk.intSize, 4);
  assert.equal(chunk.numberSize, 8);
  assert.match(chunk.main.source, /Elsword_SwordMan\.lua$/);
  assert.ok(chunk.main.code.length > 1000, `expected a long script, got ${chunk.main.code.length} instructions`);
  assert.equal(chunk.main.code.length, chunk.main.lineInfo.length);
});

test('the disassembler decodes the first instruction of a real script', async () => {
  const chunk = parseLuaChunk(decodeLua(await load('data036.kom', 'Elsword_SwordMan.lua')).bytes);
  const listing = disassemble(chunk.main);
  assert.equal(listing.length >= chunk.main.code.length, true);
  assert.match(listing[0], /NEWTABLE/);
  assert.ok(listing.some((line) => line.includes('INIT_PHYSIC')));
});

test('string and number constant pools are recoverable', async () => {
  const chunk = parseLuaChunk(decodeLua(await load('data036.kom', 'Elsword_SwordMan.lua')).bytes);
  const strings = luaStrings(chunk.main);
  assert.ok(strings.includes('INIT_PHYSIC'));
  assert.ok(strings.includes('Motion_Elsword_Common.x'));
  assert.ok(luaNumbers(chunk.main).includes(740), 'RUN_SPEED lives in the number pool');
});

test('the VM executes the client script and yields its real physics', async () => {
  const chunk = parseLuaChunk(decodeLua(await load('data036.kom', 'Elsword_SwordMan.lua')).bytes);
  const { globals, instructions } = runChunk(chunk, { limit: 20_000_000 });
  assert.ok(instructions > 1000);
  const physic = luaToJS(globals.get('INIT_PHYSIC') ?? null) as Record<string, number>;
  assert.deepEqual(physic, {
    RELOAD_ACCEL: 2000,
    G_ACCEL: 4000,
    MAX_G_SPEED: -2000,
    WALK_SPEED: 500,
    RUN_SPEED: 740,
    JUMP_SPEED: 1500,
    DASH_JUMP_SPEED: 2300,
  });
  const system = luaToJS(globals.get('INIT_SYSTEM') ?? null) as Record<string, unknown>;
  assert.equal(system.UNIT_HEIGHT, 150);
  assert.equal(system.UNIT_WIDTH, 70);
  const combo = luaToJS(globals.get('ESSI_COMBO_Z1') ?? null) as Record<string, unknown>;
  assert.equal(combo.ANIM_NAME, 'ComboZ1');
  assert.deepEqual(combo.ATTACK_TIME0, [0.1, 0.2], 'the real hit window of the first Z');
  const damage = combo.DAMAGE_DATA as Record<string, unknown>;
  assert.deepEqual(damage.DAMAGE, { PHYSIC: 1 });
});

test('unit scripts of other classes reuse the same physics block', async () => {
  const chunk = parseLuaChunk(decodeLua(await load('data036.kom', 'Lire_ElvenRanger.lua')).bytes);
  const { globals } = runChunk(chunk, { limit: 20_000_000 });
  const physic = luaToJS(globals.get('INIT_PHYSIC') ?? null) as Record<string, number>;
  assert.equal(physic.RUN_SPEED, 725);
  assert.equal(physic.JUMP_SPEED, 1500);
});

test('the recreation derives its physics from those numbers', () => {
  assert.equal(CLIENT_PHYSICS.RUN_SPEED.elsword, 740);
  assert.ok(Math.abs(pxPerFrame(740) - 6.166666) < 1e-4, 'run speed at the 0.5 px/unit scale');
  assert.ok(Math.abs(pxPerFrame(1500) - 12.5) < 1e-9, 'jump velocity');
  assert.ok(Math.abs(GRAVITY - 4000 * 0.5 / 3600) < 1e-9, 'gravity');
});

test('luaToJS turns array-like and keyed tables into JSON shapes', () => {
  const array = new LuaTable();
  array.set(1, 'a');
  array.set(2, 'b');
  assert.deepEqual(luaToJS(array), ['a', 'b']);

  const keyed = new LuaTable();
  keyed.set('X', 1);
  keyed.set('Y', false);
  assert.deepEqual(luaToJS(keyed), { X: 1, Y: false });

  const nested = new LuaTable();
  nested.set(1, keyed);
  assert.deepEqual(luaToJS(nested), [{ X: 1, Y: false }]);
});

test('unbound engine APIs are recorded instead of crashing the script', async () => {
  // ruben_village.lua drives g_pWorld:CreateObjectMesh(...) — the village's 76
  // meshes. Those APIs do not exist here, so the VM has to keep going and log them.
  const chunk = parseLuaChunk(decodeLua(await load('data040.kom', 'ruben_village.lua')).bytes);
  const calls: { name: string; args: unknown[] }[] = [];
  runChunk(chunk, { onCall: (name, args) => calls.push({ name, args: args.map(luaToJS) }) });
  assert.ok(calls.length > 100, `expected a busy script, logged ${calls.length} calls`);
  assert.ok(calls.some((call) => call.name.includes('CreateObjectMesh')));
  assert.ok(calls.some((call) => call.args.some((arg) => typeof arg === 'string' && arg.endsWith('.Y'))), 'mesh file names are captured');
  const bgm = calls.find((call) => call.name.includes('AddEffectBGM_LUA'));
  assert.ok(bgm && bgm.args.some((arg) => String(arg).endsWith('.ogg')), 'positional ambient sound is captured');
});
