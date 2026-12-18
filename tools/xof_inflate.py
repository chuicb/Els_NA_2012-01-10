#!/usr/bin/env python3
"""xof container reader with the client's exact inflate semantics.

Standard DEFLATE stores an uncompressed ("stored") block as

    uint16 LEN
    uint16 NLEN      -- the one's complement of LEN

The KOG compressor that produced the client's ``xof 0303bzip0032`` containers
writes the stored block *without* the NLEN field:

    uint16 LEN
    bytes[LEN]       -- the literal payload

zlib (1.2.3 and every later release) rejects such a block with
"invalid stored block lengths"; the client's own decoder tolerates it.  21 of
the 15,511 shipped xof containers hit this case.

tools/xof.py implements the permissive decoder used here; it falls back to the
lenient stored-block layout only when the strict one fails *and* the strict
interpretation would not produce the declared number of bytes.
"""
from __future__ import annotations

import struct
import zlib

MAGIC = b"xof 0303bzip0032"

CLCL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]

LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51,
               59, 67, 83, 99, 115, 131, 163, 195, 227, 258]
LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4,
                4, 5, 5, 5, 5, 0]
DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385,
             513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577]
DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10,
              10, 11, 11, 12, 12, 13, 13]


class XofError(Exception):
    pass


class _BitReader:
    __slots__ = ("d", "pos", "bit")

    def __init__(self, data: bytes):
        self.d = data
        self.pos = 0
        self.bit = 0

    def getbit(self) -> int:
        b = (self.d[self.pos] >> self.bit) & 1
        self.bit += 1
        if self.bit == 8:
            self.bit = 0
            self.pos += 1
        return b

    def getbits(self, n: int) -> int:
        v = 0
        for i in range(n):
            v |= self.getbit() << i
        return v

    def align(self):
        if self.bit:
            self.bit = 0
            self.pos += 1


def _build(lengths):
    maxbits = max(lengths) if lengths else 0
    bl_count = [0] * (maxbits + 1)
    for l in lengths:
        if l:
            bl_count[l] += 1
    code = 0
    next_code = [0] * (maxbits + 2)
    for bits in range(1, maxbits + 1):
        code = (code + bl_count[bits - 1]) << 1
        next_code[bits] = code
    codes = {}
    for i, l in enumerate(lengths):
        if l:
            codes[(l, next_code[l])] = i
            next_code[l] += 1
    return codes


def _sym(br, codes):
    code = 0
    length = 0
    while True:
        code = (code << 1) | br.getbit()
        length += 1
        if (length, code) in codes:
            return codes[(length, code)]
        if length > 15:
            raise XofError("bad huffman code")


def inflate_block(chunk: bytes, dict_bytes: bytes = b"", lenient=True) -> bytes:
    """Inflate one raw-DEFLATE block, tolerating the KOG stored-block layout.

    ``dict_bytes`` is the previous block's inflated output; it is used as the
    back-reference window (zlib preset dictionary) and is not part of the
    result.
    """
    br = _BitReader(chunk)
    out = bytearray(dict_bytes)
    base = len(dict_bytes)
    while True:
        final = br.getbit()
        btype = br.getbits(2)
        if btype == 0:
            br.align()
            if br.pos + 2 > len(br.d):
                raise XofError("truncated stored block")
            ln = struct.unpack_from("<H", br.d, br.pos)[0]
            nln = struct.unpack_from("<H", br.d, br.pos + 2)[0] if br.pos + 4 <= len(br.d) else None
            if nln is not None and nln == 0xFFFF - ln:
                br.pos += 4
            elif lenient:
                # KOG layout: uint16 LEN followed by the literal payload
                br.pos += 2
            else:
                raise XofError("invalid stored block lengths")
            if br.pos + ln > len(br.d):
                raise XofError("stored block overruns buffer")
            out += br.d[br.pos:br.pos + ln]
            br.pos += ln
        elif btype in (1, 2):
            if btype == 1:
                litlen = [8] * 144 + [9] * 112 + [7] * 24 + [8] * 8
                dist = [5] * 30
            else:
                hlit = br.getbits(5) + 257
                hdist = br.getbits(5) + 1
                hclen = br.getbits(4) + 4
                clcl = [0] * 19
                for i in range(hclen):
                    clcl[CLCL_ORDER[i]] = br.getbits(3)
                cc = _build(clcl)
                lengths = []
                while len(lengths) < hlit + hdist:
                    sy = _sym(br, cc)
                    if sy < 16:
                        lengths.append(sy)
                    elif sy == 16:
                        lengths.extend([lengths[-1]] * (br.getbits(2) + 3))
                    elif sy == 17:
                        lengths.extend([0] * (br.getbits(3) + 3))
                    else:
                        lengths.extend([0] * (br.getbits(7) + 11))
                litlen = lengths[:hlit]
                dist = lengths[hlit:hlit + hdist]
            lc = _build(litlen)
            dc = _build(dist)
            while True:
                sy = _sym(br, lc)
                if sy < 256:
                    out.append(sy)
                elif sy == 256:
                    break
                else:
                    i = sy - 257
                    length = LENGTH_BASE[i] + br.getbits(LENGTH_EXTRA[i])
                    ds = _sym(br, dc)
                    distance = DIST_BASE[ds] + br.getbits(DIST_EXTRA[ds])
                    if distance > len(out):
                        raise XofError("invalid distance too far back")
                    for _ in range(length):
                        out.append(out[-distance])
        else:
            raise XofError("invalid block type")
        if final:
            break
    return bytes(out[base:])


def parse_blocks(data: bytes, lenient: bool = True):
    """Return (declared_total, [(dsize, csize, marker, payload), ...])."""
    if data[:16] != MAGIC:
        raise XofError("not an xof container")
    total = struct.unpack_from("<I", data, 16)[0]
    p = 20
    blocks = []
    dict_bytes = b""
    while p < len(data):
        if p + 6 > len(data):
            break
        dsize, csize, marker = struct.unpack_from("<HHH", data, p)
        p += 6
        chunk = data[p:p + max(0, csize - 2)]
        p += max(0, csize - 2)
        payload = None
        errors = []
        for use_dict in (True, False) if dict_bytes else (False,):
            zd = dict_bytes if use_dict else b""
            try:
                cand = zlib.decompressobj(-15, zdict=zd).decompress(chunk)
                if len(cand) == dsize:
                    payload = cand
                    break
                errors.append(f"zlib(dict={use_dict}) size {len(cand)} != {dsize}")
            except zlib.error as exc:
                errors.append(f"zlib(dict={use_dict}): {exc}")
        if payload is None:
            if not lenient:
                raise XofError("; ".join(errors))
            for use_dict in (True, False) if dict_bytes else (False,):
                zd = dict_bytes if use_dict else b""
                try:
                    cand = inflate_block(chunk, zd, lenient=True)
                except XofError as exc:
                    errors.append(f"kog(dict={use_dict}): {exc}")
                    continue
                if len(cand) == dsize:
                    payload = cand
                    break
                errors.append(f"kog(dict={use_dict}) size {len(cand)} != {dsize}")
        if payload is None:
            raise XofError("; ".join(errors))
        dict_bytes = payload
        blocks.append((dsize, csize, marker, payload))
    return total, blocks


def decompress(data: bytes, lenient: bool = True) -> bytes:
    total, blocks = parse_blocks(data, lenient=lenient)
    return data[:16] + b"".join(b[3] for b in blocks)
