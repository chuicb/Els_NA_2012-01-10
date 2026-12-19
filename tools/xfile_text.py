#!/usr/bin/env python3
"""Reader for the *text* encoding of the DirectX `.x` scene files.

101 of the assets of the client use the text encoding of the `.x` format
(``xof 0303txt 0032``) instead of the binary one.  The text format is the
form Microsoft documented; the binary format of `tools/xfile.py` is its
tokenized twin.

The grammar of the text format is

    file     := header (template | object)*
    template := "template" name "{" guid members "}"
    object   := name name? "{" values "}"

and the values of an object are separated by ";" and ",".  The template
registry of the file says how the values belong together, so the reader
walks the members of the template of an object and takes the values they
need.

    python3 tools/xfile_text.py analysis/extracted/Arme_ChargeMp2.X
"""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import xfile  # noqa: E402
from xfile import Member, Object, Part, Template, XFile, XFileError  # noqa: E402

# the primitive type keywords of the text format
PRIMITIVE_KEYWORDS = {
    "WORD": xfile.TOKEN_WORD,
    "DWORD": xfile.TOKEN_DWORD,
    "FLOAT": xfile.TOKEN_FLOAT,
    "DOUBLE": xfile.TOKEN_DOUBLE,
    "CHAR": xfile.TOKEN_CHAR,
    "UCHAR": xfile.TOKEN_UCHAR,
    "SWORD": xfile.TOKEN_SWORD,
    "SDWORD": xfile.TOKEN_SDWORD,
    "VOID": xfile.TOKEN_VOID,
    "LPSTR": xfile.TOKEN_LPSTR,
    "UNICODE": xfile.TOKEN_UNICODE,
    "CSTRING": xfile.TOKEN_CSTRING,
    "STRING": xfile.TOKEN_STRING,
}


class Token:
    """One token of the text stream."""

    __slots__ = ("kind", "text", "value", "offset")

    def __init__(self, kind: str, text: str, value=None, offset: int = 0) -> None:
        self.kind = kind
        self.text = text
        self.value = value
        self.offset = offset

    def __repr__(self) -> str:  # pragma: no cover - for debugging
        return f"Token({self.kind}, {self.text!r})"


def tokenize(text: str) -> list[Token]:
    """Splits the text format into tokens."""
    tokens: list[Token] = []
    index = 0
    length = len(text)
    while index < length:
        char = text[index]
        if char.isspace():
            index += 1
            continue
        if char == "/" and text.startswith("//", index):
            end = text.find("\n", index)
            index = length if end < 0 else end + 1
            continue
        if char == "#":
            end = text.find("\n", index)
            index = length if end < 0 else end + 1
            continue
        if char == "<":
            end = text.find(">", index)
            if end < 0:
                raise XFileError("a GUID is not closed")
            tokens.append(Token("guid", text[index + 1 : end], None, index))
            index = end + 1
            continue
        if char == '"':
            end = text.find('"', index + 1)
            if end < 0:
                raise XFileError("a string is not closed")
            tokens.append(Token("string", text[index + 1 : end], None, index))
            index = end + 1
            continue
        if char.isdigit() or (
            char in "+-"
            and index + 1 < length
            and (text[index + 1].isdigit() or text[index + 1] == ".")
        ):
            end = index
            if text[end] in "+-":
                end += 1
            seen_dot = False
            while end < length:
                current = text[end]
                if current.isdigit():
                    end += 1
                elif current == "." and not seen_dot:
                    seen_dot = True
                    end += 1
                elif current in "eE" and end > index:
                    end += 1
                    if end < length and text[end] in "+-":
                        end += 1
                else:
                    break
            body = text[index:end]
            value = float(body) if seen_dot or "e" in body.lower() else int(body)
            tokens.append(Token("number", body, value, index))
            index = end
            continue
        if char.isalpha() or char == "_":
            end = index
            while end < length and (text[end].isalnum() or text[end] == "_"):
                end += 1
            tokens.append(Token("word", text[index:end], None, index))
            index = end
            continue
        if char in "{}[];,":
            tokens.append(Token(char, char, None, index))
            index += 1
            continue
        if char == ".":
            tokens.append(Token("dot", ".", None, index))
            index += 1
            continue
        raise XFileError(f"unexpected character {char!r} at {index}")
    return tokens


class TextReader:
    """A cursor over the tokens of the text stream."""

    def __init__(self, tokens: list[Token]) -> None:
        self.tokens = tokens
        self.index = 0

    def at_end(self) -> bool:
        return self.index >= len(self.tokens)

    def peek(self) -> Token | None:
        if self.index >= len(self.tokens):
            return None
        return self.tokens[self.index]

    def next(self) -> Token:
        token = self.peek()
        if token is None:
            raise XFileError("the stream ends too early")
        self.index += 1
        return token

    def expect(self, kind: str) -> Token:
        token = self.next()
        if token.kind != kind:
            raise XFileError(
                f"expected {kind!r} but found {token.kind!r} ({token.text!r})"
                f" at {token.offset}"
            )
        return token

    def accept(self, kind: str) -> bool:
        token = self.peek()
        if token is not None and token.kind == kind:
            self.index += 1
            return True
        return False


def _guid(text: str) -> str:
    parts = text.strip().split("-")
    if len(parts) != 5:
        return text.strip().upper()
    return "-".join(part.upper() for part in parts)


