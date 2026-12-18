#!/usr/bin/env python3
"""Cross-check the extracted Lua data tables against the native readers.

For every key that the client reads from a Lua table we record the native
slot it is written to.  The tool then verifies that

  * every key the native code reads is present in the reconstructed data for
    at least the reference scripts,
  * every key present in the reconstructed data is read by the native code
    (i.e. the extraction did not invent fields),
  * the numeric ranges are physically plausible.

The native reader table below was recovered from data/x2.exe.c:

    CX2GameUnit::sub_77D030   (0x77D030)
        INIT_PHYSIC -> RELOAD_ACCEL  this+548
                        G_ACCEL       this+552
                        MAX_G_SPEED   this+556
                        WALK_SPEED    this+560
                        RUN_SPEED     this+564
                        JUMP_SPEED    this+568
                        DASH_JUMP_SPEED this+572
                        IGNORE_LINE_SPEED (bool) this+9740
    CX2GameUnit (0x77CB80 area, a1+12156/12160)
        INIT_SYSTEM -> UNIT_WIDTH  this+12156
                        UNIT_HEIGHT this+12160
"""
from __future__ import annotations

import json
import math
import statistics
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

PHYSIC_NATIVE = {
    "RELOAD_ACCEL": ("float", 548),
    "G_ACCEL": ("float", 552),
    "MAX_G_SPEED": ("float", 556),
    "WALK_SPEED": ("float", 560),
    "RUN_SPEED": ("float", 564),
    "JUMP_SPEED": ("float", 568),
    "DASH_JUMP_SPEED": ("float", 572),
    "IGNORE_LINE_SPEED": ("bool", 9740),
}

SYSTEM_NATIVE = {
    "UNIT_WIDTH": ("float", 12156),
    "UNIT_HEIGHT": ("float", 12160),
    "UNIT_LAYER": ("int", None),
    "DUNGEON_SPEECH": ("table", None),
}


def stats(values):
    values = [v for v in values if isinstance(v, (int, float))]
    if not values:
        return None
    return {
        "n": len(values),
        "min": min(values),
        "max": max(values),
        "mean": round(statistics.fmean(values), 3),
    }


def main():
    physic = json.loads((ROOT / "analysis" / "init_physic.json").read_text())
    system = json.loads((ROOT / "analysis" / "init_system.json").read_text())

    problems = Counter()
    unknown_physic = Counter()
    unknown_system = Counter()
    phys_keys = Counter()
    sys_keys = Counter()
    values: dict[str, list] = {}

    for script, tbl in physic.items():
        for k, v in tbl.items():
            phys_keys[k] += 1
            if k not in PHYSIC_NATIVE:
                unknown_physic[k] += 1
            else:
                values.setdefault(k, []).append(v)
    for script, tbl in system.items():
        for k, v in tbl.items():
            sys_keys[k] += 1
            if k not in SYSTEM_NATIVE:
                unknown_system[k] += 1

    # keys the native code reads but the data never provides
    for k in PHYSIC_NATIVE:
        if phys_keys[k] == 0:
            problems["missing_native_physic_key"] += 1
    for k in SYSTEM_NATIVE:
        if sys_keys[k] == 0:
            problems["missing_native_system_key"] += 1

    # range sanity
    for k, (kind, _slot) in PHYSIC_NATIVE.items():
        if kind != "float":
            continue
        for v in values.get(k, []):
            if not isinstance(v, (int, float)) or not math.isfinite(v):
                problems[f"nonfinite_{k}"] += 1
    for k, v in values.items():
        pass
    if values.get("MAX_G_SPEED"):
        for v in values["MAX_G_SPEED"]:
            if isinstance(v, (int, float)) and v > 0:
                problems["max_g_speed_positive"] += 1
    if values.get("WALK_SPEED") and values.get("RUN_SPEED"):
        for script, tbl in physic.items():
            w = tbl.get("WALK_SPEED")
            r = tbl.get("RUN_SPEED")
            if isinstance(w, (int, float)) and isinstance(r, (int, float)) and r < w:
                problems["run_slower_than_walk"] += 1

    print("== INIT_PHYSIC ==")
    for k, n in phys_keys.most_common():
        st = stats(values.get(k, []))
        tag = "native" if k in PHYSIC_NATIVE else "NOT-READ-BY-NATIVE"
        extra = ""
        if k in PHYSIC_NATIVE:
            extra = f" slot+{PHYSIC_NATIVE[k][1]}"
        print(f"  {k:24s} n={n:5d} {tag}{extra} {st if st else ''}")
    if unknown_physic:
        print("  -- keys not read by the native loader:")
        for k, n in unknown_physic.most_common():
            print(f"     {k} ({n})")

    print("== INIT_SYSTEM ==")
    for k, n in sys_keys.most_common():
        tag = "native" if k in SYSTEM_NATIVE else "NOT-READ-BY-NATIVE"
        print(f"  {k:24s} n={n:5d} {tag}")
    if unknown_system:
        print("  -- keys not read by the native loader:")
        for k, n in unknown_system.most_common():
            print(f"     {k} ({n})")

    print("== problems ==")
    print("  ", dict(problems) if problems else "none")
    return 0 if not problems else 1


if __name__ == "__main__":
    sys.exit(main())
