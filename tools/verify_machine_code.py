#!/usr/bin/env python3
"""Verify the physics port against the *machine code* of `x2.exe`.

`tools/verify_physics_port.py` compares the port with the Hex-Rays listing.
This tool goes one level deeper: it disassembles the binary and checks that
the instructions the port relies on are really there.

For every ported function the table below names the instructions that carry
the meaning of the port — a stride, an offset, a literal, a comparison — and
the reason why the instruction matters.  A check fails when the instruction
is missing from the function or when the function is not in the binary at
all.

Capstone is optional; without it the tool reports that it was skipped.
"""
from __future__ import annotations

import re
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
IMAGE = ROOT / "data" / "x2.exe"
DECOMPILED = ROOT / "data" / "x2.exe.c"

try:  # pragma: no cover - optional dependency
    from capstone import CS_ARCH_X86, CS_MODE_32, Cs

    HAVE_CAPSTONE = True
except ImportError:  # pragma: no cover
    HAVE_CAPSTONE = False


class Image:
    def __init__(self, path: Path) -> None:
        self.data = path.read_bytes()
        pe = struct.unpack_from("<I", self.data, 0x3C)[0]
        coff = pe + 4
        count = struct.unpack_from("<H", self.data, coff + 2)[0]
        optional_size = struct.unpack_from("<H", self.data, coff + 16)[0]
        optional = coff + 20
        self.base = struct.unpack_from("<I", self.data, optional + 28)[0]
        table = optional + optional_size
        self.sections: list[tuple[str, int, int, int, int]] = []
        for index in range(count):
            offset = table + index * 40
            name = self.data[offset : offset + 8].rstrip(b"\0").decode("ascii")
            virtual_size, virtual_address, raw_size, raw_pointer = struct.unpack_from(
                "<IIII", self.data, offset + 8
            )
            self.sections.append(
                (name, virtual_address, virtual_size, raw_pointer, raw_size)
            )

    def offset_of(self, va: int) -> int:
        rva = va - self.base
        for _, virtual_address, virtual_size, raw_pointer, raw_size in self.sections:
            if virtual_address <= rva < virtual_address + max(virtual_size, raw_size):
                return raw_pointer + (rva - virtual_address)
        raise KeyError(f"no section holds va 0x{va:X}")

    def bytes_at(self, va: int, length: int) -> bytes:
        start = self.offset_of(va)
        return self.data[start : start + length]


def listing_functions(text: str) -> dict[int, int]:
    """The start address of every function and the start of the next one."""
    marks = [int(value, 16) for value in re.findall(r"^//----- \(([0-9A-F]{8})\)", text, re.M)]
    return {marks[i]: marks[i + 1] for i in range(len(marks) - 1)}


