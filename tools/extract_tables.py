#!/usr/bin/env python3
"""Extract every global data table the client's Lua scripts publish.

The reconstruction runs on the raw Lua 5.1 bytecode through the abstract
interpreter in tools/extract_linemaps.py, so no decompiler heuristics are
involved: every value is the literal the script stored.

Each script that publishes at least one global table gets one JSON document
under analysis/tables/<archive>/<script>.json:

    {
      "<GLOBAL_NAME>": { ...table... },
      ...
    }

Values are JSON scalars, nested tables, or "<GLOBAL>" style references for
values that are resolved from another global (e.g. X2_LAYER.XL_UNIT_0).
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))

from luadump import load_chunk  # noqa: E402
from extract_linemaps import Interp, scalar  # noqa: E402

SKIP = {
    # huge / purely cosmetic tables that would bloat the output
    "AVSI_DIE_FRONT", "AVSI_DIE_BACK", "AVSI_START_INTRUDE", "AVSI_START",
    "AVSI_WIN", "AVSI_WIN2", "AVSI_LOSE", "AVSI_LOSE2", "AVSI_AHM_START",
    "AVSI_AHM_WIN", "AVSI_AHM_WIN2", "AVSI_AHM_LOSE", "AVSI_AHM_LOSE2",
    "AVSI_ADM_START", "AVSI_ADM_WIN", "AVSI_ADM_WIN2", "AVSI_ADM_LOSE",
    "AVSI_ADM_LOSE2", "ESSI_DIE_FRONT", "ESSI_DIE_BACK", "ESSI_START_INTRUDE",
    "ESSI_START", "ESSI_WIN", "ESSI_WIN2", "ESSI_LOSE", "ESSI_LOSE2",
    "ESSI_AHM_START", "ESSI_AHM_WIN", "ESSI_AHM_WIN2", "ESSI_AHM_LOSE",
    "ESSI_AHM_LOSE2", "ESSI_ADM_START", "ESSI_ADM_WIN", "ESSI_ADM_WIN2",
    "ESSI_ADM_LOSE", "ESSI_ADM_LOSE2",
}


def main():
    src = ROOT / "analysis" / "assets"
    dst = ROOT / "analysis" / "tables"
    dst.mkdir(parents=True, exist_ok=True)
    n_scripts = 0
    n_docs = 0
    n_tables = 0
    for path in sorted(src.rglob("*.lua")):
        n_scripts += 1
        try:
            proto = load_chunk(path.read_bytes())
        except Exception:
            continue
        sink: list = []
        it = Interp(proto, sink)
        it.run()
        out = {}
        for name, val in it.globals.items():
            if name in SKIP:
                continue
            if val.kind != "table":
                continue
            data = val.value.dump()
            if not data:
                continue
            out[name] = data
        if not out:
            continue
        rel = path.relative_to(src).with_suffix(".json")
        dest = dst / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(json.dumps(out, indent=1, sort_keys=True, ensure_ascii=False))
        n_docs += 1
        n_tables += len(out)
    print(f"scanned {n_scripts} scripts -> {n_docs} documents, {n_tables} tables "
          f"-> {dst}")


if __name__ == "__main__":
    main()
