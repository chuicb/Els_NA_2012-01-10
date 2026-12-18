#!/usr/bin/env python3
"""Parse KOG GC TEAM MASSFILE (KOM) archive format v0.3.

Layout (little-endian):
  0x00 magic "KOG GC TEAM MASSFILE V.0.3"  (null padded)
  0x30 16 bytes reserved
  0x40 uint32 fileCount
  0x44 uint32 version
  0x48 uint32 timeStamp
  0x4C uint32 unknown
  0x50 uint32 manifestSize (xml length in bytes)
  0x54 manifest XML (utf-8)
  then file payloads (per-file, possibly compressed)
"""
import struct
import sys
import zlib


def parse(path, verbose=True):
    with open(path, 'rb') as fh:
        data = fh.read()
    magic = data[0:32].rstrip(b'\x00').decode('ascii', 'replace')
    count, version, ts, unk, msize = struct.unpack_from('<5I', data, 0x40)
    manifest = data[0x54:0x54 + msize]
    out = {
        'path': path,
        'magic': magic,
        'count': count,
        'version': version,
        'timestamp': ts,
        'unknown': unk,
        'manifest_size': msize,
        'manifest': manifest,
        'data_offset': 0x54 + msize,
        'total': len(data),
    }
    return out


def main():
    for path in sys.argv[1:]:
        r = parse(path)
        print(f"== {path}")
        print(f"   magic={r['magic']!r} count={r['count']} ver={r['version']} "
              f"ts=0x{r['timestamp']:08x} unk=0x{r['unknown']:08x} "
              f"manifest={r['manifest_size']} dataoff=0x{r['data_offset']:x} total={r['total']}")
        print(r['manifest'].decode('utf-8', 'replace')[:4000])


if __name__ == '__main__':
    main()