# The functions of the port, with the instructions that carry their meaning.
CHECKS: dict[str, list[tuple[str, str]]] = {
    "sub_640B10": [
        ("sar eax, 4", "the element count is the byte size divided by 16"),
        ("add ecx, 0x10", "the modifier elements are 16 bytes apart"),
        ("fcom dword ptr [ecx - 4]", "the enable flag sits at element + 4"),
        ("fld dword ptr [ecx]", "the value sits at element + 8"),
        ("fmul dword ptr [ebp - 4]", "the running product is multiplied"),
    ],
    "sub_6415B0": [
        ("lea esi, [ecx + 0x2b4]", "the speed record starts at float 173"),
        ("fcomp dword ptr [esi + 0x58]", "the alternate speed switch is float 195"),
        ("fld dword ptr [esi + 0x5c]", "the alternate speed is float 196"),
        ("fld dword ptr [esi + 0x30]", "the base speed is float 185"),
        ("fmul dword ptr [esi + 0x20]", "the speed is multiplied by float 177"),
        ("fcomp dword ptr [esi + 0x38]", "the second switch is float 187"),
        ("fmul dword ptr [esi + 0x3c]", "the second factor is float 188"),
        ("call 0x640b10", "the modifier product is part of the walk speed"),
    ],
    "sub_52AE30": [
        ("fcomp dword ptr [esi]", "the lifetime sits at element + 0"),
        ("cmp eax, dword ptr [esi + 0x18]", "the owner id sits at element + 24"),
        ("fsub dword ptr [esi + 8]", "the centre x sits at element + 8"),
        ("fsub dword ptr [esi + 0xc]", "the centre y sits at element + 12"),
        ("fsub dword ptr [esi + 0x10]", "the centre z sits at element + 16"),
        ("fld dword ptr [esi + 0x14]", "the radius sits at element + 20"),
        ("fcompp", "the radius is compared with the distance"),
        ("test ah, 5", "the comparison reads C0 and C2"),
        ("fmul qword ptr [0xb710f8]", "the damping constant is applied"),
        ("fstp dword ptr [eax + 4]", "the damped state is written back"),
    ],
    "sub_5347F0": [
        ("mov eax, dword ptr [ebx + 0x5f4]", "the end of the region vector"),
        ("mov ecx, dword ptr [ebx + 0x5f0]", "the start of the region vector"),
        ("mov eax, 0x92492493", "the magic number for the division by 28"),
        ("sar edx, 4", "the shift that completes the division by 28"),
    ],
    "sub_52EFC0": [
        ("fcom dword ptr [esi]", "the lifetime of the region is tested"),
        ("test ah, 1", "the test reads C0"),
    ],
    "sub_47BE90": [
        ("fld dword ptr [esi + 0x30]", "the end point starts at float 12"),
        ("fsub dword ptr [esi + 0x24]", "the start point starts at float 9"),
        ("fld dword ptr [esi + 0x34]", "the end point continues at float 13"),
        ("fsub dword ptr [esi + 0x28]", "the start point continues at float 10"),
        ("fld dword ptr [esi + 0x38]", "the end point continues at float 14"),
        ("fsub dword ptr [esi + 0x2c]", "the start point continues at float 11"),
        ("lea edi, [esi + 0x3c]", "the derived vector starts at float 15"),
    ],
    "sub_47A150": [
        ("cmp dword ptr [edi + 0x38], 8", "the first point name is a wstring at +0x24"),
        ("lea eax, [edi + 0x24]", "the buffer of the first point name starts at +0x24"),
        ("mov dword ptr [eax + 0x10], 0", "the length of the name is cleared at +0x34"),
        ("mov dword ptr [edi + 0x74], eax", "the first point triple starts at +0x74"),
        ("mov dword ptr [edi + 0x78], ecx", "the first point triple continues at +0x78"),
        ("mov dword ptr [edi + 0x7c], edx", "the first point triple ends at +0x7c"),
    ],
    "sub_47A220": [
        ("cmp dword ptr [edi + 0x54], 8", "the second point name is a wstring at +0x40"),
        ("lea eax, [edi + 0x40]", "the buffer of the second point name starts at +0x40"),
        ("mov dword ptr [edi + 0x80], eax", "the second point triple starts at +0x80"),
        ("mov dword ptr [edi + 0x84], ecx", "the second point triple continues at +0x84"),
        ("mov dword ptr [edi + 0x88], edx", "the second point triple ends at +0x88"),
    ],
}

FAILURES: list[str] = []
COUNT = 0


def check(condition: bool, message: str) -> None:
    global COUNT
    COUNT += 1
    if not condition:
        FAILURES.append(message)
        print(f"  FAIL  {message}")


def normalise(text: str) -> str:
    return " ".join(text.split()).lower()


def main() -> int:
    if not IMAGE.exists():
        print(f"missing {IMAGE}", file=sys.stderr)
        return 2
    if not HAVE_CAPSTONE:
        print("capstone is not installed — the machine code check is skipped")
        print("  pip install capstone")
        return 0

    text = DECOMPILED.read_text(encoding="utf-8", errors="replace")
    functions = listing_functions(text)
    image = Image(IMAGE)
    engine = Cs(CS_ARCH_X86, CS_MODE_32)

    for name, expectations in CHECKS.items():
        address = int(name.split("_")[1], 16)
        print(f"{name} — {expectations[0][1].split(' sits ')[0]}")
        if address not in functions:
            check(False, f"{name} is not in the decompiler listing")
            continue
        end = functions[address]
        code = image.bytes_at(address, end - address)
        instructions = {
            normalise(f"{ins.mnemonic} {ins.op_str}"): ins.address
            for ins in engine.disasm(code, address)
        }
        for expected, reason in expectations:
            found = expected.lower() in instructions
            check(
                found,
                f"{name}: `{expected}` is missing — {reason}",
            )
            if found:
                print(f"  ok    0x{instructions[expected.lower()]:08X}  {expected}")

    print()
    if FAILURES:
        print(f"{len(FAILURES)} of {COUNT} machine code checks FAILED")
        return 1
    print(f"all {COUNT} machine code checks passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
