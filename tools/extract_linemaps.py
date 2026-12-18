#!/usr/bin/env python3
"""Bytecode-level extractor for Elsword stage line maps (CKTDGLineMap).

The client binds ``g_pLineMap:AddLine_LUA(table)`` to the native routine
``sub_48B4D0`` (see data/x2.exe.c).  The table carries a fixed schema that is
read natively by ``sub_A9D380`` (int), ``sub_A9D1E0`` (bool) and
``sub_A9D540`` (float):

    LINE_TYPE, POTAL_GROUP, STOP_FACTOR, DUST_TYPE, BEFORE_LINE, NEXT_LINE,
    LINE_SET, SPEED, JUMP_SPEED_X, JUMP_SPEED_Y, TELEPORT_LINE,
    ENABLE_WALL_JUMP, MONSTER_ALLOWED, CAN_PASS, CLIFF_HEIGHT, CAMERA_INDEX,
    OTHER_ROAD_UP, TRIGGER_ID, TRIGGER_ON_LINE, IS_UNDERWATER,
    UNDERWATER_HEIGHT, UNDERWATER_BUOYANCY, UNDERWATER_RESISTANCE,
    UNDERWATER_ANIMSPEED, UNDERWATER_VARIANCEOXYEN, UNIT_COLOR_R/G/B,
    FORCE_CHANGE_COLOR, TEMP_LINE_MAP, LINE_DEPTH, ENABLE, CAN_DOWN,
    START_POS, END_POS

Instead of relying on the (imperfect) pseudo-Lua decompiler this tool walks the
raw Lua 5.1 bytecode with a small abstract interpreter that models exactly the
opcodes needed to rebuild the constructor tables:

    GETGLOBAL / SELF / CALL / NEWTABLE / SETTABLE / SETLIST / LOADK / LOADBOOL
    GETTABLE / MOVE / ADD / SUB / MUL / DIV

Output: analysis/linemaps/<archive>/<script>.json plus a merged
analysis/linemaps.json index.
"""
from __future__ import annotations

import ast
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))

from luadump import load_chunk  # noqa: E402

