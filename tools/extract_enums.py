#!/usr/bin/env python3
"""Extract the global enum / constant tables defined by the client's Lua scripts.

`analysis/assets/data036/Enum.lua` is the master enumeration script; the
abstract interpreter in tools/extract_linemaps.py is reused here to rebuild
every global table whose members are all scalars.

Output: analysis/enums.json
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))

from luadump import load_chunk  # noqa: E402
from extract_linemaps import Interp, scalar  # noqa: E402


def main():
    src = ROOT / "analysis" / "assets"
    enums: dict[str, dict] = {}
    files = 0
    for path in sorted(src.rglob("*.lua")):
        try:
            proto = load_chunk(path.read_bytes())
        except Exception:
            continue
        files += 1
        sink: list = []
        it = Interp(proto, sink)
        it.run()
        for name, val in it.globals.items():
            if val.kind != "table":
                continue
            table = val.value
            if not table.hash:
                continue
            out = {}
            ok = True
            for k, v in table.hash.items():
                if v.kind not in ("num", "str", "bool"):
                    ok = False
                    break
                out[k] = scalar(v)
            if not ok or not out:
                continue
            enums.setdefault(name, {}).update(out)

    (ROOT / "analysis" / "enums.json").write_text(
        json.dumps(enums, indent=1, sort_keys=True))
    print(f"scanned {files} scripts -> {len(enums)} enum tables")


if __name__ == "__main__":
    main()
