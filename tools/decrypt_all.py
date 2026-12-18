#!/usr/bin/env python3
"""Batch-decrypt the encrypted text assets in analysis/extracted.

Only the script/text payloads are encrypted by the client (12-byte repeating
XOR, see tools/kog_decrypt.py).  Meshes (.x/.y), textures (.tga/.dds),
sounds (.ogg/.wav), the plain-text XET/TET scripts and every binary blob are
stored verbatim and must NOT be run through the keystream.
"""
from __future__ import annotations

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kog_decrypt import decrypt  # noqa: E402

SRC = "analysis/extracted"
DST = "analysis/decrypted"

# The only payload types the client runs through the KOG keystream.
ENCRYPTED_EXT = {".lua", ".txt"}


def main():
    os.makedirs(DST, exist_ok=True)
    n = 0
    copied = 0
    for name in sorted(os.listdir(SRC)):
        src = os.path.join(SRC, name)
        if not os.path.isfile(src):
            continue
        ext = os.path.splitext(name)[1].lower()
        with open(src, "rb") as fh:
            raw = fh.read()
        if ext in ENCRYPTED_EXT:
            out = decrypt(raw)
        else:
            out = raw
            copied += 1
        with open(os.path.join(DST, name), "wb") as fh:
            fh.write(out)
        n += 1
    print(f"processed {n} files -> {DST} "
          f"({n - copied} decrypted, {copied} verbatim)")


if __name__ == "__main__":
    main()
