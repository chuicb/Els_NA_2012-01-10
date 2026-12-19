#!/usr/bin/env python3
"""Reader for the DirectX binary `.x` scene files shipped with Elsword.

The `.X` assets of the client use the KOG "xof" container (see `tools/xof.py`).
Inflating the container yields a *binary* DirectX `.x` stream: the tokenized
form of the text `.x` format that Microsoft documented for DirectX 3.0.

The stream starts with a sixteen byte header

    0x00  char[16]  magic, "xof " + major + minor + encoding + float size

where the shipped assets use ``xof 0303bzip0032`` — version 3.3, the
"bzip" (compressed binary) encoding and 32 bit floats.  The official
Microsoft runtime uses ``xof 0302bin 0064`` for the same format with 64 bit
floats; the template registry of ``data/d3dx9_43.dll`` carries exactly that
blob (raw offset 0x1C9D78) and is the authority for the grammar below.

What follows the header is a stream of 16 bit tokens.  The token numbers are
the ones Microsoft published for the binary encoding:

    record bearing          stand alone
    ----------------        ----------------
    TOKEN_NAME         1    TOKEN_OBRACE       10
    TOKEN_STRING       2    TOKEN_CBRACE       11
    TOKEN_INTEGER      3    TOKEN_OPAREN       12
    TOKEN_GUID         5    TOKEN_CPAREN       13
    TOKEN_INTEGER_LIST 6    TOKEN_OBRACKET     14
    TOKEN_FLOAT_LIST   7    TOKEN_CBRACKET     15
                          TOKEN_OANGLE       16
                          TOKEN_CANGLE       17
                          TOKEN_DOT          18
                          TOKEN_COMMA        19
                          TOKEN_SEMICOLON    20
                          TOKEN_TEMPLATE     31
                          TOKEN_WORD         40   TOKEN_DWORD        41
                          TOKEN_FLOAT        42   TOKEN_DOUBLE       43
                          TOKEN_CHAR         44   TOKEN_UCHAR        45
                          TOKEN_SWORD        46   TOKEN_SDWORD       47
                          TOKEN_VOID         48   TOKEN_LPSTR        49
                          TOKEN_UNICODE      50   TOKEN_CSTRING      51
                          TOKEN_ARRAY        52

The grammar is

    file        := header (template | object)*
    template    := TOKEN_TEMPLATE TOKEN_NAME name TOKEN_OBRACE
                   TOKEN_GUID guid parts TOKEN_CBRACE
    object      := identifier name? TOKEN_OBRACE guid? parts TOKEN_CBRACE

and the shipped files put all template *definitions* first, followed by the
data objects that instantiate them.

The values of an object are aggregated: consecutive members of the same
primitive class are packed into a single ``TOKEN_INTEGER_LIST`` or
``TOKEN_FLOAT_LIST``, and arrays of templates are flattened into the values
of their elements.  This tool decodes that encoding with the template
registry of the file itself, so every value can be named.

    python3 tools/xfile.py analysis/extracted/AV_AttackA_Ice_Mesh.X
"""
from __future__ import annotations

import argparse
import os
import struct
import sys
from dataclasses import dataclass, field
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import xof  # noqa: E402

# --- the header -----------------------------------------------------------

MAGIC = b"xof 0303bzip0032"
HEADER_SIZE = 16

# --- the token table ------------------------------------------------------

TOKEN_NAME = 1
TOKEN_STRING = 2
TOKEN_INTEGER = 3
TOKEN_GUID = 5
TOKEN_INTEGER_LIST = 6
TOKEN_FLOAT_LIST = 7
TOKEN_OBRACE = 10
TOKEN_CBRACE = 11
TOKEN_OPAREN = 12
TOKEN_CPAREN = 13
TOKEN_OBRACKET = 14
TOKEN_CBRACKET = 15
TOKEN_OANGLE = 16
TOKEN_CANGLE = 17
TOKEN_DOT = 18
TOKEN_COMMA = 19
TOKEN_SEMICOLON = 20
TOKEN_TEMPLATE = 31
TOKEN_WORD = 40
TOKEN_DWORD = 41
TOKEN_FLOAT = 42
TOKEN_DOUBLE = 43
TOKEN_CHAR = 44
TOKEN_UCHAR = 45
TOKEN_SWORD = 46
TOKEN_SDWORD = 47
TOKEN_VOID = 48
TOKEN_LPSTR = 49
TOKEN_UNICODE = 50
TOKEN_CSTRING = 51
TOKEN_ARRAY = 52

