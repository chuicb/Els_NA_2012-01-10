#!/usr/bin/env python3
"""Reader for the KOG "xof" compressed container used by Elsword's .x/.y assets.

Container layout (little endian):

    0x00  char[16]  magic "xof 0303bzip0032"
    0x10  uint32    size of the uncompressed file (16 + sum of the block sizes)
    0x14  blocks[]  each block is
                      uint16  uncompressed size of this block
                      uint16  compressed size (the DEFLATE stream is 2 bytes
                              shorter than this field)
                      uint16  block marker, 0x4B43 ("CK")
                      bytes   raw DEFLATE stream (zlib wbits = -15)

Every block is an independent DEFLATE stream that uses the *previous* block's
inflated output as a zlib preset dictionary.

The KOG compressor emits "stored" (uncompressed) DEFLATE blocks without the
NLEN complement field; zlib rejects those with "invalid stored block lengths".
21 of the 15,511 shipped containers hit that case, so the permissive decoder
in tools/xof_inflate.py is used here.

Concatenating the inflated blocks yields the payload of the original asset;
its first 16 bytes are the container magic again, so the original file is
``magic + payload``.

The payload is a compact binary encoding of a DirectX-style scene graph
("Frame", "XSkinMeshHeader", "SkinWeights", ...) used by the client's mesh
and effect loaders.
"""
from __future__ import annotations

import os
import struct
import sys
import zlib

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from xof_inflate import (  # noqa: E402
    XofError,
    decompress as _decompress,
    inflate_block,
    parse_blocks as _parse_blocks,
)

MAGIC = b"xof 0303bzip0032"


class XofError(Exception):  # noqa: F811
    pass


def parse_blocks(data: bytes):
    """Return (declared_total, [(dsize, csize, marker, payload), ...])."""
    return _parse_blocks(data)


def decompress(data: bytes) -> bytes:
    """Return the full original file bytes (magic + payload)."""
    return _decompress(data)


def main():
    src = "analysis/extracted"
    ok = bad = 0
    problems = []
    names = sys.argv[1:] or sorted(os.listdir(src))
    for name in names:
        path = os.path.join(src, name)
        if not os.path.isfile(path):
            continue
        with open(path, "rb") as fh:
            data = fh.read()
        if data[:16] != MAGIC:
            continue
        try:
            total, blocks = parse_blocks(data)
            ssum = sum(b[0] for b in blocks)
            if total != ssum + 16:
                raise ValueError(f"total mismatch {total} != {ssum + 16}")
            ok += 1
        except Exception as e:  # noqa: BLE001
            problems.append((name, type(e).__name__, str(e)[:60]))
            bad += 1
    print(f"xof containers: ok={ok} bad={bad}")
    for p in problems[:20]:
        print("   ", p)


if __name__ == "__main__":
    main()
