#!/usr/bin/env python3
"""Reconstruct the client data tables from the shipped Lua bytecode.

Every per-character / per-stage script publishes its configuration through
global tables:

    INIT_SYSTEM     unit size, layer, dungeon speech, camera, sound ...
    INIT_PHYSIC     movement / gravity / jump constants
    INIT_MOTION     animation and motion tables
    INIT_COMPONENT  component and effect bindings
    INIT_DEVICE     device specific switches
    INIT_COMMON_RANDOM_STATE

The reconstruction is done on the raw Lua 5.1 bytecode with the abstract
interpreter from tools/extract_linemaps.py, so no decompiler heuristics are
involved and every value is the literal that the script stored.

Output:
    analysis/init_<name>.json   one file per table kind
    analysis/init_tables.json    index of every script and every table it sets
"""
from __future__ import annotations

import json
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))

from luadump import load_chunk  # noqa: E402
from extract_linemaps import Interp, scalar  # noqa: E402

WANTED = [
    "INIT_SYSTEM",
    "INIT_PHYSIC",
    "INIT_MOTION",
    "INIT_COMPONENT",
    "INIT_DEVICE",
    "INIT_COMMON_RANDOM_STATE",
]


def main():
    src = ROOT / "analysis" / "assets"
    out: dict[str, dict] = {name: {} for name in WANTED}
    index: dict[str, dict] = {}
    n_scripts = 0
    n_ok = 0
    for path in sorted(src.rglob("*.lua")):
        n_scripts += 1
        try:
            proto = load_chunk(path.read_bytes())
        except Exception:
            continue
        sink: list = []
        it = Interp(proto, sink)
        it.run()
        rel = str(path.relative_to(src))
        got = {}
        for name in WANTED:
            v = it.globals.get(name)
            if v is None or v.kind != "table":
                continue
            data = v.value.dump()
            if not data:
                continue
            out[name][rel] = data
            got[name] = len(data)
        if got:
            n_ok += 1
            index[rel] = got

    for name in WANTED:
        path = ROOT / "analysis" / f"{name.lower()}.json"
        path.write_text(json.dumps(out[name], indent=1, sort_keys=True))
        print(f"{name:28s} {len(out[name])} scripts -> {path.name}")
    (ROOT / "analysis" / "init_tables.json").write_text(
        json.dumps(index, indent=1, sort_keys=True))
    print(f"scanned {n_scripts} scripts, {n_ok} publish at least one table")


if __name__ == "__main__":
    main()
