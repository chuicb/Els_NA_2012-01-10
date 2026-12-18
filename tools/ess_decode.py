#!/usr/bin/env python3
"""Decode an Elsword ESSL (.ess) script.

The file is UTF-16LE with BOM. Every code unit of the payload is XORed with
0x10, except the BOM (0xFFFE) and the CR/LF (0x000D/0x000A) which are kept
verbatim.  CR/LF are the only characters that survive the transform, which
is why the file still looks line-structured.
"""
from __future__ import annotations

import sys

KEY = 0x10


def decode(raw: bytes) -> str:
    if raw[:2] == b"\xff\xfe":
        body = raw[2:]
        bom = "﻿"
    else:
        body = raw
        bom = ""
    if len(body) % 2:
        body = body[:-1]
    units = []
    for i in range(0, len(body), 2):
        u = body[i] | (body[i + 1] << 8)
        if u in (0x000D, 0x000A):
            units.append(u)
        else:
            units.append(u ^ KEY)
    return bom + "".join(chr(u) for u in units)


def main():
    src = sys.argv[1]
    dst = sys.argv[2] if len(sys.argv) > 2 else None
    with open(src, "rb") as fh:
        raw = fh.read()
    text = decode(raw)
    if dst:
        with open(dst, "w", encoding="utf-8") as fh:
            fh.write(text)
        print(f"wrote {dst} ({len(text)} chars)")
    else:
        sys.stdout.write(text)


if __name__ == "__main__":
    main()