TOKEN_NAMES = {
    TOKEN_NAME: "NAME",
    TOKEN_STRING: "STRING",
    TOKEN_INTEGER: "INTEGER",
    TOKEN_GUID: "GUID",
    TOKEN_INTEGER_LIST: "INTEGER_LIST",
    TOKEN_FLOAT_LIST: "FLOAT_LIST",
    TOKEN_OBRACE: "OBRACE",
    TOKEN_CBRACE: "CBRACE",
    TOKEN_OPAREN: "OPAREN",
    TOKEN_CPAREN: "CPAREN",
    TOKEN_OBRACKET: "OBRACKET",
    TOKEN_CBRACKET: "CBRACKET",
    TOKEN_OANGLE: "OANGLE",
    TOKEN_CANGLE: "CANGLE",
    TOKEN_DOT: "DOT",
    TOKEN_COMMA: "COMMA",
    TOKEN_SEMICOLON: "SEMICOLON",
    TOKEN_TEMPLATE: "TEMPLATE",
    TOKEN_WORD: "WORD",
    TOKEN_DWORD: "DWORD",
    TOKEN_FLOAT: "FLOAT",
    TOKEN_DOUBLE: "DOUBLE",
    TOKEN_CHAR: "CHAR",
    TOKEN_UCHAR: "UCHAR",
    TOKEN_SWORD: "SWORD",
    TOKEN_SDWORD: "SDWORD",
    TOKEN_VOID: "VOID",
    TOKEN_LPSTR: "LPSTR",
    TOKEN_UNICODE: "UNICODE",
    TOKEN_CSTRING: "CSTRING",
    TOKEN_ARRAY: "ARRAY",
}

# the primitive types and the class of value they carry
INT_TYPES = {
    TOKEN_WORD: "WORD",
    TOKEN_DWORD: "DWORD",
    TOKEN_CHAR: "CHAR",
    TOKEN_UCHAR: "UCHAR",
    TOKEN_SWORD: "SWORD",
    TOKEN_SDWORD: "SDWORD",
}
FLOAT_TYPES = {TOKEN_FLOAT: "FLOAT", TOKEN_DOUBLE: "DOUBLE"}
STRING_TYPES = {TOKEN_LPSTR: "LPSTR", TOKEN_UNICODE: "UNICODE", TOKEN_CSTRING: "CSTRING"}

PRIMITIVE_TYPES = {**INT_TYPES, **FLOAT_TYPES, **STRING_TYPES}

# the class of a value: "int", "float" or "string"
TYPE_CLASS = {}
for _token in INT_TYPES:
    TYPE_CLASS[_token] = "int"
for _token in FLOAT_TYPES:
    TYPE_CLASS[_token] = "float"
for _token in STRING_TYPES:
    TYPE_CLASS[_token] = "string"

# the number of bytes a value of the type occupies
TYPE_SIZE = {
    TOKEN_WORD: 2,
    TOKEN_DWORD: 4,
    TOKEN_CHAR: 1,
    TOKEN_UCHAR: 1,
    TOKEN_SWORD: 2,
    TOKEN_SDWORD: 4,
    TOKEN_FLOAT: 4,
    TOKEN_DOUBLE: 8,
}


class XFileError(Exception):
    """Raised when the stream does not follow the documented grammar."""


# --- the schema -----------------------------------------------------------


@dataclass
class Member:
    """One member of a template definition."""

    kind: str  # "primitive", "array" or "reference"
    name: str | None = None
    type_token: int | None = None  # for "primitive" and array elements
    type_name: str | None = None  # for "reference" and array elements
    dimensions: list[int | str] = field(default_factory=list)

    @property
    def value_class(self) -> str | None:
        if self.kind == "primitive":
            return TYPE_CLASS.get(self.type_token)
        if self.kind == "array" and self.type_token is not None:
            return TYPE_CLASS.get(self.type_token)
        return None


