#!/usr/bin/env python3
"""Checks a constant of the native binary against the Hex-Rays body.

The script maps a virtual address of `x2.exe` onto the file, prints the
machine code around it and the float values of the `.rdata` entries the code
refers to.  It is the tie-breaker when the decompiler and a hand read of the
bytes disagree.
"""
from __future__ import annotations

import argparse
import struct
from pathlib import Path

IMAGE_SCN_MEM_READ = 0x40000000


class Image:
    def __init__(self, path: Path) -> None:
        self.data = path.read_bytes()
        self.pe_offset = struct.unpack_from("<I", self.data, 0x3C)[0]
        assert self.data[self.pe_offset : self.pe_offset + 4] == b"PE\0\0"
        coff = self.pe_offset + 4
        self.machine, self.section_count = struct.unpack_from("<HH", self.data, coff)
        optional_size = struct.unpack_from("<H", self.data, coff + 16)[0]
        self.optional_offset = coff + 20
        self.image_base = struct.unpack_from("<I", self.data, self.optional_offset + 28)[0]
        self.section_offset = self.optional_offset + optional_size
        self.sections = []
        for index in range(self.section_count):
            offset = self.section_offset + index * 40
            name = self.data[offset : offset + 8].rstrip(b"\0").decode("ascii")
            virtual_size, virtual_address, raw_size, raw_pointer = struct.unpack_from(
                "<IIII", self.data, offset + 8
            )
            self.sections.append(
                {
                    "name": name,
                    "vsize": virtual_size,
                    "vaddr": virtual_address,
                    "raw_size": raw_size,
                    "raw": raw_pointer,
                }
            )

    def section_of(self, rva: int) -> dict | None:
        for section in self.sections:
            size = max(section["vsize"], section["raw_size"])
            if section["vaddr"] <= rva < section["vaddr"] + size:
                return section
        return None

    def offset_of(self, rva: int) -> int:
        section = self.section_of(rva)
        if section is None:
            raise KeyError(f"no section holds rva 0x{rva:X}")
        return section["raw"] + (rva - section["vaddr"])

    def bytes_at(self, rva: int, length: int) -> bytes:
        start = self.offset_of(rva)
        return self.data[start : start + length]

    def float_at(self, rva: int) -> float:
        return struct.unpack("<f", self.bytes_at(rva, 4))[0]

    def double_at(self, rva: int) -> float:
        return struct.unpack("<d", self.bytes_at(rva, 8))[0]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("image")
    parser.add_argument("--rva", type=lambda v: int(v, 0), required=True)
    parser.add_argument("--length", type=int, default=64)
    parser.add_argument(
        "--data-rva",
        type=lambda v: int(v, 0),
        action="append",
        default=[],
        help="an address in the image whose float value is printed",
    )
    args = parser.parse_args()

    image = Image(Path(args.image))
    print(f"image base 0x{image.image_base:08X}")
    for section in image.sections:
        print(
            f"  {section['name']:<9} rva 0x{section['vaddr']:08X}"
            f" vsize 0x{section['vsize']:08X} raw 0x{section['raw']:08X}"
        )

    code = image.bytes_at(args.rva, args.length)
    print(f"\nbytes at rva 0x{args.rva:08X}:")
    for offset in range(0, len(code), 16):
        chunk = code[offset : offset + 16]
        hexed = " ".join(f"{byte:02X}" for byte in chunk)
        print(f"  0x{args.rva + offset:08X}  {hexed}")

    for rva in args.data_rva:
        section = image.section_of(rva)
        where = section["name"] if section else "?"
        print(
            f"\nfloat  at rva 0x{rva:08X} ({where}) = {image.float_at(rva)!r}"
        )
        print(f"double at rva 0x{rva:08X} ({where}) = {image.double_at(rva)!r}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
