#!/usr/bin/env python3
"""Verify the TypeScript physics port against the original binary.

The port lives in `packages/physics/src`.  Every constant it uses has to be
recoverable from `data/x2.exe.c` — the Hex-Rays export of the 2012 NA client.
This tool

  1. reads the native binding table out of `packages/physics/src/bindings.ts`,
  2. locates each native function in `data/x2.exe.c`,
  3. asserts that the function body really contains the offsets, the literals
     and the clamp values the port claims to implement, and
  4. re-checks the numeric invariants of the extracted data.

The script exits non-zero when a check fails, so it can be used in CI.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BINDINGS_TS = ROOT / "packages" / "physics" / "src" / "bindings.ts"
LINE_TS = ROOT / "packages" / "physics" / "src" / "line.ts"
HEXRAYS = ROOT / "data" / "x2.exe.c"
ANALYSIS = ROOT / "analysis"

FAILURES: list[str] = []
CHECKS = 0


def check(condition: bool, message: str) -> None:
    global CHECKS
    CHECKS += 1
    if not condition:
        FAILURES.append(message)
        print(f"  FAIL  {message}")


def load_native_functions(path: Path) -> dict[str, str]:
    """Splits the Hex-Rays export into `{function name: body}`.

    Class members keep their qualifier (`CX2GameUnit::sub_77D030`), because
    the plain name is ambiguous across the 20 000 functions of the binary.
    The unqualified name is exposed as well, unless it is already taken.
    """
    text = path.read_text(encoding="utf-8", errors="replace")
    blocks = re.split(r"^//----- \(([0-9A-F]{8})\) -+$", text, flags=re.M)
    # blocks = [prefix, addr, body, addr, body, ...]
    out: dict[str, str] = {}
    qualified = re.compile(
        r"^.*?((?:[A-Za-z_][A-Za-z0-9_]*::)*[A-Za-z_][A-Za-z0-9_]*)\s*\("
    )
    for i in range(1, len(blocks) - 1, 2):
        body = blocks[i + 1]
        # the declaration is the first non-empty, non-comment line
        declaration = ""
        for line in body.split("\n"):
            stripped = line.strip()
            if stripped and not stripped.startswith("//"):
                declaration = stripped
                break
        match = qualified.match(declaration)
        if not match:
            continue
        name = match.group(1)
        # keep the first definition of a name
        out.setdefault(name, body)
        if "::" in name:
            out.setdefault(name.split("::")[-1], body)
    return out


def read_line_offsets(path: Path) -> dict[str, int]:
    """Extracts `LINE_FLOAT_OFFSET` out of `packages/physics/src/line.ts`."""
    text = path.read_text(encoding="utf-8")
    match = re.search(
        r"export const LINE_FLOAT_OFFSET = \{(.*?)\n\} as const;", text, flags=re.S
    )
    if not match:
        raise KeyError("LINE_FLOAT_OFFSET")
    out: dict[str, int] = {}
    for key, value in re.findall(r"(\w+):\s*(\d+)", match.group(1)):
        out[key] = int(value)
    return out


def read_bindings_ts(path: Path) -> dict[str, object]:
    """Extracts the numeric constants of the binding table."""
    text = path.read_text(encoding="utf-8")

    def block(name: str) -> str:
        match = re.search(
            rf"export const {name} = \{{(.*?)\n\}}\s*(?:as const)?;", text, flags=re.S
        )
        if not match:
            raise KeyError(name)
        return match.group(1)

    def slots(name: str) -> dict[str, int]:
        out: dict[str, int] = {}
        for key, value in re.findall(r"(\w+):\s*(-?\d+)", block(name)):
            out[key] = int(value)
        return out

    def fields(name: str) -> dict[str, dict[str, int]]:
        out: dict[str, dict[str, int]] = {}
        body = block(name)
        for key, byte, float_slot in re.findall(
            r"(\w+):\s*\{\s*byte:\s*(-?\d+),\s*floatSlot:\s*(-?\d+)\s*\}", body
        ):
            out[key] = {"byte": int(byte), "floatSlot": int(float_slot)}
        return out

    def modifier(name: str) -> dict[str, int]:
        out: dict[str, int] = {}
        for key, value in re.findall(r"(\w+):\s*(-?\d+)", block(name)):
            out[key] = int(value)
        return out

    factors = {
        "run": float(re.search(r"run:\s*([0-9.]+)", block("SPEED_FACTORS")).group(1)),
        "dash": float(re.search(r"dash:\s*([0-9.]+)", block("SPEED_FACTORS")).group(1)),
    }

    refresh = {
        key: float(value)
        for key, value in re.findall(
            r"(\w+):\s*([0-9.]+)", block("WALK_SPEED_REFRESH")
        )
    }

    limits = {
        key: float(value)
        for key, value in re.findall(
            r"(\w+):\s*(-?[0-9.]+)", block("VERTICAL_LIMITS")
        )
    }

    region = slots("REVERSE_GRAVITY_REGION")
    region_damping = float(
        re.search(r"REGION_DAMPING_FACTOR = ([0-9.]+)", text).group(1)
    )

    return {
        "unitSlots": slots("UNIT_SLOTS"),
        "initPhysicSlots": slots("INIT_PHYSIC_SLOTS"),
        "ignoreLineSpeed": int(
            re.search(r"IGNORE_LINE_SPEED_OFFSET = (\d+)", text).group(1)
        ),
        "speedFields": fields("SPEED_RECORD_FIELDS"),
        "modifier": modifier("MODIFIER_VECTOR"),
        "factors": factors,
        "refresh": refresh,
        "limits": limits,
        "region": region,
        "regionDamping": region_damping,
    }


def verify_modifier(native: dict[str, str], bindings: dict[str, object]) -> None:
    print("sub_640B10 — the modifier vector product")
    body = native["sub_640B10"]
    modifier = bindings["modifier"]  # type: ignore[index]

    check(
        ">> 4" in body,
        "the element stride is not 16 bytes (`>> 4`)",
    )
    check(
        re.search(r"\*\(this \+ 33\)", body) is not None
        and re.search(r"\*\(this \+ 34\)", body) is not None,
        "the begin/end pointers are not at DWORD 33/34",
    )
    check(
        re.search(r"\+\s*8\)", body) is not None,
        "the value is not read at element offset +8",
    )
    check(
        "> 0.0" in body,
        "the enable flag is not compared against 0",
    )
    check(
        "v5 = 1.0" in body,
        "the product does not start at 1.0",
    )
    check(modifier["elementSize"] == 16, "the port disagrees about the stride")
    check(modifier["enableOffset"] == 4, "the port disagrees about the enable offset")
    check(modifier["valueOffset"] == 8, "the port disagrees about the value offset")


def verify_walk_speed(native: dict[str, str], bindings: dict[str, object]) -> None:
    print("sub_6415B0 / sub_641550 — GetWalkSpeed")
    fields = bindings["speedFields"]  # type: ignore[index]

    body = native["sub_6415B0"]
    check(
        "this + 173" in body,
        "sub_6415B0 does not start at float slot 173",
    )
    check(
        re.search(r"this \+ 195\) > 0\.0", body) is not None,
        "the scale flag is not read from float slot 195",
    )
    check(
        re.search(r"this \+ 196\)", body) is not None,
        "the scale is not read from float slot 196",
    )
    check(
        re.search(r"v1\[14\] > 0\.0", body) is not None,
        "the extra multiplier flag is not read from float slot 187",
    )
    check(
        "v1[15]" in body,
        "the extra multiplier is not read from float slot 188",
    )
    check(
        "v1[12] * v1[8]" in body,
        "the speed is not the product of float slots 185 and 181",
    )

    body = native["sub_641550"]
    for byte, slot in (
        (32, 181),
        (48, 185),
        (56, 187),
        (60, 188),
        (88, 195),
        (92, 196),
    ):
        check(
            re.search(rf"this \+ {byte}\) > 0\.0|this \+ {byte}\)", body) is not None,
            f"sub_641550 does not read byte offset {byte} (float slot {slot})",
        )
    check(
        f"this + {fields['baseSpeedA']['byte']})" in body,
        "the port's base speed A offset is not read by sub_641550",
    )


def verify_alternate_speed(native: dict[str, str], bindings: dict[str, object]) -> None:
    print("sub_7C0B50 — the alternate movement speed")
    body = native["sub_7C0B50"]
    fields = bindings["speedFields"]  # type: ignore[index]
    check(
        re.search(r"this \+ 36\)", body) is not None,
        "sub_7C0B50 does not read byte offset 36",
    )
    check(
        f"this + {fields['baseSpeedB']['byte']})" in body,
        "the port's base speed B offset is not read by sub_7C0B50",
    )
    check(
        re.search(r"this \+ 88\) > 0\.0", body) is not None,
        "the scale flag is not read from byte offset 88",
    )


def verify_speed_modes(native: dict[str, str], bindings: dict[str, object]) -> None:
    print("sub_7C1E10 / 7C1E70 / 7C1ED0 / 7C1F30 — the movement modes")
    factors = bindings["factors"]  # type: ignore[index]

    body = native["sub_7C1E10"]
    check(
        f"{factors['run']!r}" in body or f"{factors['run']:.16g}" in body,
        "the run factor does not appear in sub_7C1E10",
    )
    check(
        "+ 173) = sub_641550" in body,
        "sub_7C1E10 does not store the walk speed into float slot 173",
    )

    body = native["sub_7C1E70"]
    check(
        "+ 174) = 0.0" in body,
        "sub_7C1E70 does not clear the vertical velocity",
    )
    check(
        "sub_7C0B50" in body,
        "sub_7C1E70 does not use the alternate speed",
    )

    body = native["sub_7C1ED0"]
    check(
        f"{factors['dash']!r}" in body or f"{factors['dash']:.16g}" in body,
        "the dash factor does not appear in sub_7C1ED0",
    )

    body = native["sub_7C1F30"]
    check(
        "sub_641550" in body,
        "sub_7C1F30 does not use the walk speed",
    )


def verify_walk_refresh(native: dict[str, str], bindings: dict[str, object]) -> None:
    print("sub_90A780 — the walk speed refresh window")
    body = native["sub_90A780"]
    refresh = bindings["refresh"]  # type: ignore[index]
    check(
        f"{refresh['min']}f" in body,
        f"the lower bound {refresh['min']} does not appear in sub_90A780",
    )
    check(
        f"{refresh['max']!r}" in body or f"{refresh['max']:.17g}" in body,
        f"the upper bound {refresh['max']} does not appear in sub_90A780",
    )
    check(
        "sub_6415B0" in body,
        "sub_90A780 does not refresh the walk speed",
    )
    check(
        "a1 + 692) = 0.0" in body or "(a1 + 692) = 0.0" in body,
        "the cleared slot is not byte 692 of the unit",
    )


def verify_vertical(native: dict[str, str], bindings: dict[str, object]) -> None:
    print("sub_78A060 — the vertical and horizontal integration")
    body = native["sub_78A060"]
    limits = bindings["limits"]  # type: ignore[index]
    slots = bindings["unitSlots"]  # type: ignore[index]

    check(
        f"-{abs(limits['min']):.1f}" in body,
        f"the lower clamp {limits['min']} does not appear in sub_78A060",
    )
    check(
        f"{limits['max']:.1f}" in body,
        f"the upper clamp {limits['max']} does not appear in sub_78A060",
    )
    check(
        f"{limits['landingThreshold']:.1f}" in body,
        f"the landing threshold {limits['landingThreshold']} does not appear",
    )
    for slot in (slots["speed"], slots["verticalSpeed"], slots["friction"],
                 slots["gravity"], slots["maxFallSpeed"], slots["dt"]):
        check(
            f"+ {slot})" in body,
            f"float slot {slot} is not read by sub_78A060",
        )


def verify_init_physic(native: dict[str, str], bindings: dict[str, object]) -> None:
    print("CX2GameUnit::sub_77D030 — the INIT_PHYSIC reader")
    body = native.get("CX2GameUnit::sub_77D030", "")
    if not body:
        print("  SKIP  the reader is not exported under that name")
        return
    slots = bindings["initPhysicSlots"]  # type: ignore[index]
    for key, offset in slots.items():
        check(
            f"+ {offset})" in body,
            f"{key} is not written to byte offset {offset}",
        )


def verify_modifier_writer(native: dict[str, str], bindings: dict[str, object]) -> None:
    print("sub_77D160 — the writer of the modifier vector")
    body = native["sub_77D160"]
    modifier = bindings["modifier"]  # type: ignore[index]

    check(
        "result += 16" in body,
        "the modifier elements are not 16 bytes wide",
    )
    check(
        "*(_DWORD *)result == a4" in body,
        "the key of a modifier element is not read at +0",
    )
    check(
        "*(float *)(result + 4) = a3" in body,
        "the enable flag of a modifier element is not written at +4",
    )
    check(
        "*(float *)(result + 8) = a2" in body,
        "the value of a modifier element is not written at +8",
    )
    check(modifier["elementSize"] == 16, "the port disagrees about the stride")
    check(modifier["keyOffset"] == 0, "the port disagrees about the key offset")
    check(modifier["enableOffset"] == 4, "the port disagrees about the enable offset")
    check(modifier["valueOffset"] == 8, "the port disagrees about the value offset")


# The Lua keys of `sub_48B4D0` and the byte offset the reader writes them to.
# The kind describes the native pointer cast the decompiler shows.
LINE_READER_FIELDS: dict[str, tuple[str, int]] = {
    "LINE_TYPE": ("dword", 4),
    "ENABLE": ("byte", 8),
    "POTAL_GROUP": ("dword", 16),
    "STOP_FACTOR": ("float", 20),
    "DUST_TYPE": ("dword", 12),
    "BEFORE_LINE": ("dword", 28),
    "NEXT_LINE": ("dword", 32),
    "CAN_DOWN": ("byte", 24),
    "LINE_SET": ("dword", 100),
    "SPEED": ("float", 104),
    "JUMP_SPEED_X": ("float", 108),
    "JUMP_SPEED_Y": ("float", 112),
    "TELEPORT_LINE": ("dword", 120),
    "ENABLE_WALL_JUMP": ("byte", 124),
    "MONSTER_ALLOWED": ("byte", 125),
    "CAN_PASS": ("byte", 126),
    "CLIFF_HEIGHT": ("float", 140),
    "CAMERA_INDEX": ("dword", 128),
    "OTHER_ROAD_UP": ("byte", 132),
    "TRIGGER_ID": ("dword", 188),
    "TRIGGER_ON_LINE": ("byte", 192),
    "IS_UNDERWATER": ("byte", 145),
    "UNDERWATER_HEIGHT": ("float", 148),
    "UNDERWATER_BUOYANCY": ("float", 152),
    "UNDERWATER_RESISTANCE": ("float", 156),
    "UNDERWATER_ANIMSPEED": ("float", 160),
    "UNDERWATER_VARIANCEOXYEN": ("float", 164),
    "FORCE_CHANGE_COLOR": ("byte", 184),
    "TEMP_LINE_MAP": ("byte", 144),
}


def native_offset_expression(kind: str, offset: int) -> str:
    """The pointer expression the decompiler shows for a field."""
    if kind == "dword":
        return f"(_DWORD *)v2 + {offset // 4}"
    if kind == "byte":
        return f"(bool *)v2 + {offset}"
    return f"v2 + {offset // 4}"


def verify_line_record(native: dict[str, str], bindings: dict[str, object]) -> None:
    print("sub_48B4D0 / sub_47BBE0 / sub_47BE90 — the line record")
    body = native["sub_48B4D0"]
    offsets = read_line_offsets(LINE_TS)

    check(
        "operator new(0xC4u)" in body,
        "the line record is not 0xC4 bytes wide",
    )
    check(
        "sub_47BE90(v2)" in body,
        "the reader does not derive the geometry of the line",
    )

    for key, (kind, offset) in LINE_READER_FIELDS.items():
        expression = native_offset_expression(kind, offset)
        lines = body.split("\n")
        hits = [i for i, line in enumerate(lines) if f'"{key}"' in line]
        check(bool(hits), f"the reader does not read the key {key}")
        if hits:
            # the decompiler sometimes puts the assignment on the next line
            window = "\n".join(lines[hits[0]: hits[0] + 3])
            check(
                expression in window,
                f"{key} is not read at {kind} offset {offset} (`{expression}`)",
            )

    # the port's own offset table has to agree with the native reader
    port_offsets = {
        "LINE_TYPE": "lineType",
        "ENABLE": "enable",
        "POTAL_GROUP": "potalGroup",
        "STOP_FACTOR": "stopFactor",
        "DUST_TYPE": "dustType",
        "BEFORE_LINE": "beforeLine",
        "NEXT_LINE": "nextLine",
        "CAN_DOWN": "canDown",
        "LINE_SET": "lineSet",
        "SPEED": "speed",
        "JUMP_SPEED_X": "jumpSpeedX",
        "JUMP_SPEED_Y": "jumpSpeedY",
        "TELEPORT_LINE": "teleportLine",
        "ENABLE_WALL_JUMP": "enableWallJump",
        "MONSTER_ALLOWED": "monsterAllowed",
        "CAN_PASS": "canPass",
        "CLIFF_HEIGHT": "cliffHeight",
        "CAMERA_INDEX": "cameraIndex",
        "OTHER_ROAD_UP": "otherRoadUp",
        "TRIGGER_ID": "triggerId",
        "TRIGGER_ON_LINE": "triggerOnLine",
        "IS_UNDERWATER": "isUnderwater",
        "UNDERWATER_HEIGHT": "underwaterHeight",
        "UNDERWATER_BUOYANCY": "underwaterBuoyancy",
        "UNDERWATER_RESISTANCE": "underwaterResistance",
        "UNDERWATER_ANIMSPEED": "underwaterAnimSpeed",
        "UNDERWATER_VARIANCEOXYEN": "underwaterVarianceOxygen",
        "FORCE_CHANGE_COLOR": "forceChangeColor",
        "TEMP_LINE_MAP": "tempLineMap",
    }
    for key, (kind, offset) in LINE_READER_FIELDS.items():
        field = port_offsets[key]
        check(
            offsets.get(field) == offset,
            f"the port puts {key} at {offsets.get(field)}, the native uses {offset}",
        )

    # the geometry the reader derives
    for field, offset in (
        ("startX", 36),
        ("startY", 40),
        ("startZ", 44),
        ("endX", 48),
        ("endY", 52),
        ("endZ", 56),
    ):
        check(
            offsets.get(field) == offset,
            f"the port puts {field} at {offsets.get(field)}, the native uses {offset}",
        )

    # the bounding box of the line map
    for offset in (344, 348, 352, 356):
        check(
            f"+ {offset})" in body,
            f"the line map does not keep the bounding box at byte {offset}",
        )
    check(
        "v13 != 6 && v13 != 1" in body,
        "the bounding box does not skip the wall and the bungee lines",
    )
    check(
        "+ 120)" in body and "+ 104)" in body,
        "the line map does not keep the wall and the normal line vectors",
    )

    # the post processing of the reader
    check(
        "if ( *v3 == 1 )" in body and "*((_DWORD *)v2 + 3) = 1" in body,
        "an underwater line does not force DUST_TYPE to 1",
    )
    check(
        "v33 != 0" in body,
        "a line with a LINE_DEPTH is not rejected",
    )

    # the defaults of the constructor
    ctor = native["sub_47BBE0"]
    check(
        "*(this + 5) = 1.0" in ctor,
        "the constructor does not default STOP_FACTOR to 1",
    )
    check(
        "*((_BYTE *)this + 8) = 1" in ctor,
        "the constructor does not default ENABLE to true",
    )
    check(
        "*((_BYTE *)this + 24) = 1" in ctor,
        "the constructor does not default CAN_DOWN to true",
    )
    check(
        "*((_BYTE *)this + 126) = 1" in ctor,
        "the constructor does not default CAN_PASS to true",
    )
    check(
        "*((_BYTE *)this + 192) = 1" in ctor,
        "the constructor does not default TRIGGER_ON_LINE to true",
    )
    check(
        "*((_WORD *)this + 62) = 256" in ctor,
        "the constructor does not default the wall jump and monster flags",
    )
    check(
        "*this = NAN" in ctor,
        "the constructor does not leave the line number unset",
    )

    # the geometry derivation
    geometry = native["sub_47BE90"]
    check(
        "D3DXVec3Normalize(a1 + 15, &v19)" in geometry,
        "the direction is not stored at float slot 15",
    )
    check(
        "D3DXMatrixLookAtLH" in geometry and "D3DXMatrixInverse" in geometry,
        "the angles are not derived from an inverted look-at matrix",
    )
    check(
        "a1[18] = v1" in geometry and "a1[19]" in geometry and "a1[20]" in geometry,
        "the degrees are not stored at float slots 18 … 20",
    )
    check(
        "a1[21] = v5" in geometry and "a1[22]" in geometry and "a1[23]" in geometry,
        "the radians are not stored at float slots 21 … 23",
    )
    check(
        "a1[24] = v8" in geometry,
        "the length is not stored at float slot 24",
    )
    check(
        "57.2957763671875" in geometry,
        "the degrees are not converted with the native constant",
    )


def verify_regions(native: dict[str, str], bindings: dict[str, object]) -> None:
    print("sub_539A30 / 5347F0 / 52EFC0 / 52AE30 — the reverse gravity regions")
    region = bindings["region"]  # type: ignore[index]

    body = native["sub_539A30"]
    check(
        "v8[0] = a4" in body,
        "the lifetime of a region is not stored at byte 0",
    )
    check(
        "v8[1] = a5" in body,
        "the speed of a region is not stored at byte 4",
    )
    check(
        "v8[2] = v6" in body and "v8[3] = v7" in body and "v8[4] = a2[2]" in body,
        "the centre of a region is not stored at bytes 8 … 16",
    )
    check(
        "v8[5] = a3" in body,
        "the radius of a region is not stored at byte 20",
    )
    check(
        "LODWORD(v8[6]) = a6" in body,
        "the owner id of a region is not stored at byte 24",
    )

    push = native["sub_5378E0"]
    check(
        "qmemcpy(v6, v2, 28)" in push and "/ 28" in push,
        "the region records are not 28 bytes wide",
    )

    decay = native["sub_5347F0"]
    check(
        "/ 28" in decay,
        "the decay does not walk the region records in 28 byte steps",
    )
    check(
        "v13 + 7" in decay,
        "the decay does not use seven floats per record",
    )

    query = native["sub_52EFC0"]
    check(
        "v7 += 7" in query,
        "the query does not walk the region records in 28 byte steps",
    )

    test = native["sub_52AE30"]
    check(
        "*this <= 0.0" in test,
        "an expired region still has an effect",
    )
    check(
        "a5 == *((_DWORD *)this + 6)" in test,
        "a region affects the unit that created it",
    )
    check(
        "*(this + 2)" in test and "*(this + 3)" in test and "*(this + 4)" in test,
        "the distance is not measured against the centre of the region",
    )
    check(
        "*(this + 5)" in test,
        "the radius of the region is not used",
    )
    check(
        "0.9950000047683716" in test,
        "the 0.995 damping of the unit state is missing",
    )
    check(
        "dword_C802A8 + 8" in test,
        "the accumulated speed does not use the global frame time",
    )

    check(region["elementSize"] == 28, "the port disagrees about the record size")
    check(region["duration"] == 0, "the port disagrees about the lifetime offset")
    check(region["speed"] == 4, "the port disagrees about the speed offset")
    check(region["positionX"] == 8, "the port disagrees about the centre offset")
    check(region["positionZ"] == 16, "the port disagrees about the centre offset")
    check(region["radius"] == 20, "the port disagrees about the radius offset")
    check(region["ownerId"] == 24, "the port disagrees about the owner id offset")
    check(
        abs(bindings["regionDamping"] - 0.995) < 1e-6,  # type: ignore[index]
        "the port disagrees about the damping factor",
    )


def verify_data_invariants() -> None:
    print("the extracted data — numeric invariants")
    physic = json.loads((ANALYSIS / "init_physic.json").read_text())
    check(len(physic) == 983, f"expected 983 INIT_PHYSIC profiles, got {len(physic)}")
    for key, profile in physic.items():
        for field in ("WALK_SPEED", "RUN_SPEED", "JUMP_SPEED", "DASH_JUMP_SPEED"):
            value = profile.get(field)
            if value is not None and value < 0:
                check(False, f"{key}: {field} is negative ({value})")
        max_g = profile.get("MAX_G_SPEED")
        if max_g is not None and max_g > 0:
            check(False, f"{key}: MAX_G_SPEED is positive ({max_g})")

    linemaps = json.loads((ANALYSIS / "linemaps.json").read_text())
    check(len(linemaps) == 443, f"expected 443 line maps, got {len(linemaps)}")
    total = sum(entry["lines"] for entry in linemaps)
    check(total == 12371, f"expected 12371 lines, got {total}")


def verify_damping_constant(bindings: dict[str, object]) -> None:
    """Checks the 0.995 damping against the machine code of the binary.

    The decompiler prints the factor as the double `0.9950000047683716`.
    A hand read of the bytes once suggested `2.0` — the eight bytes of the
    constant start with `0x40000000`, which reads as `2.0f` when only four
    of them are looked at.  The binary settles it: the instruction
    `FMUL qword ptr [0x00B710F8]` inside `sub_52AE30` reads the whole
    double.
    """
    print("the region damping constant — against the machine code")
    binary = ROOT / "data" / "x2.exe"
    if not binary.exists():
        print("  skipped: data/x2.exe is not in the tree")
        return

    import struct

    data = binary.read_bytes()
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    coff = pe + 4
    count = struct.unpack_from("<H", data, coff + 2)[0]
    optional_size = struct.unpack_from("<H", data, coff + 16)[0]
    optional = coff + 20
    base = struct.unpack_from("<I", data, optional + 28)[0]
    table = optional + optional_size
    sections: dict[str, tuple[int, int, int, int]] = {}
    for index in range(count):
        offset = table + index * 40
        name = data[offset : offset + 8].rstrip(b"\0").decode("ascii")
        virtual_size, virtual_address, raw_size, raw_pointer = struct.unpack_from(
            "<IIII", data, offset + 8
        )
        sections[name] = (virtual_address, virtual_size, raw_pointer, raw_size)

    rdata = sections[".rdata"]
    text = sections[".text"]

    damping = bindings["regionDamping"]  # type: ignore[index]
    pattern = struct.pack("<d", damping)
    index = rdata[2]
    limit = rdata[2] + rdata[3]
    found = -1
    while True:
        index = data.find(pattern, index, limit)
        if index < 0:
            break
        found = index
        break
    check(found >= 0, "the damping constant is not in .rdata")

    if found >= 0:
        rva = rdata[0] + (found - rdata[2])
        va = rva + base
        # the instruction that reads it
        needle = struct.pack("<I", va)
        index = text[2]
        limit = text[2] + text[3]
        reference = -1
        while True:
            index = data.find(needle, index, limit)
            if index < 0:
                break
            reference = text[0] + (index - text[2]) + base
            break
        check(reference >= 0, "no instruction refers to the damping constant")
        if reference >= 0:
            check(
                0x52AE30 <= reference < 0x52B000,
                "the reference to the damping constant is not inside sub_52AE30",
            )
            # `DC 0D <disp32>` is `FMUL qword ptr [disp32]`; the displacement
            # sits two bytes into the instruction, so the instruction itself
            # starts at reference - 2 == 0x52AEF4.
            code = data[index - 2 : index + 4]
            check(
                code[:2] == b"\xdc\x0d",
                "the damping constant is not used by a double multiply",
            )
            check(
                reference - 2 == 0x52AEF4,
                "the damping multiply does not start at va 0x52AEF4",
            )
        # the first four bytes look like 2.0f — the source of the confusion
        low = struct.unpack_from("<I", data, found)[0]
        as_float = struct.unpack("<f", struct.pack("<I", low))[0]
        check(
            as_float == 2.0,
            "the low dword of the constant no longer reads as 2.0f",
        )


def main() -> int:
    if not HEXRAYS.exists():
        print(f"missing {HEXRAYS}", file=sys.stderr)
        return 2

    print(f"indexing {HEXRAYS} …")
    native = load_native_functions(HEXRAYS)
    print(f"  {len(native)} native functions\n")

    bindings = read_bindings_ts(BINDINGS_TS)

    verify_modifier(native, bindings)
    verify_modifier_writer(native, bindings)
    verify_walk_speed(native, bindings)
    verify_alternate_speed(native, bindings)
    verify_speed_modes(native, bindings)
    verify_walk_refresh(native, bindings)
    verify_vertical(native, bindings)
    verify_init_physic(native, bindings)
    verify_line_record(native, bindings)
    verify_regions(native, bindings)
    verify_damping_constant(bindings)
    verify_data_invariants()

    print()
    if FAILURES:
        print(f"{len(FAILURES)} of {CHECKS} checks FAILED")
        return 1
    print(f"all {CHECKS} checks passed")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