@dataclass
class Template:
    """One template definition."""

    name: str
    guid: str
    members: list[Member] = field(default_factory=list)
    options: list[str] | None = None  # None: closed, [...] : open
    offset: int = 0

    @property
    def open(self) -> bool:
        return self.options is not None and "..." in self.options


# --- the data -------------------------------------------------------------


@dataclass
class Part:
    """One element of the data list of an object."""

    kind: str  # "int", "float", "string", "object" or "reference"
    values: list = field(default_factory=list)
    obj: "Object | None" = None
    offset: int = 0


@dataclass
class Object:
    """One data object of the stream."""

    identifier: str
    name: str | None = None
    guid: str | None = None
    parts: list[Part] = field(default_factory=list)
    offset: int = 0


@dataclass
class XFile:
    """A whole `.x` stream."""

    magic: str
    templates: dict[str, Template] = field(default_factory=dict)
    objects: list[Object] = field(default_factory=list)
    trailing: int = 0


# --- the reader ------------------------------------------------------------


class Reader:
    """A cursor over the token stream."""

    def __init__(self, data: bytes) -> None:
        self.data = data
        self.offset = 0
        self.float_size = 4

    # --- primitives -------------------------------------------------------

    def at_end(self) -> bool:
        return self.offset >= len(self.data)

    def peek(self) -> int | None:
        if self.offset + 2 > len(self.data):
            return None
        return struct.unpack_from("<H", self.data, self.offset)[0]

    def token(self) -> int:
        value = self.peek()
        if value is None:
            raise XFileError(f"token past the end at 0x{self.offset:X}")
        self.offset += 2
        return value

    def dword(self) -> int:
        if self.offset + 4 > len(self.data):
            raise XFileError(f"dword past the end at 0x{self.offset:X}")
        value = struct.unpack_from("<I", self.data, self.offset)[0]
        self.offset += 4
        return value

    def raw(self, length: int) -> bytes:
        if self.offset + length > len(self.data):
            raise XFileError(f"block past the end at 0x{self.offset:X}")
        value = self.data[self.offset : self.offset + length]
        self.offset += length
        return value

    def name(self) -> str:
        """Reads a TOKEN_NAME record."""
        token = self.token()
        if token != TOKEN_NAME:
            raise XFileError(
                f"expected a name at 0x{self.offset - 2:X},"
                f" got 0x{token:04X}"
            )
        length = self.dword()
        return self.raw(length).decode("utf-8", "replace")

    def maybe_name(self) -> str | None:
        if self.peek() == TOKEN_NAME:
            return self.name()
        return None

    def guid(self) -> str:
        token = self.token()
        if token != TOKEN_GUID:
            raise XFileError(
                f"expected a GUID at 0x{self.offset - 2:X}, got 0x{token:04X}"
            )
        raw = self.raw(16)
        return "-".join(
            (
                raw[0:4][::-1].hex(),
                raw[4:6][::-1].hex(),
                raw[6:8][::-1].hex(),
                raw[8:10].hex(),
                raw[10:16].hex(),
            )
        ).upper()


# --- the parser ------------------------------------------------------------


def _parse_template(reader: Reader) -> Template:
    """Reads one template definition."""
    offset = reader.offset
    token = reader.token()
    if token != TOKEN_TEMPLATE:
        raise XFileError(f"expected TOKEN_TEMPLATE at 0x{offset - 2:X}")
    name = reader.name()
    token = reader.token()
    if token != TOKEN_OBRACE:
        raise XFileError(f"expected TOKEN_OBRACE at 0x{reader.offset - 2:X}")
    guid = reader.guid()

    template = Template(name=name, guid=guid, offset=offset)
    while True:
        token = reader.peek()
        if token is None:
            raise XFileError("the template is not closed")
        if token == TOKEN_CBRACE:
            reader.token()
            break
        if token == TOKEN_OBRACKET:
            reader.token()
            options: list[str] = []
            while True:
                token = reader.peek()
                if token is None:
                    raise XFileError("the option list is not closed")
                if token == TOKEN_CBRACKET:
                    reader.token()
                    break
                if token == TOKEN_DOT:
                    reader.token()
                    options.append("...")
                    continue
                if token == TOKEN_NAME:
                    options.append(reader.name())
                    if reader.peek() == TOKEN_GUID:
                        reader.guid()
                    continue
                raise XFileError(
                    f"unexpected token 0x{token:04X} in the option list"
                )
            template.options = options
            continue
        template.members.append(_parse_member(reader))

    return template


