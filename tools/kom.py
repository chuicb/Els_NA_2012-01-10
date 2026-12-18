#!/usr/bin/env python3
"""KOG GC TEAM MASSFILE (KOM) v0.3 reader.

Header (little-endian, 0x48 bytes):
  0x00  char[32] magic "KOG GC TEAM MASSFILE V.0.3."
  0x20  16 bytes reserved (zero)
  0x30  uint32 reserved (0)
  0x34  uint32 fileCount
  0x38  uint32 version
  0x3C  uint32 timestamp1
  0x40  uint32 timestamp2
  0x44  uint32 manifestLength
  0x48  manifest XML (utf-8)
  0x48+manifestLength .. EOF : concatenated zlib streams, one per file,
                                in manifest order.
"""
from __future__ import annotations

import binascii
import os
import re
import struct
import sys
import zlib

MAGIC = b"KOG GC TEAM MASSFILE V.0.3."
HEADER_SIZE = 0x48

_ENTRY_RE = re.compile(
    r'<File\s+Name="(?P<name>[^"]*)"\s+Size="(?P<size>\d+)"\s+'
    r'CompressedSize="(?P<csize>\d+)"\s+Checksum="(?P<checksum>[0-9a-fA-F]+)"\s+'
    r'FileTime="(?P<ftime>[0-9a-fA-F]+)"\s+Algorithm="(?P<algo>\d+)"\s*/>'
)


class KomEntry:
    __slots__ = ("name", "size", "csize", "checksum", "ftime", "algo", "offset")

    def __init__(self, name, size, csize, checksum, ftime, algo):
        self.name = name
        self.size = size
        self.csize = csize
        self.checksum = int(checksum, 16)
        self.ftime = int(ftime, 16)
        self.algo = algo
        self.offset = -1

    def __repr__(self):
        return f"<KomEntry {self.name!r} size={self.size} csize={self.csize} off=0x{self.offset:x}>"


class Kom:
    def __init__(self, path: str):
        self.path = path
        with open(path, "rb") as fh:
            self.raw = fh.read()
        if not self.raw.startswith(MAGIC):
            raise ValueError(f"not a KOM archive: {path}")
        self.count, self.version, self.ts1, self.ts2, self.manifest_len = struct.unpack_from(
            "<5I", self.raw, 0x34
        )
        self.manifest = self.raw[HEADER_SIZE:HEADER_SIZE + self.manifest_len].decode("utf-8", "replace")
        self.entries: list[KomEntry] = [
            KomEntry(m["name"], int(m["size"]), int(m["csize"]), m["checksum"], m["ftime"], int(m["algo"]))
            for m in _ENTRY_RE.finditer(self.manifest)
        ]
        self._payload_start = HEADER_SIZE + self.manifest_len

    # -- payload access -------------------------------------------------
    def iter_raw_payloads(self):
        """Yield (entry, raw_compressed_bytes) pairs, in manifest order."""
        pos = self._payload_start
        for e in self.entries:
            blob = self.raw[pos:pos + e.csize]
            yield e, blob
            pos += e.csize

    def extract(self, outdir: str, only: str | None = None, verify: bool = False):
        os.makedirs(outdir, exist_ok=True)
        pos = self._payload_start
        written = 0
        for e in self.entries:
            blob = self.raw[pos:pos + e.csize]
            pos += e.csize
            if only and only.lower() not in e.name.lower():
                continue
            if e.algo == 0:
                try:
                    data = zlib.decompress(blob)
                except zlib.error:
                    data = zlib.decompressobj().decompress(blob)
            else:
                data = blob
            if verify and (binascii.crc32(data) & 0xFFFFFFFF) != e.checksum:
                print(f"  !! checksum mismatch {e.name}", file=sys.stderr)
            dest = os.path.join(outdir, e.name.replace("\\", "/"))
            os.makedirs(os.path.dirname(dest) or outdir, exist_ok=True)
            with open(dest, "wb") as fh:
                fh.write(data)
            written += 1
        return written


def main():
    mode = sys.argv[1]
    if mode == "manifest":
        for path in sys.argv[2:]:
            k = Kom(path)
            print(f"== {os.path.basename(path)} files={len(k.entries)} manifest={k.manifest_len} "
                  f"ver={k.version} ts=0x{k.ts1:08x}")
            for e in k.entries:
                print(f"   {e.name}\t{e.size}\t{e.csize}\t{e.checksum:08x}")
    elif mode == "extract":
        out = sys.argv[2]
        only = sys.argv[3] if len(sys.argv) > 3 else None
        for path in sys.argv[4:]:
            k = Kom(path)
            n = k.extract(out, only=only)
            print(f"{os.path.basename(path)}: {n} files")


if __name__ == "__main__":
    main()
