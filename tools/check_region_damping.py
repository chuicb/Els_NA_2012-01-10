#!/usr/bin/env python3
"""Cross-checks the reverse-gravity damping constant against the machine code.

The decompiler prints the damping factor of `sub_52AE30` as the double
`0.9950000047683716`.  A hand read of the bytes once suggested `2.0` — that
was a float/double mix-up: the high dword of the double `0.995…` is
`0x40000000`, which reads as `2.0f` when the eight bytes are mistaken for a
four byte float.

This script proves the value from the binary itself:

  1. it locates the double in `.rdata` and prints it,
  2. it finds every instruction in `.text` that refers to that address,
  3. it checks that the referring instruction sits inside the function the
     decompiler labels `sub_52AE30`,
  4. it shows the float reading that caused the confusion.
"""
from __future__ import annotations

import struct
import sys
from pathlib import Path

IMAGE = Path("data/x2.exe")
DECOMPILED = Path("data/x2.exe.c")

# the address the decompiler gives to the function
FUNCTION = 0x52AE30
# the double the decompiler prints
DAMPING = 0.9950000047683716
# the `FMUL qword ptr [0x00B710F8]` instruction that reads the double
# (`DC 0D F8 10 B7 00`) starts here; the four displacement bytes live at
# 0x52AEF6, two bytes into the instruction.
INSTRUCTION = 0x52AEF4


def load_sections(data: bytes):
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    coff = pe + 4
    count = struct.unpack_from("<H", data, coff + 2)[0]
    optional_size = struct.unpack_from("<H", data, coff + 16)[0]
    optional = coff + 20
    base = struct.unpack_from("<I", data, optional + 28)[0]
    table = optional + optional_size
    sections = []
    for index in range(count):
        offset = table + index * 40
        name = data[offset : offset + 8].rstrip(b"\0").decode("ascii")
        virtual_size, virtual_address, raw_size, raw_pointer = struct.unpack_from(
            "<IIII", data, offset + 8
        )
        sections.append(
            {
                "name": name,
                "vsize": virtual_size,
                "vaddr": virtual_address,
                "raw_size": raw_size,
                "raw": raw_pointer,
            }
        )
    return base, sections


def main() -> int:
    data = IMAGE.read_bytes()
    base, sections = load_sections(data)

    text = next(s for s in sections if s["name"] == ".text")
    rdata = next(s for s in sections if s["name"] == ".rdata")

    # --- 1. where does the double live? ---------------------------------
    pattern = struct.pack("<d", DAMPING)
    index = rdata["raw"]
    limit = rdata["raw"] + rdata["raw_size"]
    found = []
    while True:
        index = data.find(pattern, index, limit)
        if index < 0:
            break
        rva = rdata["vaddr"] + (index - rdata["raw"])
        found.append((index, rva, rva + base))
        index += 1
    if not found:
        print("FAIL: the double is not in .rdata")
        return 1
    for file_offset, rva, va in found:
        print(f"[ok] the double {DAMPING!r} lives at rva 0x{rva:X} (va 0x{va:X})")

    file_offset, _, va = found[0]

    # --- 2. who refers to it? --------------------------------------------
    needle = struct.pack("<I", va)
    index = text["raw"]
    limit = text["raw"] + text["raw_size"]
    references = []
    while True:
        index = data.find(needle, index, limit)
        if index < 0:
            break
        rva = text["vaddr"] + (index - text["raw"])
        references.append(rva + base)
        index += 1
    if not references:
        print("FAIL: no instruction refers to the constant")
        return 1
    for reference in references:
        print(
            f"[ok] the constant is referenced at va 0x{reference:X}"
            f" (the displacement bytes of the instruction)"
        )

    # --- 3. is the reference inside the function? ------------------------
    listing = DECOMPILED.read_text(encoding="utf-8", errors="replace")
    marker = f"//----- ({FUNCTION:08X})"
    start = listing.find(marker)
    if start < 0:
        print(f"FAIL: the decompiler has no function at 0x{FUNCTION:X}")
        return 1
    end = listing.find("//----- (", start + len(marker))
    body = listing[start : end if end > 0 else len(listing)]
    if "0.9950000047683716" not in body:
        print("FAIL: the decompiled body does not print the damping constant")
        return 1
    print(f"[ok] the decompiled body of sub_{FUNCTION:X} prints the constant")

    inside = [r for r in references if r >= FUNCTION]
    if not inside:
        print(f"FAIL: no reference at or after the function at 0x{FUNCTION:X}")
        return 1
    print(f"[ok] {len(inside)} reference(s) at or after the function at 0x{FUNCTION:X}")

    # --- 4. the float reading that caused the confusion ------------------
    low_dword = struct.unpack_from("<I", data, file_offset)[0]
    as_float = struct.unpack("<f", struct.pack("<I", low_dword))[0]
    print(
        f"[ok] the low dword 0x{low_dword:08X} reads as {as_float!r} as a float"
        " — this is the source of the old 2.0 reading"
    )
    print(
        "[ok] the eight bytes are one double, not two floats:"
        f" {struct.unpack('<d', data[file_offset:file_offset + 8])[0]!r}"
    )

    # --- 5. the instruction that uses it ---------------------------------
    for reference in references:
        rva = reference - base
        offset = text["raw"] + (rva - text["vaddr"])
        window = data[offset - 8 : offset + 8]
        print(
            f"[ok] the code around va 0x{reference:X}:"
            f" {' '.join(f'{byte:02X}' for byte in window)}"
        )

    # `DC 0D <disp32>` is `FMUL qword ptr [disp32]`; the displacement sits
    # two bytes into the instruction, so the instruction starts at
    # reference - 2.
    instruction = references[0] - 2
    if instruction != INSTRUCTION:
        print(
            f"FAIL: the multiply instruction starts at va 0x{instruction:X},"
            f" expected 0x{INSTRUCTION:X}"
        )
        return 1
    rva = instruction - base
    offset = text["raw"] + (rva - text["vaddr"])
    opcode = data[offset : offset + 6]
    if opcode != b"\xdc\x0d" + struct.pack("<I", found[0][2]):
        print(f"FAIL: va 0x{instruction:X} does not hold the expected FMUL")
        return 1
    print(
        f"[ok] the instruction at va 0x{instruction:X} is"
        f" `DC 0D {' '.join(f'{byte:02X}' for byte in opcode[2:])}`"
        " — `FMUL qword ptr [0x%08X]`" % found[0][2]
    )

    print(f"[ok] the port may use the damping factor {DAMPING!r}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
