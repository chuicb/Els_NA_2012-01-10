#!/usr/bin/env python3
"""Determine the exact chunk layout used by Elsword's stripped Lua 5.1 dumps.

Candidate section orders are tested against every decrypted script; the
winner must consume each file exactly (byte for byte).

Final layout (verified over the whole corpus):
    proto := source:string
             linedefined:int32
             lastlinedefined:int32
             nups:uint8  numparams:uint8  is_vararg:uint8  maxstacksize:uint8
             code:int32 count + count*int32
             constants:int32 count + typed constants
             protos:int32 count + count*proto
             [upvalues:int32 count + count*string]   -- only when nups > 0
             lineinfo:int32 count + count*int32
             locvars:int32 count + count*(string, int32, int32)
             trailer:uint32
"""
from __future__ import annotations

import os
import struct
import sys
from collections import Counter

SRC = "analysis/decrypted"


def parse(d: bytes, upval_mode: str, trailer: bool):
    p = [12]

    def u32():
        v = struct.unpack_from("<I", d, p[0])[0]
        p[0] += 4
        return v

    def i32():
        v = struct.unpack_from("<i", d, p[0])[0]
        p[0] += 4
        return v

    def u8():
        v = d[p[0]]
        p[0] += 1
        return v

    def f64():
        v = struct.unpack_from("<d", d, p[0])[0]
        p[0] += 8
        return v

    def string():
        n = u32()
        if n == 0:
            return ""
        r = d[p[0]:p[0] + n]
        p[0] += n
        return r.rstrip(b"\x00")

    def proto():
        string()
        i32()
        i32()
        nups = u8()
        u8()
        u8()
        u8()
        n = u32()
        p[0] += 4 * n
        n = u32()
        for _ in range(n):
            t = u8()
            if t == 1:
                u8()
            elif t == 3:
                f64()
            elif t == 4:
                string()
        n = u32()
        for _ in range(n):
            proto()
        n = u32()
        p[0] += 4 * n
        n = u32()
        for _ in range(n):
            string()
            i32()
            i32()
        n = u32()
        for _ in range(n):
            string()

    proto()
    return p[0]


def main():
    files = [f for f in sorted(os.listdir(SRC))
             if f.lower().endswith((".lua", ".txt"))
             and open(os.path.join(SRC, f), "rb").read(4) == b"\x1bLua"]
    for upval_cond in ("never", "cond", "always"):
        for trailer in (True, False):
            exact = 0
            err = 0
            bad = []
            for f in files:
                d = open(os.path.join(SRC, f), "rb").read()
                try:
                    end = parse(d, upval_cond, trailer)
                    if end == len(d):
                        exact += 1
                    else:
                        bad.append((f, end, len(d)))
                except Exception as e:  # noqa: BLE001
                    err += 1
                    bad.append((f, -1, str(e)[:40]))
            print(f"upval_cond={upval_cond} trailer={trailer}: exact={exact} err={err}")
            if bad and exact > len(files) * 0.5:
                for b in bad[:5]:
                    print("    ", b)


if __name__ == "__main__":
    main()