def _parse_type(reader: Reader) -> tuple[int | None, str | None]:
    """Reads the type of a member: a primitive token or a template name."""
    token = reader.peek()
    if token in PRIMITIVE_TYPES:
        reader.token()
        return token, None
    if token == TOKEN_NAME:
        return None, reader.name()
    raise XFileError(f"expected a type at 0x{reader.offset:X}, got 0x{token:04X}")


def _parse_member(reader: Reader) -> Member:
    """Reads one member of a template definition."""
    token = reader.peek()
    if token in PRIMITIVE_TYPES:
        reader.token()
        member = Member(kind="primitive", type_token=token)
        member.name = reader.maybe_name()
    elif token == TOKEN_ARRAY:
        reader.token()
        element_token, element_name = _parse_type(reader)
        member = Member(kind="array", type_token=element_token, type_name=element_name)
        member.name = reader.maybe_name()
        while reader.peek() == TOKEN_OBRACKET:
            reader.token()
            if reader.peek() == TOKEN_INTEGER:
                reader.token()
                member.dimensions.append(reader.dword())
            elif reader.peek() == TOKEN_NAME:
                member.dimensions.append(reader.name())
            else:
                raise XFileError(
                    f"expected a dimension at 0x{reader.offset:X}"
                )
            token = reader.token()
            if token != TOKEN_CBRACKET:
                raise XFileError(
                    f"expected TOKEN_CBRACKET at 0x{reader.offset - 2:X}"
                )
    elif token == TOKEN_NAME:
        _, type_name = _parse_type(reader)
        member = Member(kind="reference", type_name=type_name)
        member.name = reader.maybe_name()
    else:
        raise XFileError(
            f"unexpected token 0x{token:04X} in the member list"
            f" at 0x{reader.offset:X}"
        )
    token = reader.token()
    if token != TOKEN_SEMICOLON:
        raise XFileError(
            f"expected TOKEN_SEMICOLON at 0x{reader.offset - 2:X},"
            f" got 0x{token:04X}"
        )
    return member


def _parse_object(reader: Reader) -> Object:
    """Reads one data object."""
    offset = reader.offset
    token = reader.peek()
    if token in PRIMITIVE_TYPES:
        reader.token()
        identifier = TOKEN_NAMES[token]
    elif token == TOKEN_NAME:
        identifier = reader.name()
    else:
        raise XFileError(
            f"expected an object at 0x{offset:X}, got 0x{token:04X}"
        )
    obj = Object(identifier=identifier, offset=offset)
    obj.name = reader.maybe_name()
    token = reader.token()
    if token != TOKEN_OBRACE:
        raise XFileError(f"expected TOKEN_OBRACE at 0x{reader.offset - 2:X}")
    if reader.peek() == TOKEN_GUID:
        obj.guid = reader.guid()
    while True:
        token = reader.peek()
        if token is None:
            raise XFileError("the object is not closed")
        if token == TOKEN_CBRACE:
            reader.token()
            break
        obj.parts.append(_parse_part(reader))
    return obj


def _parse_part(reader: Reader) -> Part:
    """Reads one element of the data list of an object."""
    offset = reader.offset
    token = reader.peek()
    if token == TOKEN_INTEGER_LIST:
        reader.token()
        count = reader.dword()
        values = list(struct.unpack_from(f"<{count}I", reader.data, reader.offset))
        reader.offset += 4 * count
        return Part(kind="int", values=values, offset=offset)
    if token == TOKEN_FLOAT_LIST:
        reader.token()
        count = reader.dword()
        if reader.float_size == 8:
            values = list(struct.unpack_from(f"<{count}d", reader.data, reader.offset))
            reader.offset += 8 * count
        else:
            values = list(struct.unpack_from(f"<{count}f", reader.data, reader.offset))
            reader.offset += 4 * count
        return Part(kind="float", values=values, offset=offset)
    if token == TOKEN_STRING:
        reader.token()
        length = reader.dword()
        text = reader.raw(length).decode("utf-8", "replace")
        if reader.peek() in (TOKEN_SEMICOLON, TOKEN_COMMA):
            reader.token()
        return Part(kind="string", values=[text], offset=offset)
    if token == TOKEN_OBRACE:
        # a data reference: { name guid? }
        reader.token()
        name = reader.name()
        guid = reader.guid() if reader.peek() == TOKEN_GUID else None
        token = reader.token()
        if token != TOKEN_CBRACE:
            raise XFileError(
                f"expected TOKEN_CBRACE at 0x{reader.offset - 2:X}"
            )
        return Part(kind="reference", values=[name], obj=None, offset=offset)
    if token in PRIMITIVE_TYPES or token == TOKEN_NAME:
        obj = _parse_object(reader)
        return Part(kind="object", obj=obj, offset=offset)
    raise XFileError(f"unexpected token 0x{token:04X} at 0x{offset:X}")


