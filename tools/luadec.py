#!/usr/bin/env python3
"""Recover readable pseudo-Lua from Elsword's stripped Lua 5.1 data scripts.

A lightweight symbolic decompiler: one expression per register, reassembling
the straight-line call sequences that make up the client's data scripts
(NPC stats, stage / linemap definitions, effect sets, ...).

Output is Lua-like, not guaranteed to be re-compilable -- it exists so the
game's data-driven behaviour can be read, diffed and re-implemented.
"""
from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from luadump import Proto, load_chunk, fmt_const, rk  # noqa: E402

BIN = {12: "+", 13: "-", 14: "*", 15: "/", 16: "%", 17: "^"}


class Decompiler:
    def __init__(self, proto: Proto):
        self.p = proto
        self.r: dict[int, str] = {}
        self.out: list[str] = []
        self.lastline = -1
        self.tables: dict[int, str] = {}
        self.selfcall: dict[int, tuple[str, str]] = {}   # reg -> (obj, method)
        self.tcount = 0

    def emit(self, pc: int, text: str) -> None:
        line = self.p.lineinfo[pc] if pc < len(self.p.lineinfo) else 0
        if line != self.lastline:
            self.out.append(f"-- line {line}")
            self.lastline = line
        self.out.append("  " + text)

    def run(self) -> list[str]:
        p = self.p
        r = self.r
        for pc, ins in enumerate(p.code):
            op = ins & 0x3F
            a = (ins >> 6) & 0xFF
            c = (ins >> 14) & 0x1FF
            b = (ins >> 23) & 0x1FF
            bx = (ins >> 14) & 0x3FFFF

            def g(i: int) -> str:
                return r.get(i, f"R{i}")

            def k(i: int) -> str:
                return fmt_const(p.const(i & 0xFF))

            def v(i: int) -> str:
                """RK operand: constant when bit 8 is set, else a register."""
                if i & 0x100:
                    return fmt_const(p.const(i & 0xFF))
                return r.get(i, f"R{i}")

            if op == 1:      # LOADK
                r[a] = k(bx)
            elif op == 0:    # MOVE
                r[a] = g(b)
            elif op == 2:    # LOADBOOL
                r[a] = "true" if b else "false"
            elif op == 3:    # LOADNIL
                for i in range(a, a + b + 1):
                    r[i] = "nil"
            elif op == 4:    # GETUPVAL
                name = p.upvalue_names[b] if b < len(p.upvalue_names) else f"upval{b}"
                r[a] = name
            elif op == 5:    # GETGLOBAL
                gname = k(bx)
                r[a] = gname[1:-1] if gname.startswith('"') else gname
            elif op == 6:    # GETTABLE
                base = g(b)
                key = v(c)
                if b in self.tables and key.startswith('"'):
                    r[a] = f"{base}.{key[1:-1]}"
                else:
                    r[a] = f"{base}[{key}]"
            elif op == 7:    # SETGLOBAL
                self.emit(pc, f"{k(bx)} = {g(a)}")
            elif op == 8:    # SETUPVAL
                self.emit(pc, f"upval{b} = {g(a)}")
            elif op == 9:    # SETTABLE
                self.emit(pc, f"{g(a)}[{v(b)}] = {v(c)}")
            elif op == 10:   # NEWTABLE
                self.tcount += 1
                name = f"t{self.tcount}"
                self.tables[a] = name
                r[a] = name
            elif op == 11:   # SELF
                obj = g(b)
                meth = rk(p, c)
                r[a + 1] = obj
                self.selfcall[a] = (obj, meth)
                r[a] = f"{obj}:{meth[1:-1]}" if meth.startswith('"') else f"{obj}[{meth}]"
            elif op in BIN:  # arithmetic
                r[a] = f"({rk(p, b)} {BIN[op]} {rk(p, c)})"
            elif op == 18:
                r[a] = f"(-{rk(p, b)})"
            elif op == 19:
                r[a] = f"(not {rk(p, b)})"
            elif op == 20:
                r[a] = f"(#{rk(p, b)})"
            elif op == 21:
                r[a] = f"concat({g(b)},{g(c)})"
            elif op == 22:
                pass
            elif op in (23, 24, 25):
                sym = {23: "==", 24: "<", 25: "<="}[op]
                self.emit(pc, f"if {v(b)} {sym} {v(c)} then ... end")
            elif op == 26:
                self.emit(pc, f"if not {v(b)} then ... end")
            elif op == 27:
                self.emit(pc, f"if not {v(b)} then {g(a)} = {v(b)} end")
            elif op in (28, 29):
                # CALL/TAILCALL: A = function register, B = nargs+1, C = nresults+1
                func = g(a)
                arg0 = a + 1
                if a in self.selfcall:
                    obj, meth = self.selfcall[a]
                    call = f"{obj}:{meth[1:-1]}" if meth.startswith('"') else f"{obj}[{meth}]"
                    arg0 = a + 2
                else:
                    call = func
                nargs = max(0, b - 1)
                args = [g(arg0 + i) for i in range(nargs)]
                text = f"{call}({', '.join(args)})"
                if op == 29:
                    self.emit(pc, f"return {text}")
                elif c <= 1:
                    self.emit(pc, text)
                else:
                    r[a] = text
            elif op == 30:
                vals = [g(a + i) for i in range(b)]
                self.emit(pc, f"return {', '.join(vals)}")
            elif op in (31, 32, 33, 35):
                pass
            elif op == 34:
                vals = [g(a + 1 + i) for i in range(b)]
                self.emit(pc, f"{g(a)}[{c}] = {', '.join(vals)}")
            elif op == 36:
                r[a] = f"function#{bx}"
            elif op == 37:
                r[a] = "..."
        return self.out


def decompile_proto(proto: Proto, indent: str = "") -> list[str]:
    out: list[str] = []
    d = Decompiler(proto)
    body = d.run()
    if body:
        out.append(indent + f"-- function @ line {proto.linedefined}")
        out.extend(indent + ln for ln in body)
    for i, sub in enumerate(proto.protos):
        out.append(indent + f"-- nested function #{i}")
        out.extend(decompile_proto(sub, indent + "  "))
    return out


def decompile(path: str) -> str:
    with open(path, "rb") as fh:
        data = fh.read()
    proto = load_chunk(data)
    return "\n".join(decompile_proto(proto))


def main():
    for path in sys.argv[1:]:
        print(f"===== {path}")
        try:
            print(decompile(path))
        except Exception as e:  # noqa: BLE001
            print(f"!! {e}")


if __name__ == "__main__":
    main()
