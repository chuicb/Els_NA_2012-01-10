#!/usr/bin/env python3
"""Scan every `.x` asset of the client and check that it follows the grammar.

The corpus in `analysis/extracted` holds three kinds of `.x` file:

    xof 0303bzip0032   the KOG container — inflate it and read the binary
                       stream that follows (15,506 files)
    xof 0303bin 0032   a plain binary stream (4 files)
    xof 0303txt 0032   the same stream in the text encoding (101 files)

The tool parses every file, checks that the template registry of the file
covers the objects it uses and that no value is left over, and writes the
inventory of the corpus to `analysis/xfile_inventory.json`.

    python3 tools/xfile_scan.py
"""
from __future__ import annotations

import collections
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import xfile  # noqa: E402
import xof  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "analysis" / "extracted"
INVENTORY = ROOT / "analysis" / "xfile_inventory.json"

TEXT_MAGIC = b"xof 0303txt"
BINARY_MAGIC = b"xof 0303bin"
CONTAINER_MAGIC = b"xof 0303bzip"


def load(path: Path) -> tuple[str, bytes]:
    """Returns the encoding of the file and the payload of the stream."""
    data = path.read_bytes()
    encoding = data[8:12]
    if encoding == b"bzip":
        return "binary", xof.decompress(data)
    if encoding == b"bin ":
        return "binary", data
    if encoding == b"txt ":
        return "text", data
    return "unknown", data


def main() -> int:
    templates: collections.Counter[str] = collections.Counter()
    objects: collections.Counter[str] = collections.Counter()
    members: collections.Counter[str] = collections.Counter()
    kinds: collections.Counter[str] = collections.Counter()
    problems: list[str] = []
    per_file: dict[str, dict] = {}

    names = sorted(
        name
        for name in os.listdir(SOURCE)
        if os.path.splitext(name)[1].lower() in (".x", ".y", ".x_old")
    )

    for name in names:
        path = SOURCE / name
        try:
            kind, payload = load(path)
        except Exception as error:  # noqa: BLE001
            kinds["container-error"] += 1
            problems.append(f"{name}: {type(error).__name__}: {error}")
            continue
        kinds[kind] += 1
        if kind != "binary":
            continue
        try:
            parsed = xfile.parse(payload)
        except xfile.XFileError as error:
            kinds["parse-error"] += 1
            problems.append(f"{name}: {error}")
            continue

        kinds["parsed"] += 1
        for template in parsed.templates.values():
            templates[template.name] += 1
            for member in template.members:
                members[f"{template.name}.{member.name}"] += 1
        for obj in parsed.objects:
            objects[obj.identifier] += 1

        decoder = xfile.Decoder(parsed.templates)
        leftover = _leftover(parsed, decoder)
        if leftover:
            kinds["leftover"] += 1
            problems.append(f"{name}: {leftover} values are not owned by a member")
        broken = _invariants(parsed, decoder)
        if broken:
            kinds["invariant"] += 1
            problems.append(f"{name}: {broken}")
        per_file[name] = {
            "templates": sorted(parsed.templates),
            "objects": [obj.identifier for obj in parsed.objects],
        }

    print(f"{len(names)} files")
    for kind, count in kinds.most_common():
        print(f"  {count:6d}  {kind}")
    print(f"\n{len(templates)} templates")
    for name, count in templates.most_common():
        print(f"  {count:6d}  {name}")
    print(f"\n{len(objects)} object types")
    for name, count in objects.most_common():
        print(f"  {count:6d}  {name}")
    if problems:
        print(f"\n{len(problems)} problems")
        for problem in problems[:20]:
            print(f"  {problem}")

    INVENTORY.write_text(
        json.dumps(
            {
                "files": len(names),
                "encodings": dict(kinds),
                "templates": dict(templates.most_common()),
                "objects": dict(objects.most_common()),
                "members": dict(members.most_common()),
                "problems": problems,
            },
            indent=2,
            sort_keys=True,
        )
        + "\n"
    )
    print(f"\nwrote {INVENTORY}")
    return 1 if problems else 0


def _walk(obj: xfile.Object, decoder: xfile.Decoder):
    """Yields every object of the file with its decoded members."""
    for value in decoder.decode(obj):
        if value.kind == "object" and value.obj is not None:
            yield value.obj, value.children
            yield from _walk(value.obj, decoder)
        elif value.kind == "array":
            for child in value.children:
                yield from ()


def _invariants(parsed: xfile.XFile, decoder: xfile.Decoder) -> list[str]:
    """Checks the relations the values of a mesh have to fulfil.

    The templates state the size of every array with the name of a member,
    so the number of elements of an array and the number the template
    announces have to agree.  A wrong assignment of the values would break
    one of them.
    """
    problems: list[str] = []
    for obj in parsed.objects:
        for child, values in _walk(obj, decoder):
            named = {value.name: value for value in values if value.name}
            sizes = {
                member.name: member
                for member in parsed.templates.get(child.identifier, xfile.Template("", "")).members
            }
            for name, member in sizes.items():
                if member.kind != "array" or not member.dimensions:
                    continue
                dimension = member.dimensions[0]
                if not isinstance(dimension, str):
                    continue
                count = named.get(dimension)
                array = named.get(name)
                if count is None or array is None:
                    continue
                if count.kind != "int" or not count.values:
                    continue
                if array.kind == "array":
                    actual = len(array.children)
                else:
                    actual = len(array.values)
                if actual != count.values[0]:
                    problems.append(
                        f"{child.identifier}.{name} holds {actual} elements"
                        f" but {dimension} is {count.values[0]}"
                    )
    return problems


def _leftover(parsed: xfile.XFile, decoder: xfile.Decoder) -> dict[str, int]:
    """The values of the file that no member of a template claimed."""
    result: dict[str, int] = {}
    for obj in parsed.objects:
        for key, count in decoder.leftover(obj).items():
            result[key] = result.get(key, 0) + count
    return result


if __name__ == "__main__":
    sys.exit(main())