VEC_RE = re.compile(r"D3DXVECTOR3\s*\(\s*([^)]*)\)", re.IGNORECASE)
FIELD_RE = re.compile(r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$", re.DOTALL)

# D3DXVECTOR3 components are occasionally authored as small arithmetic
# expressions, e.g. "D3DXVECTOR3(-11531, 5084, -12252 + 12000)".
_ARITH_NODES = (
    ast.Expression, ast.BinOp, ast.UnaryOp, ast.Constant, ast.Add, ast.Sub,
    ast.Mult, ast.Div, ast.FloorDiv, ast.Mod, ast.Pow, ast.USub, ast.UAdd,
    ast.Tuple, ast.Load, ast.Name,
)


def safe_eval_number(text: str):
    """Evaluate a constant arithmetic expression; return None when not safe."""
    try:
        tree = ast.parse(text.strip(), mode="eval")
    except SyntaxError:
        return None
    for node in ast.walk(tree):
        if not isinstance(node, _ARITH_NODES):
            return None
        if isinstance(node, ast.Name):
            return None
        if isinstance(node, ast.Constant) and not isinstance(node.value, (int, float)):
            return None
    try:
        val = eval(compile(tree, "<vec>", "eval"), {"__builtins__": {}}, {})
    except Exception:
        return None
    if isinstance(val, bool) or not isinstance(val, (int, float)):
        return None
    return float(val)


class Value:
    """Abstract value flowing between registers."""

    __slots__ = ("kind", "value")

    def __init__(self, kind: str, value=None):
        self.kind = kind      # 'nil' | 'bool' | 'num' | 'str' | 'table' | 'func' | 'global' | 'vec'
        self.value = value

    def __repr__(self):  # pragma: no cover - debugging aid
        return f"Value({self.kind}, {self.value!r})"


NIL = Value("nil")
UNKNOWN = Value("nil")


def num(v: float) -> Value:
    return Value("num", float(v))


def s(v: str) -> Value:
    return Value("str", v)


class TableVal:
    """Reconstructed Lua table: hash keys + array part."""

    __slots__ = ("hash", "array", "order")

    def __init__(self):
        self.hash: dict[str, Value] = {}
        self.array: list[Value] = []
        self.order: list[tuple[str, Value]] = []

    def set(self, key: str, val: Value) -> None:
        self.hash[key] = val
        self.order.append((key, val))

    def get(self, key: str) -> Value:
        return self.hash.get(key, NIL)

    def dump(self) -> dict:
        out = {}
        for k, v in self.order:
            out[k] = scalar(v)
        if self.array:
            out["__array"] = [scalar(v) for v in self.array]
        return out


def scalar(v: Value):
    if v.kind == "num":
        return v.value
    if v.kind == "str":
        return v.value
    if v.kind == "bool":
        return v.value
    if v.kind == "vec":
        return {"__vec": list(v.value)}
    if v.kind == "table":
        return v.value.dump()
    if v.kind == "func":
        return {"__func": v.value}
    if v.kind in ("global", "globalpath"):
        return f"<{v.value}>"
    return None


def parse_vec_text(text: str):
    m = VEC_RE.search(text)
    if not m:
        return None
    parts = [p.strip() for p in m.group(1).split(",")]
    out = []
    for p in parts:
        val = safe_eval_number(p)
        if val is None:
            try:
                val = float(p)
            except ValueError:
                return None
        out.append(val)
    while len(out) < 3:
        out.append(0.0)
    return out[:3]


class Interp:
    """Abstract interpreter over one Lua prototype."""

    def __init__(self, proto, sink):
        self.p = proto
        self.sink = sink          # collects (method, args) call records
        self.regs: dict[int, Value] = {}
        self.globals: dict[str, Value] = {}
        self.self_method: dict[int, tuple[str, str]] = {}

    # -- constant helpers -------------------------------------------------
    def const(self, idx: int):
        return self.p.const(idx)

    def rk(self, x: int) -> Value:
        if x & 0x100:
            c = self.const(x & 0xFF)
            return const_to_value(c)
        return self.regs.get(x, NIL)

    # -- main loop --------------------------------------------------------
    def run(self):
        code = self.p.code
        pc = 0
        n = len(code)
        while pc < n:
            ins = code[pc]
            op = ins & 0x3F
            a = (ins >> 6) & 0xFF
            c = (ins >> 14) & 0x1FF
            b = (ins >> 23) & 0x1FF
            bx = (ins >> 14) & 0x3FFFF
            try:
                self.step(op, a, b, c, bx, pc)
            except Exception:
                pass
            pc += 1

    def step(self, op, a, b, c, bx, pc):
        R = self.regs
        if op == 0:      # MOVE
            R[a] = R.get(b, NIL)
        elif op == 1:    # LOADK
            R[a] = const_to_value(self.const(bx))
        elif op == 2:    # LOADBOOL
            R[a] = Value("bool", bool(b))
        elif op == 3:    # LOADNIL
            for i in range(a, a + b + 1):
                R[i] = NIL
        elif op == 4:    # GETUPVAL
            R[a] = Value("nil")
        elif op == 5:    # GETGLOBAL
            name = self.const(bx)
            if isinstance(name, str):
                # interned so that later `G["x"] = v` writes are visible
                existing = self.globals.get(name)
                if existing is None:
                    existing = Value("global", name)
                    self.globals[name] = existing
                R[a] = existing
            else:
                R[a] = NIL
        elif op == 6:    # GETTABLE
            base = R.get(b, NIL)
            key = self.rk(c)
            if base.kind == "global" and base.value == "LINE_TYPE" and key.kind == "str":
                R[a] = Value("num", float(LINE_TYPES.get(key.value, 0)))
            elif base.kind == "global" and key.kind == "str" and base.value in ("TRUE", "FALSE"):
                R[a] = Value("bool", base.value == "TRUE")
            elif base.kind == "table" and key.kind == "str":
                R[a] = base.value.get(key.value)
            elif base.kind == "global" and key.kind == "str":
                R[a] = Value("globalpath", f"{base.value}.{key.value}")
            else:
                R[a] = NIL
        elif op == 7:    # SETGLOBAL
            name = self.const(bx)
            if isinstance(name, str):
                self.globals[name] = R.get(a, NIL)
        elif op == 8:    # SETUPVAL
            pass
        elif op == 9:    # SETTABLE
            tgt = R.get(a, NIL)
            key = self.rk(b)
            val = self.rk(c)
            if tgt.kind == "table":
                tgt.value.set(key.value if key.kind == "str" else str(key.value), val)
            R[a] = tgt
        elif op == 10:   # NEWTABLE
            R[a] = Value("table", TableVal())
        elif op == 11:   # SELF
            base = R.get(b, NIL)
            key = self.rk(c)
            self.self_method[a] = (base.value if base.kind == "global" else "",
                                   key.value if key.kind == "str" else "")
            R[a + 1] = base
            R[a] = Value("func", (base.value if base.kind == "global" else "", key.value))
        elif op in (12, 13, 14, 15, 16, 17):  # arithmetic
            x, y = self.rk(b).value, self.rk(c).value
            sym = {12: "+", 13: "-", 14: "*", 15: "/", 16: "%", 17: "^"}[op]
            try:
                if op == 12:
                    R[a] = num(float(x) + float(y))
                elif op == 13:
                    R[a] = num(float(x) - float(y))
                elif op == 14:
                    R[a] = num(float(x) * float(y))
                elif op == 15:
                    R[a] = num(float(x) / float(y))
                elif op == 16:
                    R[a] = num(float(x) % float(y))
                else:
                    R[a] = num(float(x) ** float(y))
            except (TypeError, ValueError, ZeroDivisionError):
                R[a] = NIL
        elif op == 18:   # UNM
            v = self.rk(b).value
            try:
                R[a] = num(-float(v))
            except (TypeError, ValueError):
                R[a] = NIL
        elif op == 19:   # NOT
            R[a] = Value("bool", not truthy(self.rk(b)))
        elif op == 20:   # LEN
            v = self.rk(b)
            R[a] = num(len(v.value.array) if v.kind == "table" else 0)
        elif op == 21:   # CONCAT
            R[a] = s(str(self.rk(b).value) + str(self.rk(c).value))
        elif op in (23, 24, 25):  # comparisons
            R[a] = NIL
        elif op in (26, 27):
            pass
        elif op in (28, 29):      # CALL / TAILCALL
            self.do_call(a, b, c, op)
        elif op == 30:    # RETURN
            pass
        elif op in (31, 32, 33):
            pass
        elif op == 34:    # SETLIST
            tgt = R.get(a, NIL)
            if tgt.kind == "table":
                base = (c - 1) * 50
                for i in range(b):
                    val = R.get(a + 1 + i, NIL)
                    idx = base + i
                    while len(tgt.value.array) <= idx:
                        tgt.value.array.append(NIL)
                    tgt.value.array[idx] = val
        elif op == 36:    # CLOSURE
            R[a] = Value("func", "<closure>")
        elif op == 37:    # VARARG
            R[a] = NIL

    def do_call(self, a, b, c, op):
        R = self.regs
        fn = R.get(a, NIL)
        nargs = max(0, b - 1)
        obj = ""
        meth = ""
        first = a + 1
        if a in self.self_method:
            obj, meth = self.self_method[a]
            first = a + 2          # R[a+1] holds the receiver
        elif fn.kind == "func" and isinstance(fn.value, tuple):
            obj, meth = fn.value
        args = [R.get(first + i, NIL) for i in range(nargs)]
        if meth == "D3DXVECTOR3":
            R[a] = Value("vec", vec_args(args))
            return
        if not meth and fn.kind == "global":
            # plain global function call, e.g. D3DXVECTOR3(x, y, z)
            if fn.value == "D3DXVECTOR3":
                R[a] = Value("vec", vec_args(args))
                return
            self.sink.append((fn.value, args, obj))
            R[a] = Value("nil")
            return
        if meth and obj == "g_pLineMap":
            self.sink.append((meth, args, obj))
        R[a] = Value("nil")


def vec_args(args) -> list:
    vals = []
    for x in args:
        vals.append(float(x.value) if x.kind == "num" else 0.0)
    while len(vals) < 3:
        vals.append(0.0)
    return vals[:3]


LINE_TYPES = {
    "LT_NORMAL": 0,
    "LT_WALL": 1,
    "LT_POTAL": 2,
    "LT_HOLE": 3,
    "LT_JUMP_UP_REL": 4,
    "LT_JUMP_UP_ABS": 5,
    "LT_BUNGEE": 6,
    "LT_MONSTER_ROAD": 7,
    "LT_UNIT_ROAD": 8,
    "LT_OTHER_ROAD": 9,
    "LT_CLIFF": 10,
}


def truthy(v: Value) -> bool:
    if v.kind == "nil":
        return False
    if v.kind == "bool":
        return v.value
    return True


def const_to_value(c) -> Value:
    if c is None:
        return NIL
    if isinstance(c, bool):
        return Value("bool", c)
    if isinstance(c, (int, float)):
        return num(c)
    if isinstance(c, str):
        return s(c)
    return NIL


# ---------------------------------------------------------------------------
# table -> line record
# ---------------------------------------------------------------------------

FIELD_DEFAULTS = {
    "LINE_TYPE": 0,
    "ENABLE": True,
    "POTAL_GROUP": None,
    "STOP_FACTOR": 1.0,
    "DUST_TYPE": 0,
    "BEFORE_LINE": None,
    "NEXT_LINE": None,
    "CAN_DOWN": True,
    "LINE_SET": None,
    "SPEED": 0.0,
    "JUMP_SPEED_X": 0.0,
    "JUMP_SPEED_Y": 0.0,
    "TELEPORT_LINE": None,
    "ENABLE_WALL_JUMP": False,
    "MONSTER_ALLOWED": True,
    "CAN_PASS": True,
    "CLIFF_HEIGHT": 0.0,
    "CAMERA_INDEX": None,
    "OTHER_ROAD_UP": False,
    "TRIGGER_ID": None,
    "TRIGGER_ON_LINE": True,
    "IS_UNDERWATER": False,
    "UNDERWATER_HEIGHT": 0.0,
    "UNDERWATER_BUOYANCY": 0.6,
    "UNDERWATER_RESISTANCE": 0.8,
    "UNDERWATER_ANIMSPEED": 0.9,
    "UNDERWATER_VARIANCEOXYEN": -1.0,
    "UNIT_COLOR_R": 0.0,
    "UNIT_COLOR_G": 0.0,
    "UNIT_COLOR_B": 0.0,
    "FORCE_CHANGE_COLOR": False,
    "TEMP_LINE_MAP": False,
    "LINE_DEPTH": 0,
}


def vec_from_value(v: Value):
    if v.kind == "vec":
        return [round(x, 6) for x in v.value]
    if v.kind == "str":
        parsed = parse_vec_text(v.value)
        if parsed:
            return [round(x, 6) for x in parsed]
    return None


def table_to_line(tv: TableVal, ordinal: int) -> dict:
    rec: dict = {"_ordinal": ordinal}
    for k, v in FIELD_DEFAULTS.items():
        rec[k] = v
    rec["LINE_NUM"] = None
    rec["FOOT_DUST_NAME"] = ""

    raw = tv.dump()
    for k, v in raw.items():
        if k == "__array":
            continue
        rec[k] = v

    # START_POS / END_POS: either a named field or an array entry encoded as
    # "NAME\t\t= D3DXVECTOR3(x, y, z)".
    for name in ("START_POS", "END_POS"):
        v = tv.get(name)
        if v.kind == "vec":
            rec[name] = [round(x, 6) for x in v.value]
            continue
        if v.kind == "str":
            parsed = parse_vec_text(v.value)
            if parsed:
                rec[name] = [round(x, 6) for x in parsed]
                continue
        for item in tv.array:
            if item.kind != "str":
                continue
            m = FIELD_RE.match(item.value)
            if not m:
                continue
            if m.group(1).upper() != name:
                continue
            parsed = parse_vec_text(m.group(2))
            if parsed:
                rec[name] = [round(x, 6) for x in parsed]
                break

    # The array part may also carry raw vector objects.
    return rec


def process(path: Path):
    data = path.read_bytes()
    try:
        proto = load_chunk(data)
    except Exception:
        return None
    sink: list = []
    it = Interp(proto, sink)
    it.run()

    lines = []
    other = []
    for meth, args, _obj in sink:
        if meth == "AddLine_LUA" and args and args[0].kind == "table":
            lines.append(table_to_line(args[0].value, len(lines)))
        else:
            rec = {"method": meth, "args": [scalar(x) for x in args]}
            other.append(rec)
    if not lines and not other:
        return None
    return {"lines": lines, "other": other}


def main():
    src = ROOT / "analysis" / "assets"
    out_root = ROOT / "analysis" / "linemaps"
    out_root.mkdir(parents=True, exist_ok=True)
    index = []
    total_files = 0
    total_lines = 0
    for path in sorted(src.rglob("*.lua")):
        if "linemap" not in path.name.lower():
            continue
        rel = path.relative_to(src)
        total_files += 1
        try:
            res = process(path)
        except Exception as exc:  # pragma: no cover
            print(f"FAIL {rel}: {exc}")
            continue
        if res is None:
            continue
        total_lines += len(res["lines"])
        outp = out_root / rel.with_suffix(".json")
        outp.parent.mkdir(parents=True, exist_ok=True)
        outp.write_text(json.dumps(res, indent=1, sort_keys=True))
        index.append({
            "archive": rel.parts[0],
            "script": str(rel),
            "lines": len(res["lines"]),
            "other_calls": len(res["other"]),
        })
    (ROOT / "analysis" / "linemaps.json").write_text(json.dumps(index, indent=1))
    print(f"scanned {total_files} linemap scripts -> {len(index)} with data, "
          f"{total_lines} lines -> analysis/linemaps/")


if __name__ == "__main__":
    main()