def parse(data: bytes) -> XFile:
    """Parses an inflated `.x` payload."""
    if len(data) < HEADER_SIZE:
        raise XFileError("the payload is too short")
    magic = data[:HEADER_SIZE]
    if not magic.startswith(b"xof "):
        raise XFileError(f"bad magic {magic!r}")
    reader = Reader(data)
    reader.offset = HEADER_SIZE
    if magic[12:16].isdigit():
        reader.float_size = 4 if int(magic[12:16]) == 32 else 8

    result = XFile(magic=magic.decode("ascii", "replace"))
    while not reader.at_end():
        token = reader.peek()
        if token == TOKEN_TEMPLATE:
            template = _parse_template(reader)
            result.templates[template.name] = template
        elif token == TOKEN_CBRACE:
            reader.token()
        else:
            result.objects.append(_parse_object(reader))
    return result


# --- the decoding ----------------------------------------------------------


@dataclass
class Value:
    """A decoded member value."""

    name: str | None
    kind: str  # "int", "float", "string", "object", "array" or "mixed"
    values: list = field(default_factory=list)
    obj: "Object | None" = None
    children: list = field(default_factory=list)


def _size_members(template: Template) -> set[str]:
    """The members of a template that give the size of one of its arrays.

    The shipped files flatten an array of templates: the values of the
    elements follow each other without a repetition of the member that
    holds the size of an inner array.  `MeshFace` for instance stores only
    the vertex indices of a face, the number of indices per face is implied.
    """
    sizes: set[str] = set()
    for member in template.members:
        if member.kind == "array":
            for dimension in member.dimensions:
                if isinstance(dimension, str):
                    sizes.add(dimension)
    return sizes


