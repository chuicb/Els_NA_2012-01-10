/**
 * Lua 5.1 payload support for the `.lua` files inside the archives.
 *
 * Recovered from the client itself: `sub_467CF0` (the script loader in
 * `data/x2.exe.c`) reads the file out of the KOM and hands it to
 * `sub_40FE30`, which XORs the buffer with a three-dword repeating key stored
 * on the stack:
 *
 *     v14 = 0xC6F8AA02; sub_40EF30(&v10, &v14);
 *     v14 = 642231260;  sub_40EF30(&v10, &v14);   // 0x2647ABDC
 *     v14 = 0x9800BBEF; sub_40EF30(&v10, &v14);
 *     ...
 *     v18 = *v13 ^ *((_DWORD *)v10 + v2);   // v2 cycles 0,1,2
 *
 * The result is plain Lua 5.1 bytecode (`1B 4C 75 61 51`), which is what the
 * `.xet`/`.tet` files already are in the clear. So the shipped scripts are not
 * obfuscated beyond that XOR; they can be decrypted, parsed, disassembled and
 * executed here.
 */
import { readFile } from 'node:fs/promises';

/** XOR keystream from `sub_40FE30`, one dword per position, cycling. */
export const LUA_XOR_KEY = [0xc6f8aa02, 0x2647abdc, 0x9800bbef] as const;

/** `1B 4C 75 61` = "\x1BLua" + a version byte. */
export const LUA_SIGNATURE = [0x1b, 0x4c, 0x75, 0x61] as const;

export const isLuaBytecode = (bytes: Uint8Array): boolean =>
  bytes.length > 12 &&
  bytes[0] === LUA_SIGNATURE[0] &&
  bytes[1] === LUA_SIGNATURE[1] &&
  bytes[2] === LUA_SIGNATURE[2] &&
  bytes[3] === LUA_SIGNATURE[3];

/** Applies the client's XOR keystream (it is its own inverse). */
export function xorLua(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    const key = LUA_XOR_KEY[(i >> 2) % 3];
    out[i] = bytes[i] ^ ((key >>> ((i & 3) * 8)) & 0xff);
  }
  return out;
}

/**
 * Decrypts a `.lua` payload if needed and returns bytecode. Files that are
 * already bytecode (or plain-text Lua, e.g. the `.tet` atlases) pass through.
 */
export function decodeLua(bytes: Uint8Array): { bytes: Uint8Array; encrypted: boolean; text: boolean } {
  if (isLuaBytecode(bytes)) return { bytes, encrypted: false, text: false };
  const plain = xorLua(bytes);
  if (isLuaBytecode(plain)) return { bytes: plain, encrypted: true, text: false };
  return { bytes, encrypted: false, text: true };
}

/* ------------------------------------------------------------------ */
/* Bytecode                                                            */
/* ------------------------------------------------------------------ */

export type LuaConstant =
  | { type: 'nil' }
  | { type: 'boolean'; value: boolean }
  | { type: 'number'; value: number }
  | { type: 'string'; value: string };

export interface LuaLocalVar {
  name: string;
  startPc: number;
  endPc: number;
}

export interface LuaProto {
  source: string;
  lineDefined: number;
  lastLineDefined: number;
  nups: number;
  numParams: number;
  isVararg: number;
  maxStack: number;
  code: number[];
  constants: LuaConstant[];
  protos: LuaProto[];
  lineInfo: number[];
  locVars: LuaLocalVar[];
  upvalueNames: string[];
}

export interface LuaChunk {
  version: number;
  format: number;
  littleEndian: boolean;
  intSize: number;
  sizeTSize: number;
  instructionSize: number;
  numberSize: number;
  integral: boolean;
  main: LuaProto;
}

class Reader {
  private readonly bytes: Uint8Array;
  private readonly little: boolean;
  private readonly view: DataView;
  pos: number;

