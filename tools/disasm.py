#!/usr/bin/env python3
"""Disassembles functions of `x2.exe` straight from the binary.

The Hex-Rays export `data/x2.exe.c` is the readable source of truth, but it
hides the register level details: which constant is loaded from where, how
the floating point unit is used and where a function really ends.

This tool

  1. maps the virtual address of the Hex-Rays listing onto the file,
  2. disassembles the bytes with capstone (32 bit, little endian), and
  3. prints the instructions together with the comments the decompiler
     suggests.

    python3 tools/disasm.py 0x52AE30
    python3 tools/disasm.py 0x52AE30 --count 80
    python3 tools/disasm.py --constants 0xB710F8

Capstone is optional: without it the tool only prints the raw bytes.
"""
from __future__ import annotations

import argparse
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
IMAGE = ROOT / "data" / "x2.exe"
DECOMPILED = ROOT / "data" / "x2.exe.c"

try:  # pragma: no cover - the tool degrades gracefully
    from capstone import CS_ARCH_X86, CS_MODE_32, Cs

    HAVE_CAPSTONE = True
except ImportError:  # pragma: no cover
    HAVE_CAPSTONE = False


class Image:
    """A read only view of the PE image."""

    def __init__(self, path: Path) -> None:
        self.data = path.read_bytes()
        pe = struct.unpack_from("<I", self.data, 0x3C)[0]
        if self.data[pe : pe + 4] != b"PE\0\0":
            raise ValueError("not a PE image")
        coff = pe + 4
        count = struct.unpack_from("<H", self.data, coff + 2)[0]
        optional_size = struct.unpack_from("<H", self.data, coff + 16)[0]
        optional = coff + 20
        self.base = struct.unpack_from("<I", self.data, optional + 28)[0]
        table = optional + optional_size
        self.sections: dict[str, tuple[int, int, int, int]] = {}
        self.order: list[str] = []
        for index in range(count):
            offset = table + index * 40
            name = self.data[offset : offset + 8].rstrip(b"\0").decode("ascii")
            virtual_size, virtual_address, raw_size, raw_pointer = struct.unpack_from(
                "<IIII", self.data, offset + 8
            )
            self.sections[name] = (virtual_address, virtual_size, raw_pointer, raw_size)
            self.order.append(name)

    def section_of(self, rva: int) -> str | None:
        for name in self.order:
            virtual_address, virtual_size, raw_pointer, raw_size = self.sections[name]
            if virtual_address <= rva < virtual_address + max(virtual_size, raw_size):
                return name
        return None

    def offset_of(self, rva: int) -> int:
        for name in self.order:
            virtual_address, virtual_size, raw_pointer, raw_size = self.sections[name]
            if virtual_address <= rva < virtual_address + max(virtual_size, raw_size):
                return raw_pointer + (rva - virtual_address)
        raise KeyError(f"no section holds rva 0x{rva:X}")

    def bytes_at(self, va: int, length: int) -> bytes:
        start = self.offset_of(va - self.base)
        return self.data[start : start + length]

    def float_at(self, va: int) -> float:
        return struct.unpack("<f", self.bytes_at(va, 4))[0]

    def double_at(self, va: int) -> float:
        return struct.unpack("<d", self.bytes_at(va, 8))[0]


def listing_body(address: int) -> str:
    """The Hex-Rays body of the function that starts at `address`."""
    if not DECOMPILED.exists():
        return ""
    text = DECOMPILED.read_text(encoding="utf-8", errors="replace")
    marker = f"//----- ({address:08X})"
    start = text.find(marker)
    if start < 0:
        return ""
    end = text.find("//----- (", start + len(marker))
    return text[start : end if end > 0 else len(text)]


def next_function(text: str, address: int) -> int | None:
    """The address of the function that follows `address` in the listing."""
    marker = f"//----- ({address:08X})"
    start = text.find(marker)
    if start < 0:
        return None
    end = text.find("//----- (", start + len(marker))
    if end < 0:
        return None
    return int(text[end + len("//----- (") : end + len("//----- (") + 8], 16)


def disassemble(image: Image, address: int, count: int) -> None:
    print(f"=== disassembly of va 0x{address:08X} ===\n")
    if not HAVE_CAPSTONE:
        print("capstone is not installed — printing the raw bytes only\n")
        for offset in range(0, count, 16):
            chunk = image.bytes_at(address, count)[offset : offset + 16]
            hexed = " ".join(f"{byte:02X}" for byte in chunk)
            print(f"  0x{address + offset:08X}  {hexed}")
        return

    engine = Cs(CS_ARCH_X86, CS_MODE_32)
    engine.detail = False
    code = image.bytes_at(address, count)
    for instruction in engine.disasm(code, address):
        print(f"  0x{instruction.address:08X}  {instruction.bytes.hex():<24}"
              f"  {instruction.mnemonic:<8} {instruction.op_str}")


def constants(image: Image, address: int) -> None:
    """Prints the float and double at a data address."""
    section = image.section_of(address - image.base) or "?"
    print(f"  rva 0x{address - image.base:08X} ({section})")
    print(f"    float  {image.float_at(address)!r}")
    print(f"    double {image.double_at(address)!r}")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("address", nargs="?", type=lambda v: int(v, 0))
    parser.add_argument("--count", type=int, default=160)
    parser.add_argument(
        "--constants",
        type=lambda v: int(v, 0),
        action="append",
        default=[],
        help="print the float and the double at a data address",
    )
    parser.add_argument("--body", action="store_true", help="print the Hex-Rays body")
    parser.add_argument("--next", action="store_true", help="print the next function")
    args = parser.parse_args()

    image = Image(IMAGE)

    for address in args.constants:
        constants(image, address)

    if args.address is None:
        return 0

    print()
    disassemble(image, args.address, args.count)

    if args.body:
        body = listing_body(args.address)
        if body:
            print(f"\n=== Hex-Rays body of 0x{args.address:08X} ===\n")
            print(body)
    if args.next:
        text = DECOMPILED.read_text(encoding="utf-8", errors="replace")
        following = next_function(text, args.address)
        print(f"\nnext function: {following if following else '-'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
