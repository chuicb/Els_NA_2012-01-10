#!/usr/bin/env python3
"""Diagnostics for xof containers that fail to inflate."""
from __future__ import annotations

import struct
import sys
import zlib
from pathlib import Path

MAGIC = b"xof 0303bzip0032"


def blocks(data: bytes):
    total = struct.unpack_from("<I", data, 16)[0]
    p = 20
    out = []
    while p + 6 <= len(data):
        dsize, csize, marker = struct.unpack_from("<HHH", data, p)
        p += 6
        out.append((p, dsize, csize, marker))
        p += max(0, csize - 2)
    return total, out


def try_inflate(chunk: bytes, zdict: bytes, wbits: int):
    obj = zlib.decompressobj(wbits, zdict=zdict)
    try:
        out = obj.decompress(chunk) + obj.flush()
        return out, None
    except zlib.error as exc:
        # salvage whatever was produced before the error
        return b"", exc


def main():
    path = Path(sys.argv[1])
    data = path.read_bytes()
    total, bl = blocks(data)
    print(f"file={path.name} size={len(data)} declared_total={total}")
    print(f"blocks={len(bl)}")
    for i, (off, dsize, csize, marker) in enumerate(bl[:8]):
        print(f"  #{i} off={off} dsize={dsize} csize={csize} marker=0x{marker:04x} "
              f"csize-2={csize-2}")
    print("  ...")
    for i, (off, dsize, csize, marker) in enumerate(bl[-3:]):
        print(f"  #{len(bl)-3+i} off={off} dsize={dsize} csize={csize} marker=0x{marker:04x}")

    # inflate block by block, showing how far each gets
    dict_bytes = b""
    for i, (off, dsize, csize, marker) in enumerate(bl):
        chunk = data[off:off + max(0, csize - 2)]
        out, err = try_inflate(chunk, dict_bytes, -15)
        status = "ok" if err is None else f"ERR {err}"
        print(f"  block#{i} dsize={dsize} csize={csize} got={len(out)} {status}")
        if err is not None:
            print("    first bytes:", chunk[:24].hex())
            # try alternate interpretations
            for wbits in (-15, 15, -8, 47):
                for zd in ({}, dict_bytes):
                    obj = zlib.decompressobj(wbits, zdict=zd)
                    try:
                        o = obj.decompress(chunk)
                        print(f"    wbits={wbits} dict={'yes' if zd else 'no'} -> {len(o)} bytes (partial)")
                    except zlib.error as exc:
                        print(f"    wbits={wbits} dict={'yes' if zd else 'no'} -> ERR {exc}")
            break
        dict_bytes = out


if __name__ == "__main__":
    main()