def parse_text(data: bytes) -> XFile:
    """Parses a text encoded `.x` stream."""
    text = data.decode("utf-8", "replace")
    if not text.startswith("xof "):
        raise XFileError(f"bad magic {text[:16]!r}")
    end = text.find("\n")
    if end < 0:
        raise XFileError("the file has no body")
    header = text[:end].strip()
    reader = TextReader(tokenize(text[end + 1 :]))

    result = XFile(magic=header)
    while not reader.at_end():
        token = reader.peek()
        if token is None:
            break
        if token.kind == "word" and token.text == "template":
            template = _parse_template(reader)
            result.templates[template.name] = template
            continue
        result.objects.append(_parse_object(reader, result.templates))
    return result


def _parse_template(reader: TextReader) -> Template:
    reader.expect("word")
    name = reader.expect("word").text
    reader.expect("{")
    guid = _guid(reader.expect("guid").text)
    template = Template(name=name, guid=guid)

    while True:
        token = reader.peek()
        if token is None:
            raise XFileError("the template is not closed")
        if token.kind == "}":
            reader.next()
            break
        if token.kind == "[":
            reader.next()
            options: list[str] = []
            while True:
                inner = reader.peek()
                if inner is None:
                    raise XFileError("the option list is not closed")
                if inner.kind == "]":
                    reader.next()
                    break
                if inner.kind == "dot":
                    while reader.peek() is not None and reader.peek().kind == "dot":
                        reader.next()
                    options.append("...")
                    continue
                if inner.kind == "word":
                    options.append(reader.next().text)
                    if reader.peek() is not None and reader.peek().kind == "guid":
                        reader.next()
                    continue
                raise XFileError(f"unexpected token {inner.text!r} in the options")
            template.options = options
            continue
        template.members.append(_parse_member(reader))
    return template


def _parse_member(reader: TextReader) -> Member:
    token = reader.next()
    if token.kind != "word":
        raise XFileError(f"expected a type but found {token.text!r}")
    if token.text == "array":
        element = reader.expect("word")
        name = reader.expect("word").text
        member = Member(kind="array", name=name)
        if element.text in PRIMITIVE_KEYWORDS:
            member.type_token = PRIMITIVE_KEYWORDS[element.text]
        else:
            member.type_name = element.text
        while reader.accept("["):
            size = reader.next()
            if size.kind == "number":
                member.dimensions.append(int(size.value))
            elif size.kind == "word":
                member.dimensions.append(size.text)
            else:
                raise XFileError(f"unexpected dimension {size.text!r}")
            reader.expect("]")
        reader.expect(";")
        return member

    name = reader.expect("word").text
    if token.text in PRIMITIVE_KEYWORDS:
        member = Member(kind="primitive", name=name, type_token=PRIMITIVE_KEYWORDS[token.text])
    else:
        member = Member(kind="reference", name=name, type_name=token.text)
    reader.expect(";")
    return member


def _parse_object(reader: TextReader, registry: dict[str, Template]) -> Object:
    identifier = reader.expect("word").text
    obj = Object(identifier=identifier)
    token = reader.peek()
    if token is not None and token.kind == "word":
        obj.name = reader.next().text
    reader.expect("{")
    template = registry.get(identifier)
    values = _read_values(reader, template, registry) if template else []
    obj.parts = values
    reader.expect("}")
    return obj


def _read_values(reader: TextReader, template: Template, registry) -> list[Part]:
    """Reads the values of an object and groups them into lists."""
    parts: list[Part] = []
    current: dict[str, list] = {"int": [], "float": [], "string": []}

    def flush() -> None:
        for key in ("int", "float", "string"):
            if current[key]:
                parts.append(Part(kind=key, values=current[key]))
                current[key] = []

    while True:
        token = reader.peek()
        if token is None or token.kind == "}":
            break
        if token.kind == "number":
            reader.next()
            value = token.value
            if isinstance(value, int):
                current["int"].append(value)
            else:
                current["float"].append(value)
            reader.accept(";")
            reader.accept(",")
            continue
        if token.kind == "string":
            reader.next()
            current["string"].append(token.text)
            reader.accept(";")
            reader.accept(",")
            continue
        if token.kind == "word":
            nested = _parse_object(reader, registry)
            flush()
            parts.append(Part(kind="object", obj=nested))
            reader.accept(";")
            reader.accept(",")
            continue
        if token.kind in ";,":
            reader.next()
            continue
        raise XFileError(f"unexpected token {token.text!r} at {token.offset}")

    flush()
    return parts


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("path")
    parser.add_argument("--depth", type=int, default=4)
    args = parser.parse_args()

    data = Path(args.path).read_bytes()
    try:
        parsed = parse_text(data)
    except XFileError as error:
        print(f"error: {error}")
        return 1

    print(f"magic {parsed.magic!r}")
    print(f"\n{len(parsed.templates)} templates:")
    for name, template in parsed.templates.items():
        print(f"  {name:<26} {template.guid}")
        for member in template.members:
            print(f"      {member.kind:<9} {member.name}")
    print(f"\n{len(parsed.objects)} objects:")
    for obj in parsed.objects:
        print(f"  {obj.identifier} {obj.name!r}")
        for part in obj.parts:
            if part.kind == "object" and part.obj is not None:
                print(f"      {part.obj.identifier} {part.obj.name!r}")
            else:
                values = part.values if len(part.values) <= 10 else part.values[:10] + ["..."]
                print(f"      {part.kind}: {values}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
