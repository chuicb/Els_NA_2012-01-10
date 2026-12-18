#!/usr/bin/env python3
"""Index and query the Hex-Rays export at data/x2.exe.c.

The file is a flat sequence of blocks:
    //----- (00401230) --------------------------------------------------------
    <declaration line>
    { <body> }
"""
from __future__ import annotations

import bisect
import re
import sys

BLOCK_RE = re.compile(r"^//----- \(([0-9A-F]{8})\) -+$")
DECL_RE = re.compile(r"^\s*(?P<decl>[^;{]*\([^;]*\))\s*;?\s*$")


class IdaIndex:
    def __init__(self, path: str):
        self.path = path
        self.lines = open(path, encoding="utf-8", errors="replace").read().split("\n")
        self.blocks: list[tuple[int, str, int]] = []  # (addr, decl, start_line)
        self.addr_index: dict[int, int] = {}
        cur_addr = None
        cur_decl = ""
        cur_start = 0
        for i, l in enumerate(self.lines):
            m = BLOCK_RE.match(l)
            if m:
                if cur_addr is not None:
                    self.blocks.append((cur_addr, cur_decl, cur_start))
                    self.addr_index[cur_addr] = len(self.blocks) - 1
                cur_addr = int(m.group(1), 16)
                cur_decl = ""
                cur_start = i
                continue
            if cur_addr is not None and not cur_decl and l.strip() and not l.strip().startswith("//"):
                cur_decl = l.strip()
        if cur_addr is not None:
            self.blocks.append((cur_addr, cur_decl, cur_start))
            self.addr_index[cur_addr] = len(self.blocks) - 1
        self.starts = [b[2] for b in self.blocks]

    # -- queries ---------------------------------------------------------
    def block_range(self, i: int) -> tuple[int, int]:
        start = self.blocks[i][2]
        end = self.blocks[i + 1][2] if i + 1 < len(self.blocks) else len(self.lines)
        return start, end

    def find_by_name(self, name: str) -> list[tuple[int, str, int]]:
        out = []
        rx = re.compile(r"\b" + re.escape(name) + r"\b")
        for addr, decl, ln in self.blocks:
            if rx.search(decl):
                out.append((addr, decl, ln))
        return out

    def body(self, addr: int) -> str:
        return "\n".join(self.lines[self.block_range(self.addr_index[addr])[0]:
                              self.block_range(self.addr_index[addr])[1]])

    def find_name(self, name: str) -> str:
        cands = self.find_by_name(name)
        for addr, decl, ln in cands:
            d = decl.split("(")[0].strip()
            if d.endswith(name) or d.endswith("::" + name):
                return self.body(addr)
        if cands:
            return self.body(cands[0][0])
        raise KeyError(name)

    def grep(self, pattern: str, limit: int = 200) -> list[tuple[int, str, int]]:
        rx = re.compile(pattern, re.IGNORECASE)
        out = []
        for addr, decl, ln in self.blocks:
            if rx.search(decl):
                out.append((addr, decl, ln))
                if len(out) >= limit:
                    break
        return out

    def grep_body(self, pattern: str, limit: int = 200,
                  ctx: int = 0) -> list[tuple[int, str, int]]:
        """Search the *body* of every block, not just its declaration."""
        rx = re.compile(pattern, re.IGNORECASE)
        out = []
        for i, (addr, decl, ln) in enumerate(self.blocks):
            s, e = self.block_range(i)
            body = "\n".join(self.lines[s:e])
            if rx.search(body):
                out.append((addr, decl, ln))
                if len(out) >= limit:
                    break
        return out

    def co_grep(self, patterns: list[str], limit: int = 200):
        """Blocks whose body contains *all* given patterns."""
        rxs = [re.compile(p, re.IGNORECASE) for p in patterns]
        out = []
        for i, (addr, decl, ln) in enumerate(self.blocks):
            s, e = self.block_range(i)
            body = "\n".join(self.lines[s:e])
            if all(r.search(body) for r in rxs):
                out.append((addr, decl, ln))
                if len(out) >= limit:
                    break
        return out


def main():
    idx = IdaIndex(sys.argv[1] if len(sys.argv) > 1 else "data/x2.exe.c")
    cmd = sys.argv[2] if len(sys.argv) > 2 else "help"
    if cmd == "find":
        for addr, decl, ln in idx.find_by_name(sys.argv[3]):
            print(f"0x{addr:08X} line {ln}: {decl}")
    elif cmd == "body":
        print(idx.find_name(sys.argv[3]))
    elif cmd == "at":
        print(idx.body(int(sys.argv[3], 16)))
    elif cmd == "grep":
        for addr, decl, ln in idx.grep(sys.argv[3]):
            print(f"0x{addr:08X} line {ln}: {decl}")
    elif cmd == "grepbody":
        for addr, decl, ln in idx.grep_body(sys.argv[3]):
            print(f"0x{addr:08X} line {ln}: {decl}")
    elif cmd == "cogrep":
        pats = sys.argv[3:]
        for addr, decl, ln in idx.co_grep(pats):
            print(f"0x{addr:08X} line {ln}: {decl}")
    elif cmd == "stats":
        print(f"blocks: {len(idx.blocks)}")
    else:
        print(__doc__)


if __name__ == "__main__":
    main()