class Decoder:
    """Turns the aggregated lists of an object back into named members.

    The writer of the shipped files packs the values of an object into the
    largest possible lists: consecutive members of the same primitive class
    share one ``TOKEN_INTEGER_LIST`` or ``TOKEN_FLOAT_LIST`` and the arrays
    of templates are flattened.  The template registry of the file itself
    says which member owns which value.
    """

    def __init__(self, registry: dict[str, Template]) -> None:
        self.registry = registry
        self._object_cache: dict[int, bool] = {}

    # -- the public entry point ------------------------------------------

    def decode(self, obj: Object) -> list[Value]:
        template = self.registry.get(obj.identifier)
        if template is None:
            return []
        state: dict[str, list] = {
            "int": [],
            "float": [],
            "string": [],
            "object": [],
        }
        for part in obj.parts:
            if part.kind == "object":
                if part.obj is not None:
                    state["object"].append(part.obj)
            elif part.kind in state:
                state[part.kind].extend(part.values)
        cursor = {key: 0 for key in state}
        named: dict[str, object] = {}

        values: list[Value] = []
        for member in template.members:
            value = self._member(member, state, cursor, named, 1)
            values.append(value)
            if (
                member.name
                and value.kind in ("int", "float")
                and len(value.values) == 1
            ):
                named[member.name] = value.values[0]
        # the members a template does not declare are the "..." members
        for child in state["object"][cursor["object"] :]:
            values.append(
                Value(
                    name=None,
                    kind="object",
                    obj=child,
                    children=self.decode(child),
                )
            )
        return values

    def leftover(self, obj: Object) -> dict[str, int]:
        """The values of an object that no member claimed."""
        template = self.registry.get(obj.identifier)
        if template is None:
            return {}
        state: dict[str, list] = {
            "int": [],
            "float": [],
            "string": [],
            "object": [],
        }
        for part in obj.parts:
            if part.kind == "object":
                if part.obj is not None:
                    state["object"].append(part.obj)
            elif part.kind in state:
                state[part.kind].extend(part.values)
        cursor = {key: 0 for key in state}
        named: dict[str, object] = {}
        for member in template.members:
            self._member(member, state, cursor, named, 1)
        return {
            key: len(state[key]) - cursor[key]
            for key in ("int", "float", "string")
            if len(state[key]) - cursor[key]
        }

    # -- the members ------------------------------------------------------

    def _member(self, member: Member, state, cursor, named, elements: int) -> Value:
        if member.kind == "primitive":
            key = TYPE_CLASS[member.type_token]
            return Value(
                name=member.name, kind=key, values=self._take(state, cursor, key, 1)
            )
        if member.kind == "array":
            return self._array(member, state, cursor, named, elements)
        # a reference to another template
        inner = self.registry.get(member.type_name or "")
        if inner is None:
            return Value(name=member.name, kind="object")
        if self._has_object(inner):
            nested = self._take(state, cursor, "object", 1)
            if not nested:
                return Value(name=member.name, kind="object")
            child = nested[0]
            return Value(
                name=member.name,
                kind="object",
                obj=child,
                children=self.decode(child),
            )
        # the reference is stored inline, its values are part of the list
        flat = self._element(inner, state, cursor, dict(named), elements)
        values: list = []
        for part in flat.children:
            values.extend(part.values)
        return Value(name=member.name, kind="mixed", values=values)

    def _array(self, member: Member, state, cursor, named, elements: int) -> Value:
        count = self._count(member, named)
        if member.type_token is not None:
            key = TYPE_CLASS[member.type_token]
            if count is None:
                count = self._infer(state, cursor, key, elements)
            return Value(
                name=member.name,
                kind=key,
                values=self._take(state, cursor, key, count),
            )
        inner = self.registry.get(member.type_name or "")
        if inner is None:
            return Value(name=member.name, kind="array")
        if count is None:
            count = 0
        children = []
        resolved: dict[tuple[int, str], int] = {}
        for _ in range(count):
            children.append(
                self._element(inner, state, cursor, dict(named), count, resolved)
            )
        return Value(name=member.name, kind="array", children=children)

    def _element(
        self,
        template: Template,
        state,
        cursor,
        named,
        elements: int,
        resolved: dict | None = None,
    ) -> Value:
        """The values one element of a template contributes."""
        result = Value(name=None, kind="element")
        if resolved is None:
            resolved = {}
        sizes = _size_members(template)
        for member in template.members:
            if member.name in sizes:
                # the size of an array is not repeated for every element
                continue
            if member.kind == "primitive":
                key = TYPE_CLASS[member.type_token]
                values = self._take(state, cursor, key, 1)
                result.children.append(Value(name=member.name, kind=key, values=values))
                result.values.extend(values)
                if member.name and values:
                    named[member.name] = values[0]
            elif member.kind == "array" and member.type_token is not None:
                key = TYPE_CLASS[member.type_token]
                count = self._count(member, named)
                if count is None:
                    count = self._resolve(resolved, template, member, state, cursor, key, elements)
                values = self._take(state, cursor, key, count)
                result.children.append(Value(name=member.name, kind=key, values=values))
                result.values.extend(values)
            elif member.kind == "array":
                inner = self.registry.get(member.type_name or "")
                if inner is None:
                    continue
                count = self._count(member, named)
                if count is None:
                    count = 0
                for _ in range(count):
                    nested = self._element(inner, state, cursor, named, count)
                    result.children.extend(nested.children)
                    result.values.extend(nested.values)
            elif member.kind == "reference":
                inner = self.registry.get(member.type_name or "")
                if inner is None:
                    continue
                if self._has_object(inner):
                    nested = self._take(state, cursor, "object", 1)
                    result.children.append(
                        Value(name=member.name, kind="object", values=nested)
                    )
                else:
                    flat = self._element(inner, state, cursor, named, elements)
                    result.children.extend(flat.children)
                    result.values.extend(flat.values)
        return result

    def _has_object(self, template: Template) -> bool:
        """Does the template hold a member that is a nested object?"""
        cached = self._object_cache.get(id(template))
        if cached is not None:
            return cached
        self._object_cache[id(template)] = False  # break the recursion
        result = False
        for member in template.members:
            if member.kind == "reference":
                inner = self.registry.get(member.type_name or "")
                if inner is not None and self._has_object(inner):
                    result = True
                    break
            elif member.kind == "array" and member.type_token is None:
                inner = self.registry.get(member.type_name or "")
                if inner is not None and self._has_object(inner):
                    result = True
                    break
        self._object_cache[id(template)] = result
        return result

    def _count(self, member: Member, named) -> int | None:
        """The number of elements of an array."""
        for dimension in member.dimensions:
            if isinstance(dimension, int):
                return dimension
            if dimension in named:
                return int(named[dimension])  # type: ignore[arg-type]
        return None

    def _resolve(
        self, resolved, template, member, state, cursor, key: str, elements: int
    ) -> int:
        """The length of an array the template does not state.

        `MeshFace` does not repeat the number of its vertex indices, so the
        length of the index list is implied by the number of faces.  The
        value is worked out once and reused for every face.
        """
        key_id = (id(template), member.name or "")
        if key_id in resolved:
            return resolved[key_id]
        if elements <= 0:
            resolved[key_id] = 0
            return 0
        available = len(state[key]) - cursor[key]
        count = max(0, available // elements)
        resolved[key_id] = count
        return count

    @staticmethod
    def _take(state, cursor, key: str, count: int) -> list:
        values = state[key]
        start = cursor[key]
        taken = values[start : start + count]
        cursor[key] = start + len(taken)
        return taken


# --- the command line ------------------------------------------------------


def _format_value(value: Value) -> str:
    if value.kind == "float":
        return "[" + ", ".join(f"{v:.6g}" for v in value.values) + "]"
    if value.kind == "int":
        return "[" + ", ".join(str(v) for v in value.values) + "]"
    if value.kind == "string":
        return repr(value.values[0] if value.values else "")
    if value.kind == "object":
        return value.obj.identifier if value.obj else ""
    if value.kind == "array":
        return f"<{len(value.children)} elements>"
    return repr(value.values)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("path")
    parser.add_argument("--raw", action="store_true", help="do not inflate the container")
    parser.add_argument("--depth", type=int, default=6)
    parser.add_argument("--templates", action="store_true", help="list the templates")
    args = parser.parse_args()

    data = Path(args.path).read_bytes()
    if not args.raw:
        data = xof.decompress(data)

    try:
        parsed = parse(data)
    except XFileError as error:
        print(f"error: {error}")
        return 1

    print(f"magic {parsed.magic!r}")
    if args.templates:
        print(f"\n{len(parsed.templates)} templates:")
        for name, template in parsed.templates.items():
            print(f"  {name:<26} {template.guid}")
            for member in template.members:
                kind = member.kind
                if kind == "primitive":
                    type_name = TOKEN_NAMES.get(member.type_token, "?")
                elif kind == "array":
                    type_name = (
                        TOKEN_NAMES.get(member.type_token, "?")
                        if member.type_token is not None
                        else member.type_name
                    )
                else:
                    type_name = member.type_name
                print(
                    f"      {kind:<9} {type_name:<16} {member.name}"
                    f" {member.dimensions if member.dimensions else ''}"
                )

    decoder = Decoder(parsed.templates)

    def show(obj: Object, values: list[Value], depth: int) -> None:
        indent = "  " * depth
        label = obj.identifier
        if obj.name:
            label += f" {obj.name!r}"
        print(f"{indent}{label}")
        for value in values:
            print(f"{indent}  {str(value.name):<26} {_format_value(value)}")
            if value.kind == "object" and value.obj is not None:
                if depth + 1 < args.depth:
                    show(value.obj, value.children, depth + 1)
            elif value.kind == "array":
                for index, child in enumerate(value.children):
                    if depth + 1 < args.depth:
                        detail = ", ".join(
                            f"{part.name}={part.values}" for part in child.children
                        )
                        print(f"{indent}    [{index}] {detail}")

    print(f"\n{len(parsed.objects)} objects:")
    for obj in parsed.objects:
        show(obj, decoder.decode(obj), 0)
    return 0


if __name__ == "__main__":
    sys.exit(main())
