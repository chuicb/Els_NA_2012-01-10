#!/usr/bin/env python3
"""Decoder for the localized string table `.ess` files (general.ess, Script.ess).

Source of truth: data/x2.exe.c, sub_47B5A0 (line ~97926) and its caller sub_47BA00.
Caller passes FileName = "General.ess" (x2.exe .rdata at 0xB69480) and "Script.ess"
(0xB69468). The file is NOT inside any KOM archive; it ships loose in data/.

File format (verified in the decompiled loader):
  * UTF-16LE, starts with BOM FFFE (the loader skips 2 bytes).
  * One entry per line, lines end with CRLF (\r\n).
  * Each code unit of the line (excluding the CRLF) is XORed with 0x10.
  * Line = "<id>\t<text>" where TAB is word 0x09 (word_B6ADB8).
  * <id> is parsed with wtoi(); the loader requires id == zero-based line index
    (`v14 == v20`), otherwise it stores an empty string for that index.
  * In <text>, the two-character sequence backslash + 'n' (off_B6ADB0) is replaced
    by CRLF.

Usage:
  python3 tools/ess/ess.py <file.ess> [out.json]
  python3 tools/ess/ess.py --check <file.ess>
"""
import json
import re
import sys


def decode(data: bytes):
    """Returns (entries, report). entries[i] is the text at index i."""
    if data[:2] != b'\xff\xfe':
        raise ValueError('missing UTF-16LE BOM')
    text = data[2:].decode('utf-16-le')
    lines = text.split('\n')
    if lines and lines[-1] == '':
        lines.pop()
    entries = []
    id_mismatch = []
    no_tab = 0
    for idx, raw in enumerate(lines):
        line = raw[:-1] if raw.endswith('\r') else raw
        # The loader cuts at the first CRLF; here the line is already split on LF.
        dec = ''.join(chr(ord(c) ^ 0x10) for c in line)
        tab = dec.find('\t')
        if tab == -1:
            no_tab += 1
            left, body = dec, ''
        else:
            left, body = dec[:tab], dec[tab + 1:]
        m = re.match(r'\s*([+-]?\d+)', left)     # wtoi(): leading integer, 0 if none
        ident = int(m.group(1)) if m else 0
        if ident != idx:
            id_mismatch.append((idx, ident))
        entries.append(body.replace('\\n', '\r\n'))
    report = dict(lines=len(lines), no_tab_lines=no_tab, id_mismatch=len(id_mismatch),
                  id_mismatch_examples=id_mismatch[:10])
    return entries, report


def main(argv):
    if not argv:
        print(__doc__)
        return 2
    check_only = argv[0] == '--check'
    path = argv[1] if check_only else argv[0]
    with open(path, 'rb') as fh:
        data = fh.read()
    entries, report = decode(data)
    print(json.dumps(report, ensure_ascii=False))
    if not check_only and len(argv) > 1:
        with open(argv[1], 'w', encoding='utf-8') as fh:
            json.dump(entries, fh, ensure_ascii=False, indent=0)
        print('wrote', argv[1], len(entries), 'entries')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
