#!/usr/bin/env python3
"""Archive-scoped validator for the KOG "xof" container.

The container is described in tools/xof.py.  Every block is an independent
raw-DEFLATE stream that uses the *previous* block's inflated output as a
zlib preset dictionary.

This tool walks all 129 KOM archives and verifies every xof container it
finds, reporting the failures with enough context to debug them.

Usage:  python3 tools/xof_scan.py [--dump DIR]
"""
from __future__ import annotations

import os
import struct
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))

from kom import Kom  # noqa: E402
from xof_inflate import parse_blocks  # noqa: E402

MAGIC = b"xof 0303bzip0032"


def main():
    dump = None
    args = sys.argv[1:]
    if args and args[0] == "--dump":
        dump = Path(args[1])
        dump.mkdir(parents=True, exist_ok=True)
        args = args[2:]

    ok = bad = 0
    problems = []
    for path in sorted((ROOT / "data").glob("data*.kom")):
        k = Kom(str(path))
        for e, blob in k.iter_raw_payloads():
            if e.algo == 0:
                try:
                    blob = zlib.decompress(blob)
                except zlib.error:
                    blob = zlib.decompressobj().decompress(blob)
            if not blob.startswith(MAGIC):
                continue
            name = e.name.replace("\\", "/")
            try:
                total, blocks = parse_blocks(blob)
                ssum = sum(b[0] for b in blocks)
                if ssum != sum(len(b[3]) for b in blocks):
                    raise ValueError(f"block size mismatch {ssum}")
                if total != ssum + 16:
                    raise ValueError(f"total mismatch {total} != {ssum + 16}")
                ok += 1
            except Exception as exc:  # noqa: BLE001
                bad += 1
                problems.append((path.name, name, f"{type(exc).__name__}: {exc}"))
                if dump:
                    safe = name.replace("/", "_")
                    (dump / f"{path.stem}__{safe}").write_bytes(blob)
    print(f"xof containers: ok={ok} bad={bad}")
    for p in problems:
        print("   ", p)


if __name__ == "__main__":
    main()
