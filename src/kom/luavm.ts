/**
 * A small Lua 5.1 bytecode virtual machine.
 *
 * The client's scripts are plain data: `INIT_SYSTEM = { ... }`,
 * `INIT_PHYSIC = { WALK_SPEED = 3.2, ... }`, `INIT_STATE = { ... }`, with a few
 * closures for state logic. Running them gives the recreation the *original*
 * numbers instead of hand-tuned approximations, so this VM only has to cover
 * the 5.1 instruction set plus enough of the standard library to let a data
 * script execute.
 *
 * Deliberate limits: no metatables, no coroutines, no GC. Unknown globals turn
 * into symbolic references (`<X2_LAYER>`) rather than errors, so an incomplete
 * host environment still yields readable data.
 */

export class LuaTable {
  readonly hash = new Map<unknown, LuaValue>();
  readonly name: string | undefined;

  constructor(name?: string) {
    this.name = name;
  }

  get(key: LuaValue): LuaValue {
    if (typeof key === 'number') key = normalizeKey(key);
    return this.hash.get(key) ?? null;
  }

  set(key: LuaValue, value: LuaValue): void {
    if (typeof key === 'number') key = normalizeKey(key);
    this.hash.set(key, value);
  }

  /** 1..n array part length, as `#` would report it. */
  get length(): number {
    let n = 0;
    while (this.hash.has(n + 1)) n++;
    return n;
  }
}

const normalizeKey = (n: number): number => (Number.isInteger(n) ? n : n);

export class LuaFunction {
  readonly proto: import('./lua.ts').LuaProto;
  readonly upvalues: Cell[];
  readonly name: string | undefined;

  constructor(proto: import('./lua.ts').LuaProto, upvalues: Cell[] = [], name?: string) {
    this.proto = proto;
    this.upvalues = upvalues;
    this.name = name;
  }
}

export class HostFunction {
  readonly name: string;
  readonly call: (args: LuaValue[]) => LuaValue | LuaValue[];

  constructor(name: string, call: (args: LuaValue[]) => LuaValue | LuaValue[]) {
    this.name = name;
    this.call = call;
  }
}

export class UnknownGlobal {
  readonly name: string;

  constructor(name: string) {
    this.name = name;
  }
}

export interface Cell {
  value: LuaValue;
}

export type LuaValue = number | string | boolean | null | LuaTable | LuaFunction | HostFunction | UnknownGlobal;

const isTable = (v: LuaValue): v is LuaTable => v instanceof LuaTable;
const isFunction = (v: LuaValue): v is LuaFunction | HostFunction =>
  v instanceof LuaFunction || v instanceof HostFunction;

const truthy = (v: LuaValue): boolean => v !== null && v !== false;

const toNumber = (v: LuaValue): number => {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const n = Number(v);
    if (!Number.isNaN(n)) return n;
    throw new Error(`lua: attempt to perform arithmetic on a string value (${JSON.stringify(v)})`);
  }
  if (typeof v === 'boolean') throw new Error('lua: attempt to perform arithmetic on a boolean value');
  throw new Error('lua: attempt to perform arithmetic on a non-number value');
};

const toLuaString = (v: LuaValue): string => {
  if (v === null) return 'nil';
  if (typeof v === 'string') return v;
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v);
  if (typeof v === 'boolean') return String(v);
  if (v instanceof UnknownGlobal) return v.name;
  if (v instanceof LuaTable) return `table: ${v.name ?? '0x0'}`;
  return 'function: 0x0';
};

export interface VmOptions {
  /** Called for every global assignment (`INIT_PHYSIC = ...`). */
  onGlobal?: (name: string, value: LuaValue) => void;
  /** Extra host functions/values available to the script. */
  globals?: Record<string, LuaValue | HostFunction>;
  /** Hard instruction budget, guards against runaway scripts. */
  limit?: number;
  /** Records calls into unbound engine APIs (`g_pWorld:AddLayer(...)`). */
  onCall?: (name: string, args: LuaValue[]) => void;
}

interface Frame {
  proto: import('./lua.ts').LuaProto;
  regs: LuaValue[];
  pc: number;
  varargs: LuaValue[];
  top: number;
  upvalues: Cell[];
}

