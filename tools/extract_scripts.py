#!/usr/bin/env python3
"""Archive-scoped extraction of the script assets.

The flat extraction in analysis/extracted/ loses files whose names collide
across archives, so this tool re-extracts the *script* payloads into a
per-archive directory tree:

    analysis/assets/<archive>/<relative path>

Only the text/script payload types are extracted (the binary meshes, textures
and sounds are already fully catalogued in analysis/kom_inventory.tsv).
"""
from __future__ import annotations

import os
import sys
import zlib

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kom import Kom  # noqa: E402
from kog_decrypt import decrypt  # noqa: E402

SRC = "data"
DST = "analysis/assets"
SCRIPT_EXT = (".lua", ".xet", ".tet", ".txt")
ENCRYPTED_EXT = (".lua", ".txt")


def main():
    os.makedirs(DST, exist_ok=True)
    total = 0
    seen = set()
    for name in sorted(os.listdir(SRC)):
        if not name.lower().endswith(".kom"):
            continue
        archive = name[:-4]
        k = Kom(os.path.join(SRC, name))
        written = 0
        pos = k._payload_start
        for e in k.entries:
            blob = k.raw[pos:pos + e.csize]
            pos += e.csize
            if not e.name.lower().endswith(SCRIPT_EXT):
                continue
            try:
                data = zlib.decompress(blob)
            except zlib.error:
                data = zlib.decompressobj().decompress(blob)
            if e.name.lower().endswith(ENCRYPTED_EXT):
                data = decrypt(data)
            rel = e.name.replace("\\", "/")
            out = os.path.join(DST, archive, rel)
            os.makedirs(os.path.dirname(out) or os.path.join(DST, archive),
                        exist_ok=True)
            with open(out, "wb") as fh:
                fh.write(data)
            written += 1
            seen.add(rel.lower())
        total += written
        print(f"  {name}: {written} script assets")
    print(f"extracted {total} script assets ({len(seen)} distinct names) -> {DST}")


if __name__ == "__main__":
    main()
