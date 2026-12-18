#!/usr/bin/env python3
"""Decrypt Elsword NA (2012-01-10) packaged assets.

The client decrypts every resource blob with a fixed 12-byte repeating XOR
keystream derived from three 32-bit seeds (see `sub_40FE30` in the Hex-Rays
export of x2.exe):

    key dwords (LE) : 0xC6F8AA02, 0x2647ABDC, 0x9800BBEF
    key bytes       : 02 AA F8 C6 DC AB 47 26 EF BB 00 98

The keystream is applied to 4-byte chunks, cycling through the three dwords.
The trailing 0..3 bytes of a blob are decrypted with the same key window as the
final (partial) chunk they belong to.

`general.ess` is a different, much simpler case: a UTF-16LE text file whose
code units are XORed with 0x10 (CR/LF are preserved verbatim).  See
tools/ess_decode.py.
"""
from __future__ import annotations

import struct
import sys

KEY_DWORDS = (0xC6F8AA02, 642231260, 0x9800BBEF)
KEY = b"".join(struct.pack("<I", w) for w in KEY_DWORDS)


def decrypt(data: bytes) -> bytes:
    n = len(data)
    out = bytearray(data)
    for i in range((n + 3) >> 2):
        off = (i % 3) * 4
        base = i * 4
        for j in range(4):
            if base + j >= n:
                break
            out[base + j] = data[base + j] ^ KEY[off + j]
    return bytes(out)


def main():
    for path in sys.argv[1:]:
        with open(path, "rb") as fh:
            raw = fh.read()
        dec = decrypt(raw)
        if len(sys.argv) > 2:
            with open(sys.argv[2], "wb") as fh:
                fh.write(dec)
            print(f"{path} -> {sys.argv[2]} ({len(dec)} bytes)")
        else:
            sys.stdout.buffer.write(dec)


if __name__ == "__main__":
    main()
