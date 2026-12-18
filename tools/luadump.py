#!/usr/bin/env python3
"""Lua 5.1 bytecode reader / disassembler for Elsword's data scripts.

The client ships its data scripts as *stripped* Lua 5.1 bytecode (encrypted
with the KOG keystream, see tools/kog_decrypt.py).  The chunk layout was
recovered from the client's own loader and verified byte-exactly against all
3007 shipped scripts (see tools/luaprobe.py):

    0x00  12 bytes  header:  1B 4C 75 61 51 00 01 04 04 04 08 00
           ("\x1bLua", version 0x51, format 0x00, sizeof(int)=4,
            sizeof(size_t)=4, sizeof(Instruction)=4, sizeof(lua_Number)=8)
           -- LUAC_INT / LUAC_NUM are not present in this dump.
    proto:
           string   source          (size_t len + bytes, len includes the NUL)
           int32    linedefined
           int32    lastlinedefined
           uint8    nups
           uint8    numparams
           uint8    is_vararg
           uint8    maxstacksize
           int32    ncode,  then ncode instructions (4 bytes each)
           int32    nconst, then typed constants
                         0 = nil, 1 = boolean (1 byte), 3 = number (double),
                         4 = string (size_t len + bytes, len includes the NUL)
           int32    nprotos, then that many nested prototypes
           int32    nlineinfo, then that many int32
           int32    nlocvars, then (string, int32 startpc, int32 endpc)
           int32    nupvalues, then that many strings   (count == nups)

The chunk ends immediately after the root prototype's upvalue section; there
is no trailing checksum.

Instructions are 4 bytes: opcode (6 bits) | A (8) | C (9) | B (9).
"""
from __future__ import annotations

import struct
import sys

HEADER = b"\x1bLua\x51\x00\x01\x04\x04\x04\x08\x00"
RK = 0x100  # bit 8 of a B/C operand selects the constant table

OPCODES = [
    "MOVE", "LOADK", "LOADBOOL", "LOADNIL", "GETUPVAL", "GETGLOBAL", "GETTABLE",
    "SETGLOBAL", "SETUPVAL", "SETTABLE", "NEWTABLE", "SELF", "ADD", "SUB", "MUL",
    "DIV", "MOD", "POW", "UNM", "NOT", "LEN", "CONCAT", "JMP", "EQ", "LT", "LE",
    "TEST", "TESTSET", "CALL", "TAILCALL", "RETURN", "FORLOOP", "FORPREP",
    "TFORLOOP", "SETLIST", "CLOSE", "CLOSURE", "VARARG",
]


class Reader:
    def __init__(self, data: bytes, pos: int = 0):
        self.d = data
        self.p = pos

    def u8(self) -> int:
        v = self.d[self.p]
        self.p += 1
        return v

    def i32(self) -> int:
        v = struct.unpack_from("<i", self.d, self.p)[0]
        self.p += 4
        return v

    def u32(self) -> int:
        v = struct.unpack_from("<I", self.d, self.p)[0]
        self.p += 4
        return v

    def f64(self) -> float:
        v = struct.unpack_from("<d", self.d, self.p)[0]
        self.p += 8
        return v

    def string(self) -> str:
        n = self.u32()
        if n == 0:
            return ""
        raw = self.d[self.p:self.p + n]
        self.p += n
        return raw.rstrip(b"\x00").decode("latin-1")


class Proto:
    def __init__(self):
        self.source = ""
        self.linedefined = 0
        self.lastlinedefined = 0
        self.nups = 0
        self.numparams = 0
        self.is_vararg = 0
        self.maxstacksize = 0
        self.code: list[int] = []
        self.constants: list = []
        self.protos: list["Proto"] = []
        self.upvalue_names: list[str] = []
        self.lineinfo: list[int] = []
        self.locvars: list[tuple[str, int, int]] = []
        self.trailer = 0

    def const(self, idx: int):
        return self.constants[idx] if 0 <= idx < len(self.constants) else None


def read_proto(r: Reader) -> Proto:
    p = Proto()
    p.source = r.string()
    p.linedefined = r.i32()
    p.lastlinedefined = r.i32()
    p.nups = r.u8()
    p.numparams = r.u8()
    p.is_vararg = r.u8()
    p.maxstacksize = r.u8()
    n = r.u32()
    p.code = [r.i32() for _ in range(n)]
    n = r.u32()
    for _ in range(n):
        t = r.u8()
        if t == 0:
            p.constants.append(None)
        elif t == 1:
            p.constants.append(bool(r.u8()))
        elif t == 3:
            p.constants.append(r.f64())
        elif t == 4:
            p.constants.append(r.string())
        else:
            raise ValueError(f"unknown constant type {t}")
    n = r.u32()
    p.protos = [read_proto(r) for _ in range(n)]
    n = r.u32()
    p.lineinfo = [r.i32() for _ in range(n)]
    n = r.u32()
    p.locvars = [(r.string(), r.i32(), r.i32()) for _ in range(n)]
    n = r.u32()
    p.upvalue_names = [r.string() for _ in range(n)]
    p.trailer = n
    return p


def load_chunk(data: bytes) -> Proto:
    if not data.startswith(HEADER):
        raise ValueError("not an Elsword Lua 5.1 chunk")
    r = Reader(data, len(HEADER))
    return read_proto(r)