export interface VmResult {
  globals: Map<string, LuaValue>;
  instructions: number;
  unknownGlobals: string[];
}

/** Executes a chunk and returns the globals it defined. */
export function runChunk(chunk: import('./lua.ts').LuaChunk, options: VmOptions = {}): VmResult {
  const globals = new Map<string, LuaValue>();
  const unknown = new Set<string>();
  const limit = options.limit ?? 5_000_000;
  let executed = 0;

  for (const [name, value] of Object.entries(options.globals ?? {})) globals.set(name, value);

  const getGlobal = (name: string): LuaValue => {
    if (globals.has(name)) return globals.get(name)!;
    const placeholder = new UnknownGlobal(name);
    unknown.add(name);
    globals.set(name, placeholder);
    return placeholder;
  };

  const setGlobal = (name: string, value: LuaValue): void => {
    globals.set(name, value);
    options.onGlobal?.(name, value);
  };

  const call = (fn: LuaValue, args: LuaValue[], returnHint: number): LuaValue[] => {
    if (fn instanceof HostFunction) {
      const result = fn.call(args);
      return Array.isArray(result) ? result : [result];
    }
    if (fn instanceof LuaFunction) {
      return execute(fn.proto, args, fn.upvalues, returnHint);
    }
    if (fn instanceof UnknownGlobal) {
      // Unbound engine callback: record the call, then behave as a no-op that
      // returns a symbol so the script keeps running.
      options.onCall?.(fn.name, args);
      return [new UnknownGlobal(`${fn.name}()`)];
    }
    if (fn === null || !isFunction(fn)) {
      // Calling an unbound engine hook (`INIT_...` style scripts do this) is a
      // no-op here rather than an error: the point is to read the data.
      return [null];
    }
    throw new Error('lua: unreachable call target');
  };

  function execute(
    proto: import('./lua.ts').LuaProto,
    args: LuaValue[],
    upvalues: Cell[],
    returnHint: number,
  ): LuaValue[] {
    const frame: Frame = {
      proto,
      regs: new Array<LuaValue>(Math.max(proto.maxStack, 8)).fill(null),
      pc: 0,
      varargs: proto.isVararg ? args.slice(proto.numParams) : [],
      top: proto.numParams,
      upvalues,
    };
    for (let i = 0; i < proto.numParams; i++) frame.regs[i] = args[i] ?? null;

    const code = proto.code;
    const constants = proto.constants;
    const reg = frame.regs;

    /** Materialises R[a..a+c-1] for a call, honouring the `top` convention. */
    const frameArgs = (a: number, b: number): LuaValue[] => {
      const count = b === 0 ? Math.max(0, frame.top - a - 1) : b - 1;
      const out: LuaValue[] = [];
      for (let i = 0; i < count; i++) out.push(reg[a + 1 + i] ?? null);
      return out;
    };

    for (;;) {
      if (++executed > limit) throw new Error('lua: instruction budget exhausted');
      const instruction = code[frame.pc++];
      if (instruction === undefined) throw new Error('lua: ran past end of code');
      const op = instruction & 0x3f;
      const a = (instruction >>> 6) & 0xff;
      const c = (instruction >>> 14) & 0x1ff;
      const b = (instruction >>> 23) & 0x1ff;
      const bx = (instruction >>> 14) & 0x3ffff;
      const sbx = bx - 131071;
      const rk = (index: number): LuaValue => {
        if (index >= 0x100) {
          const constant = constants[index - 0x100];
          if (!constant) return null;
          switch (constant.type) {
            case 'nil': return null;
            case 'boolean': return constant.value;
            case 'number': return constant.value;
            case 'string': return constant.value;
          }
        }
        return reg[index] ?? null;
      };

      switch (op) {
        case 0: reg[a] = reg[b] ?? null; break; // MOVE
        case 1: { // LOADK
          const constant = constants[bx];
          reg[a] =
            !constant ? null
              : constant.type === 'number' || constant.type === 'string' || constant.type === 'boolean'
                ? constant.value
                : null;
          break;
        }
        case 2: reg[a] = b !== 0; if (c !== 0) frame.pc++; break; // LOADBOOL
        case 3: for (let i = 0; i <= b; i++) reg[a + i] = null; break; // LOADNIL
        case 4: reg[a] = upvalues[b]?.value ?? null; break; // GETUPVAL
        case 5: reg[a] = getGlobal(toLuaString(constants[bx]?.type === 'string' ? (constants[bx] as { value: string }).value : '')); break; // GETGLOBAL
        case 6: { // GETTABLE
          const table = reg[b] ?? null;
          const key = rk(c);
          reg[a] = isTable(table) ? table.get(key) : table instanceof UnknownGlobal ? new UnknownGlobal(`${table.name}.${toLuaString(key)}`) : null;
          break;
        }
        case 7: { // SETGLOBAL
          const constant = constants[bx];
          setGlobal(toLuaString(constant?.type === 'string' ? (constant as { value: string }).value : ''), reg[a] ?? null);
          break;
        }
        case 8: if (upvalues[b]) upvalues[b].value = reg[a] ?? null; break; // SETUPVAL
        case 9: { // SETTABLE
          const table = reg[a] ?? null;
          const key = rk(b);
          const value = rk(c);
          if (isTable(table)) table.set(key, value);
          break;
        }
        case 10: reg[a] = new LuaTable(); break; // NEWTABLE
        case 11: { // SELF
          const table = reg[b] ?? null;
          const key = rk(c);
          reg[a + 1] = table;
          reg[a] = isTable(table)
            ? table.get(key)
            : table instanceof UnknownGlobal
              ? new UnknownGlobal(`${table.name}:${toLuaString(key)}`)
              : null;
          break;
        }
        case 12: case 13: case 14: case 15: case 16: case 17: { // ADD..POW
          const lhs = toNumber(rk(b));
          const rhs = toNumber(rk(c));
          reg[a] =
            op === 12 ? lhs + rhs
              : op === 13 ? lhs - rhs
                : op === 14 ? lhs * rhs
                  : op === 15 ? lhs / rhs
                    : op === 16 ? lhs % rhs
                      : lhs ** rhs;
          break;
        }
        case 18: reg[a] = -toNumber(reg[b] ?? null); break; // UNM
        case 19: reg[a] = !truthy(reg[b] ?? null); break; // NOT
        case 20: { // LEN
          const value = reg[b] ?? null;
          reg[a] = isTable(value) ? value.length : typeof value === 'string' ? value.length : 0;
          break;
        }
        case 21: { // CONCAT
          let text = '';
          for (let i = b; i <= c; i++) text += toLuaString(reg[i] ?? null);
          reg[a] = text;
          break;
        }
        case 22: frame.pc += sbx; break; // JMP
        case 23: case 24: case 25: { // EQ / LT / LE
          const lhs = rk(b);
          const rhs = rk(c);
          const equal =
            op === 23
              ? lhs === rhs || (typeof lhs === 'number' && typeof rhs === 'number' && lhs === rhs)
              : op === 24
                ? (typeof lhs === 'number' && typeof rhs === 'number' ? lhs < rhs : toLuaString(lhs) < toLuaString(rhs))
                : (typeof lhs === 'number' && typeof rhs === 'number' ? lhs <= rhs : toLuaString(lhs) <= toLuaString(rhs));
          if (equal !== (a !== 0)) frame.pc++;
          break;
        }
        case 26: if (truthy(reg[a] ?? null) !== (c !== 0)) frame.pc++; break; // TEST
        case 27: { // TESTSET
          const value = reg[b] ?? null;
          if (truthy(value) === (c !== 0)) reg[a] = value;
          else frame.pc++;
          break;
        }
        case 28: { // CALL
          const fn = reg[a] ?? null;
          const results = call(fn, frameArgs(a, b), c - 1);
          if (c === 0) {
            for (let i = 0; i < results.length; i++) reg[a + i] = results[i] ?? null;
            frame.top = a + results.length;
          } else {
            for (let i = 0; i < c - 1; i++) reg[a + i] = results[i] ?? null;
          }
          break;
        }
        case 29: { // TAILCALL
          return call(reg[a] ?? null, frameArgs(a, b), returnHint);
        }
        case 30: { // RETURN
          const count = b === 0 ? Math.max(0, frame.top - a) : b - 1;
          const out: LuaValue[] = [];
          for (let i = 0; i < count; i++) out.push(reg[a + i] ?? null);
          return out;
        }
        case 31: { // FORLOOP
          const step = toNumber(reg[a + 2] ?? 1);
          const index = toNumber(reg[a] ?? 0) + step;
          reg[a] = index;
          if (step > 0 ? index <= toNumber(reg[a + 1] ?? 0) : index >= toNumber(reg[a + 1] ?? 0)) {
            frame.pc += sbx;
            reg[a + 3] = index;
          }
          break;
        }
        case 32: { // FORPREP
          reg[a] = toNumber(reg[a] ?? 0) - toNumber(reg[a + 2] ?? 1);
          frame.pc += sbx;
          break;
        }
        case 33: { // TFORLOOP
          const iterator = reg[a] ?? null;
          const state = reg[a + 1] ?? null;
          const control = reg[a + 2] ?? null;
          const results = call(iterator, [state, control], c);
          for (let i = 0; i < c; i++) reg[a + 3 + i] = results[i] ?? null;
          if ((reg[a + 3] ?? null) !== null) {
            reg[a + 2] = reg[a + 3] ?? null;
            frame.pc += c;
          }
          break;
        }
        case 34: { // SETLIST
          const table = reg[a] ?? null;
          if (isTable(table)) {
            const count = b === 0 ? Math.max(0, frame.top - a - 1) : b;
            for (let i = 1; i <= count; i++) table.set((c - 1) * 50 + i, reg[a + i] ?? null);
          }
          break;
        }
        case 35: break; // CLOSE (no upvalue closing needed here)
        case 36: { // CLOSURE
          const childProto = proto.protos[bx];
          if (!childProto) throw new Error(`lua: missing prototype ${bx}`);
          const captured: Cell[] = [];
          for (let i = 0; i < childProto.nups; i++) {
            const bind = code[frame.pc++];
            const bindOp = (bind ?? 0) & 0x3f;
            const bindB = ((bind ?? 0) >>> 23) & 0x1ff;
            if (bindOp === 0) captured.push({ value: reg[bindB] ?? null }); // MOVE
            else if (bindOp === 4) captured.push(upvalues[bindB] ?? { value: null }); // GETUPVAL
            else throw new Error(`lua: unexpected upvalue binding op ${bindOp}`);
          }
          reg[a] = new LuaFunction(childProto, captured);
          break;
        }
        case 37: { // VARARG
          const wanted = b === 0 ? frame.varargs.length : b - 1;
          for (let i = 0; i < wanted; i++) reg[a + i] = frame.varargs[i] ?? null;
          if (b === 0) frame.top = a + wanted;
          break;
        }
        default:
          throw new Error(`lua: unimplemented opcode ${op}`);
      }
    }
  }

  const main = new LuaFunction(chunk.main, []);
  execute(chunk.main, [], [], 0);
  void main;
  return { globals, instructions: executed, unknownGlobals: [...unknown].sort() };
}

/** Converts the VM's tables into plain JSON-friendly values. */
export function luaToJS(value: LuaValue): unknown {
  if (value instanceof UnknownGlobal) return `<${value.name}>`;
  if (value instanceof LuaTable) {
    const keys = [...value.hash.keys()];
    const numeric = keys.filter((k): k is number => typeof k === 'number');
    const others = keys.filter((k) => typeof k !== 'number');
    const isArray = others.length === 0 && numeric.length > 0 && Math.max(...numeric) === numeric.length;
    if (isArray) {
      const out: unknown[] = [];
      for (let i = 1; i <= numeric.length; i++) out.push(luaToJS(value.get(i)));
      return out;
    }
    const out: Record<string, unknown> = {};
    for (const key of keys) out[String(key)] = luaToJS(value.get(key as LuaValue));
    return out;
  }
  if (value instanceof LuaFunction) return `<function ${value.name ?? value.proto.source}>`;
  if (value instanceof HostFunction) return `<host ${value.name}>`;
  return value;
}
