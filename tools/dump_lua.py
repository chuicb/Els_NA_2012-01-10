#!/usr/bin/env python3
"""Batch-decompile every script in analysis/assets into one corpus.

Also collects:
  * every global name the scripts touch (the engine API surface used by data)
  * every method call (the object API used by data)
  * every table field name (the data schemas)

The source tree is the archive-scoped extraction (analysis/assets/<kom>/...),
which keeps files whose names collide across archives.
"""
from __future__ import annotations

import os
import re
import sys
from collections import Counter

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from luadec import Decompiler  # noqa: E402
from luadump import load_chunk  # noqa: E402

SRC = "analysis/assets"
OUT = "analysis/lua_corpus.txt"


def iter_scripts():
    for root, _dirs, files in os.walk(SRC):
        for name in sorted(files):
            if name.lower().endswith((".lua", ".txt")):
                yield os.path.join(root, name)


def main():
    globals_used: Counter = Counter()
    methods: Counter = Counter()
    fields: Counter = Counter()
    per_file: dict[str, list[str]] = {}
    failed = []
    n = 0
    with open(OUT, "w", encoding="utf-8") as fh:
        for path in iter_scripts():
            rel = os.path.relpath(path, SRC)
            with open(path, "rb") as f:
                data = f.read()
            if not data.startswith(b"\x1bLua"):
                continue
            n += 1
            try:
                proto = load_chunk(data)
                lines = Decompiler(proto).run()
            except Exception as e:  # noqa: BLE001
                failed.append((rel, str(e)))
                continue
            per_file[rel] = lines
            for ln in lines:
                for m in re.finditer(r'"([A-Za-z_][A-Za-z0-9_]*)"', ln):
                    fields[m.group(1)] += 1
                for m in re.finditer(r"^  ([A-Za-z_][A-Za-z0-9_]*):(\w+)\(", ln):
                    methods[f"{m.group(1)}:{m.group(2)}"] += 1
                for m in re.finditer(r"^  ([A-Za-z_][A-Za-z0-9_]*)\s*=", ln):
                    globals_used[m.group(1)] += 1
            fh.write(f"\n===== FILE {rel}\n")
            fh.write("\n".join(lines))
            fh.write("\n")
    with open("analysis/lua_globals.txt", "w", encoding="utf-8") as fh:
        fh.write("# globals assigned by data scripts\n")
        for k, v in globals_used.most_common():
            fh.write(f"{v:8d}  {k}\n")
    with open("analysis/lua_methods.txt", "w", encoding="utf-8") as fh:
        fh.write("# method calls used by data scripts\n")
        for k, v in methods.most_common():
            fh.write(f"{v:8d}  {k}\n")
    with open("analysis/lua_fields.txt", "w", encoding="utf-8") as fh:
        fh.write("# string literals used by data scripts (schema fields)\n")
        for k, v in fields.most_common():
            fh.write(f"{v:8d}  {k}\n")
    print(f"decompiled {len(per_file)}/{n} scripts -> {OUT}; failed {len(failed)}")
    for nm, e in failed[:20]:
        print("  FAIL", nm, e)


if __name__ == "__main__":
    main()