def fmt_const(v) -> str:
    if v is None:
        return "nil"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, float):
        if v == int(v) and abs(v) < 1e15:
            return f"{int(v)}.0"
        return repr(v)
    s = str(v)
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n") + '"'


def rk(proto: Proto, v: int) -> str:
    if v & RK:
        return fmt_const(proto.const(v & 0xFF))
    return f"R{v}"


def disasm(proto: Proto, out, indent: str = "") -> None:
    out.append(f"{indent}-- proto ld={proto.linedefined}..{proto.lastlinedefined} "
               f"params={proto.numparams} vararg={proto.is_vararg} "
               f"stack={proto.maxstacksize} upvals={proto.nups} "
               f"consts={len(proto.constants)} code={len(proto.code)}")
    if proto.upvalue_names:
        out.append(f"{indent}   upvalues: {', '.join(proto.upvalue_names)}")
    if proto.locvars:
        out.append(f"{indent}   locals: " +
                   ", ".join(f"{n}[{a}..{b}]" for n, a, b in proto.locvars))
    for pc, ins in enumerate(proto.code):
        op = ins & 0x3F
        a = (ins >> 6) & 0xFF
        c = (ins >> 14) & 0x1FF
        b = (ins >> 23) & 0x1FF
        bx = (ins >> 14) & 0x3FFFF
        sbx = bx - 131071
        name = OPCODES[op] if op < len(OPCODES) else f"OP{op}"
        line = proto.lineinfo[pc] if pc < len(proto.lineinfo) else 0
        tgt = f"->{pc + sbx + 1}" if op in (22, 31, 32) else ""
        if op == 1:
            desc = f"R{a} := K{bx} ({fmt_const(proto.const(bx))})"
        elif op == 0:
            desc = f"R{a} := R{b}"
        elif op == 2:
            desc = f"R{a} := {bool(b)}"
        elif op == 3:
            desc = f"R{a}..R{a+b} := nil"
        elif op == 4:
            desc = f"R{a} := U{b}"
        elif op == 8:
            desc = f"U{b} := R{a}"
        elif op == 5:
            desc = f"R{a} := G[{fmt_const(proto.const(bx))}]"
        elif op == 7:
            desc = f"G[{fmt_const(proto.const(bx))}] := R{a}"
        elif op == 6:
            desc = f"R{a} := R{b}[{rk(proto, c)}]"
        elif op == 9:
            desc = f"R{a}[{rk(proto, b)}] := {rk(proto, c)}"
        elif op == 10:
            desc = f"R{a} := {{}} (size {b},{c})"
        elif op == 11:
            desc = f"R{a+1} := R{b}; R{a} := R{b}[{rk(proto, c)}]"
        elif op in (12, 13, 14, 15, 16, 17):
            sym = {12: "+", 13: "-", 14: "*", 15: "/", 16: "%", 17: "^"}[op]
            desc = f"R{a} := {rk(proto, b)} {sym} {rk(proto, c)}"
        elif op == 18:
            desc = f"R{a} := -{rk(proto, b)}"
        elif op == 19:
            desc = f"R{a} := not {rk(proto, b)}"
        elif op == 20:
            desc = f"R{a} := #{rk(proto, b)}"
        elif op == 21:
            desc = f"R{a} := concat R{b}..R{c}"
        elif op == 23:
            desc = f"if {rk(proto, b)} == {rk(proto, c)} then R{a} := R{a+1}"
        elif op == 24:
            desc = f"if {rk(proto, b)} < {rk(proto, c)} then R{a} := R{a+1}"
        elif op == 25:
            desc = f"if {rk(proto, b)} <= {rk(proto, c)} then R{a} := R{a+1}"
        elif op == 26:
            desc = f"if not {rk(proto, b)} then R{a} := R{a+1}"
        elif op == 27:
            desc = f"if not {rk(proto, b)} then R{a} := R{b}"
        elif op == 28:
            desc = f"R{a}.. = R{a+1}(R{a+2}..R{a+2+c-1})"
        elif op == 29:
            desc = f"R{a}.. = R{a+1}(...) [tail]"
        elif op == 30:
            desc = f"return R{a}..R{a+b-1}"
        elif op == 31:
            desc = f"R{a} += R{a+2}; if R{a} <= R{a+1} then {tgt}"
        elif op == 32:
            desc = f"R{a} -= R{a+2}; R{a+3} = R{a} ; {tgt}"
        elif op == 33:
            desc = f"R{a+3}..R{a+2+2*c} = R{a}({rk(proto, c)}, R{a+1}, R{a+2})"
        elif op == 34:
            desc = f"R{a}[{c}] = R{a+1}..R{a+b}]"
        elif op == 35:
            desc = f"close R{a}"
        elif op == 36:
            desc = f"R{a} := closure {bx}"
        elif op == 37:
            desc = f"R{a}.. = varargs"
        else:
            desc = f"A={a} B={b} C={c}"
        out.append(f"{indent}[{pc:4d}] {line:5d}  {name:10s} {desc}")
    for i, sub in enumerate(proto.protos):
        disasm(sub, out, indent + "    ")


def main():
    path = sys.argv[1]
    with open(path, "rb") as fh:
        data = fh.read()
    proto = load_chunk(data)
    out: list[str] = [f"-- source: {proto.source}"]
    disasm(proto, out)
    sys.stdout.write("\n".join(out) + "\n")


if __name__ == "__main__":
    main()