  constructor(bytes: Uint8Array, little: boolean, pos = 0) {
    this.bytes = bytes;
    this.little = little;
    this.pos = pos;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  byte(): number {
    if (this.pos >= this.bytes.length) throw new Error('lua: unexpected end of chunk');
    return this.bytes[this.pos++];
  }

  int(size: number): number {
    if (this.pos + size > this.bytes.length) throw new Error('lua: unexpected end of chunk');
    let value = 0;
    for (let i = 0; i < size; i++) {
      const at = this.pos + (this.little ? size - 1 - i : i);
      value = value * 256 + this.bytes[at];
    }
    this.pos += size;
    return value;
  }

  uint(size: number): number {
    return this.int(size) >>> 0;
  }

  number(size: number): number {
    if (this.pos + size > this.bytes.length) throw new Error('lua: unexpected end of chunk');
    const value = size === 8 ? this.view.getFloat64(this.pos, this.little) : this.view.getFloat32(this.pos, this.little);
    this.pos += size;
    return value;
  }

  /** Lua string: size_t length (NUL included), then bytes. */
  string(sizeT: number): string {
    const length = this.int(sizeT);
    if (length === 0) return '';
    const slice = this.bytes.subarray(this.pos, this.pos + length - 1);
    this.pos += length;
    return new TextDecoder('latin1').decode(slice);
  }
}

/** Parses a full Lua 5.1 chunk (header + nested prototypes). */
export function parseLuaChunk(bytes: Uint8Array): LuaChunk {
  if (!isLuaBytecode(bytes)) throw new Error('lua: not a bytecode chunk');
  const version = bytes[4];
  if (version !== 0x51) throw new Error(`lua: unsupported version 0x${version.toString(16)} (only 5.1)`);
  const format = bytes[5];
  const littleEndian = bytes[6] !== 0;
  const intSize = bytes[7];
  const sizeTSize = bytes[8];
  const instructionSize = bytes[9];
  const numberSize = bytes[10];
  const integral = bytes[11] !== 0;

  const reader = new Reader(bytes, littleEndian, 12);
  const main = readProto(reader, '', littleEndian, {
    intSize,
    sizeTSize,
    instructionSize,
    numberSize,
  });
  return { version, format, littleEndian, intSize, sizeTSize, instructionSize, numberSize, integral, main };
}

interface Sizes {
  intSize: number;
  sizeTSize: number;
  instructionSize: number;
  numberSize: number;
}

function readProto(reader: Reader, parentSource: string, little: boolean, sizes: Sizes): LuaProto {
  const source = reader.string(sizes.sizeTSize) || parentSource;
  const lineDefined = reader.int(sizes.intSize);
  const lastLineDefined = reader.int(sizes.intSize);
  const nups = reader.byte();
  const numParams = reader.byte();
  const isVararg = reader.byte();
  const maxStack = reader.byte();

  const code: number[] = [];
  for (let n = reader.int(sizes.intSize); n > 0; n--) code.push(reader.uint(sizes.instructionSize));

  const constants: LuaConstant[] = [];
  for (let n = reader.int(sizes.intSize); n > 0; n--) {
    const type = reader.byte();
    switch (type) {
      case 0:
        constants.push({ type: 'nil' });
        break;
      case 1:
        constants.push({ type: 'boolean', value: reader.byte() !== 0 });
        break;
      case 3:
        constants.push({ type: 'number', value: reader.number(sizes.numberSize) });
        break;
      case 4:
        constants.push({ type: 'string', value: reader.string(sizes.sizeTSize) });
        break;
      default:
        throw new Error(`lua: unknown constant type ${type}`);
    }
  }

  const protos: LuaProto[] = [];
  for (let n = reader.int(sizes.intSize); n > 0; n--) protos.push(readProto(reader, source, little, sizes));

  const lineInfo: number[] = [];
  for (let n = reader.int(sizes.intSize); n > 0; n--) lineInfo.push(reader.int(sizes.intSize));

  const locVars: LuaLocalVar[] = [];
  for (let n = reader.int(sizes.intSize); n > 0; n--) {
    locVars.push({ name: reader.string(sizes.sizeTSize), startPc: reader.int(sizes.intSize), endPc: reader.int(sizes.intSize) });
  }

  const upvalueNames: string[] = [];
  for (let n = reader.int(sizes.intSize); n > 0; n--) upvalueNames.push(reader.string(sizes.sizeTSize));

  return {
    source,
    lineDefined,
    lastLineDefined,
    nups,
    numParams,
    isVararg,
    maxStack,
    code,
    constants,
    protos,
    lineInfo,
    locVars,
    upvalueNames,
  };
}

/* ------------------------------------------------------------------ */
/* Disassembly                                                         */
/* ------------------------------------------------------------------ */

const OPCODES = [
  'MOVE', 'LOADK', 'LOADBOOL', 'LOADNIL', 'GETUPVAL', 'GETGLOBAL', 'GETTABLE', 'SETGLOBAL',
  'SETUPVAL', 'SETTABLE', 'NEWTABLE', 'SELF', 'ADD', 'SUB', 'MUL', 'DIV',
  'MOD', 'POW', 'UNM', 'NOT', 'LEN', 'CONCAT', 'JMP', 'EQ',
  'LT', 'LE', 'TEST', 'TESTSET', 'CALL', 'TAILCALL', 'RETURN', 'FORLOOP',
  'FORPREP', 'TFORLOOP', 'SETLIST', 'CLOSE', 'CLOSURE', 'VARARG',
] as const;

export const opcodeName = (op: number): string => OPCODES[op] ?? `OP_${op}`;

const u32ToOpcode = (i: number): number => i & 0x3f;
const u32ToA = (i: number): number => (i >>> 6) & 0xff;
const u32ToC = (i: number): number => (i >>> 14) & 0x1ff;
const u32ToB = (i: number): number => (i >>> 23) & 0x1ff;
const u32ToBx = (i: number): number => (i >>> 14) & 0x3ffff;
const u32ToSBx = (i: number): number => u32ToBx(i) - 131071;

const constantText = (constant: LuaConstant | undefined): string => {
  if (!constant) return '?';
  switch (constant.type) {
    case 'nil':
      return 'nil';
    case 'boolean':
      return String(constant.value);
    case 'number':
      return Number.isInteger(constant.value) ? String(constant.value) : constant.value.toFixed(6).replace(/0+$/, '');
    case 'string':
      return JSON.stringify(constant.value);
  }
};

/**
 * Human-readable listing, one instruction per line. Registers and constants are
 * shown in Lua's own notation (`R2`, `K"name"`, `K3.5`) so a script can be read
 * the way the client would execute it.
 */
export function disassemble(proto: LuaProto, indent = ''): string[] {
  const lines: string[] = [];
  const k = (index: number): string => `K${constantText(proto.constants[index])}`;

  proto.code.forEach((instruction, pc) => {
    const op = u32ToOpcode(instruction);
    const a = u32ToA(instruction);
    const b = u32ToB(instruction);
    const c = u32ToC(instruction);
    const bx = u32ToBx(instruction);
    const sbx = u32ToSBx(instruction);
    const line = proto.lineInfo[pc] ?? proto.lineDefined;
    let text: string;
    switch (opcodeName(op)) {
      case 'MOVE': text = `R${a} = R${b}`; break;
      case 'LOADK': text = `R${a} = ${k(bx)}`; break;
      case 'LOADBOOL': text = `R${a} = ${b !== 0}${c ? '; pc++' : ''}`; break;
      case 'LOADNIL': text = `R${a}..R${a + b} = nil`; break;
      case 'GETUPVAL': text = `R${a} = U${b}`; break;
      case 'GETGLOBAL': text = `R${a} = ${k(bx)}`; break;
      case 'GETTABLE': text = `R${a} = R${b}[R${c}]`; break;
      case 'SETGLOBAL': text = `${k(bx)} = R${a}`; break;
      case 'SETUPVAL': text = `U${b} = R${a}`; break;
      case 'SETTABLE': text = `R${a}[R${b}] = R${c}`; break;
      case 'NEWTABLE': text = `R${a} = {} (${b}x${c})`; break;
      case 'SELF': text = `R${a + 1} = R${b}; R${a} = R${b}[${k(c)}]`; break;
      case 'ADD': case 'SUB': case 'MUL': case 'DIV': case 'MOD': case 'POW': {
        const arith = { ADD: '+', SUB: '-', MUL: '*', DIV: '/', MOD: '%', POW: '^' }[opcodeName(op) as 'ADD'];
        const rhs = b >= 0x100 ? k(c) : `R${c}`;
        text = `R${a} = R${b} ${arith} ${rhs}`;
        break;
      }
      case 'UNM': text = `R${a} = -R${b}`; break;
      case 'NOT': text = `R${a} = not R${b}`; break;
      case 'LEN': text = `R${a} = #R${b}`; break;
      case 'CONCAT': text = `R${a} = R${b} .. .. R${c}`; break;
      case 'JMP': text = `pc += ${sbx}`; break;
      case 'EQ': case 'LT': case 'LE': {
        const cmp = { EQ: '==', LT: '<', LE: '<=' }[opcodeName(op) as 'EQ'];
        const rhs = b >= 0x100 ? k(c) : `R${c}`;
        text = `if (R${b} ${cmp} ${rhs}) ~= ${a !== 0} then pc++`;
        break;
      }
      case 'TEST': text = `if R${a} == ${c !== 0} then pc++`; break;
      case 'TESTSET': text = `if R${b} == ${c !== 0} then R${a} = R${b} else pc++`; break;
      case 'CALL': text = `R${a} = R${a}(R${a + 1}..R${a + b - 1}) -> R${a}..R${a + c - 2}`; break;
      case 'TAILCALL': text = `return R${a}(...)`; break;
      case 'RETURN': text = `return R${a}..R${a + b - 2}`; break;
      case 'FORLOOP': text = `R${a} += R${a + 2}; if R${a} < R${a + 1} then pc += ${sbx}`; break;
      case 'FORPREP': text = `R${a} -= R${a + 2}; pc += ${sbx}`; break;
      case 'TFORLOOP': text = `if R${a + 1} ~= nil then R${a} = R${a + 1}; pc += ${c}`; break;
      case 'SETLIST': text = `R${a}[${c}*LFIELDS] = R${a + 1}..R${a + b - 1}`; break;
      case 'CLOSE': text = `close upvalues R${a}+`; break;
      case 'CLOSURE': text = `R${a} = closure(P${bx})`; break;
      case 'VARARG': text = `R${a}..R${a + b - 2} = ...`; break;
      default: text = `op${op}`;
    }
    const src = proto.source ? ` ${proto.source}:${line}` : '';
    lines.push(`${indent}${String(pc).padStart(4)} ${opcodeName(op).padEnd(9)} ${text.padEnd(46)}${src}`);
  });

  proto.protos.forEach((child, index) => {
    lines.push(`${indent}-- proto P${index} (${child.numParams} params, ${child.code.length} instrs) ${child.source}:${child.lineDefined}`);
    lines.push(...disassemble(child, `${indent}   `));
  });
  return lines;
}

/** Every string constant in the chunk, in constant-table order. */
export function luaStrings(proto: LuaProto, out: string[] = []): string[] {
  for (const constant of proto.constants) if (constant.type === 'string') out.push(constant.value);
  for (const child of proto.protos) luaStrings(child, out);
  return out;
}

/** Every numeric constant in the chunk (useful for layout / balance tables). */
export function luaNumbers(proto: LuaProto, out: number[] = []): number[] {
  for (const constant of proto.constants) if (constant.type === 'number') out.push(constant.value);
  for (const child of proto.protos) luaNumbers(child, out);
  return out;
}

/** Convenience: decrypt + parse a `.lua`/`.xet`/`.tet` payload. */
export function loadLuaPayload(bytes: Uint8Array): { chunk: LuaChunk | null; text: string | null; encrypted: boolean } {
  const decoded = decodeLua(bytes);
  if (decoded.text) return { chunk: null, text: new TextDecoder('utf-8').decode(decoded.bytes), encrypted: decoded.encrypted };
  return { chunk: parseLuaChunk(decoded.bytes), text: null, encrypted: decoded.encrypted };
}

/** Reads and parses a decrypted bytecode file from disk (used by the tool). */
export async function loadLuaFile(path: string): Promise<ReturnType<typeof loadLuaPayload>> {
  return loadLuaPayload(new Uint8Array(await readFile(path)));
}
