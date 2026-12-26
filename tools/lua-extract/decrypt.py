#!/usr/bin/env python3
"""Decrypt KOG script files: .lua/.LUA (Lua 5.1 bytecode) and .txt (particle/XMesh defs).

Cipher: XOR with a 12-byte key, cycling every 12 bytes. Key derived from
sub_40FE30 in data/x2.exe.c (dwords 0xC6F8AA02, 642231260, 0x9800BBEF, little-endian).

Usage: python3 tools/lua-extract/decrypt.py [src_dir=extracted] [dst_dir=decrypted]
Output names are basenames (as before); collisions are reported.
"""
import os, sys, glob

KEY = bytes([0x02, 0xAA, 0xF8, 0xC6, 0xDC, 0xAB, 0x47, 0x26, 0xEF, 0xBB, 0x00, 0x98])
LUA_HEADER = bytes([0x1B, 0x4C, 0x75, 0x61, 0x51])


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else 'extracted'
    dst = sys.argv[2] if len(sys.argv) > 2 else 'decrypted'
    os.makedirs(dst, exist_ok=True)
    n = bad = coll = 0
    seen = set()
    for f in glob.glob(os.path.join(src, '**', '*'), recursive=True):
        if not os.path.isfile(f):
            continue
        ext = os.path.splitext(f)[1]
        if ext.lower() not in ('.lua', '.txt'):
            continue
        data = open(f, 'rb').read()
        out = bytes(c ^ KEY[i % 12] for i, c in enumerate(data))
        name = os.path.basename(f)
        if ext.lower() == '.lua' and not out.startswith(LUA_HEADER):
            bad += 1
        if name in seen:
            coll += 1
        seen.add(name)
        open(os.path.join(dst, name), 'wb').write(out)
        n += 1
    print(f'decrypted={n} bad_lua_header={bad} basename_collisions={coll}')


if __name__ == '__main__':
    main()
