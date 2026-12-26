#!/usr/bin/env python3
"""DirectX .x / .y reader for the 'xof 0303<fmt>0032|0064' container.

Supported containers:
  xof 0303bzip / tzip : payload is MSZIP chunks ('CK' + raw deflate, 32 KB each)
  xof 0303txt / bin   : payload is used as-is (binary tokens / text)
Only binary token streams are parsed here (tokens listed in TOKEN below).
"""
import struct, zlib, sys, os, json

TOKEN = {  # verified against template bodies in extracted/*.x
    0x01: 'NAME', 0x02: 'STRING', 0x03: 'INTEGER', 0x05: 'GUID',
    0x06: 'INTEGER_LIST', 0x07: 'FLOAT_LIST',
    0x0A: 'OBRACE', 0x0B: 'CBRACE', 0x0C: 'OPAREN', 0x0D: 'CPAREN',
    0x0E: 'OBRACKET', 0x0F: 'CBRACKET', 0x10: 'OANGLE', 0x11: 'CANGLE',
    0x12: 'DOT', 0x13: 'COMMA', 0x14: 'SEMICOLON', 0x1F: 'TEMPLATE',
    0x28: 'WORD', 0x29: 'DWORD', 0x2A: 'FLOAT', 0x2B: 'DOUBLE', 0x2C: 'CHAR',
    0x2D: 'UCHAR', 0x2E: 'SWORD', 0x2F: 'SDWORD', 0x30: 'VOID', 0x31: 'LPSTR',
    0x32: 'UNICODE', 0x33: 'CSTRING', 0x34: 'ARRAY',
}
PRIMITIVE_TOKENS = set(range(0x28, 0x35))
NO_DATA = {0x0C, 0x0D, 0x0E, 0x0F, 0x10, 0x11, 0x12, 0x13, 0x14} | PRIMITIVE_TOKENS


def decode_container(raw: bytes):
    """Return (header_tag, float_bits, payload_bytes)."""
    if raw[:4] != b'xof ':
        raise ValueError('not an xof file')
    tag = raw[4:16].decode('ascii', 'replace')   # e.g. '0303bzip0032'
    fmt = tag[4:8]
    float_bits = int(tag[8:12])
    body = raw[16:]
    if fmt in ('bzip', 'tzip'):
        total = struct.unpack('<I', body[:4])[0]
        p, out, hist = 4, bytearray(), b''
        while len(out) < total and p + 4 <= len(body):
            us, cs = struct.unpack('<HH', body[p:p + 4]); p += 4
            if body[p:p + 2] != b'CK':
                raise ValueError(f'MSZIP chunk without CK at {p}')
            p += 2
            d = zlib.decompressobj(-15, zdict=hist) if hist else zlib.decompressobj(-15)
            chunk = d.decompress(body[p:p + cs - 2]) + d.flush()
            p += cs - 2
            out += chunk
            hist = bytes(out[-32768:])
        return tag, float_bits, bytes(out)
    return tag, float_bits, body


class Reader:
    def __init__(self, data, float_bits):
        self.d, self.p, self.fb = data, 0, float_bits
    def u16(self):
        v = struct.unpack_from('<H', self.d, self.p)[0]; self.p += 2; return v
    def u32(self):
        v = struct.unpack_from('<I', self.d, self.p)[0]; self.p += 4; return v
    def f(self):
        if self.fb == 32:
            v = struct.unpack_from('<f', self.d, self.p); self.p += 4
        else:
            v = struct.unpack_from('<d', self.d, self.p); self.p += 8
        return v[0]
    def bytes_(self, n):
        v = self.d[self.p:self.p + n]; self.p += n; return v


def parse(data: bytes, float_bits: int):
    """Token-tree parser. Returns list of top-level nodes.

    object node: {'kind':'object','type':str,'name':str|None,'children':[...]}
    leaf values: ('int',v) ('float',v) ('str',s) ('guid',b) ('ints',[..]) ('floats',[..]) ('ref',name)
    """
    r = Reader(data, float_bits)
    root = {'kind': 'root', 'type': None, 'name': None, 'children': []}
    stack = [root]
    pending = []          # NAME tokens waiting to become an object header
    def flush_pending_as_refs(cur):
        for nm in pending:
            cur['children'].append(('ref', nm))
        pending.clear()
    while r.p < len(data):
        t = r.u16()
        cur = stack[-1]
        if t == 0x01:                      # NAME
            n = r.u32(); s = r.bytes_(n).decode('latin-1')
            if len(pending) == 2:
                flush_pending_as_refs(cur)
            pending.append(s)
            continue
        if pending and t != 0x0A:          # header not followed by '{' -> plain refs
            flush_pending_as_refs(cur)
        if t == 0x0A:                      # OBRACE opens an object or block
            if pending:
                obj = {'kind': 'object', 'type': pending[0],
                       'name': pending[1] if len(pending) == 2 else None, 'children': []}
                pending.clear()
            else:
                obj = {'kind': 'block', 'type': None, 'name': None, 'children': []}
            cur['children'].append(obj)
            stack.append(obj)
        elif t == 0x0B:                    # CBRACE
            if len(stack) <= 1:
                raise ValueError(f'unbalanced CBRACE at {r.p}')
            stack.pop()
        elif t == 0x02:
            n = r.u32(); cur['children'].append(('str', r.bytes_(n).decode('latin-1')))
        elif t == 0x03:
            cur['children'].append(('int', r.u32()))
        elif t == 0x05:
            cur['children'].append(('guid', r.bytes_(16)))
        elif t == 0x06:
            n = r.u32(); cur['children'].append(('ints', [r.u32() for _ in range(n)]))
        elif t == 0x07:
            n = r.u32(); cur['children'].append(('floats', [r.f() for _ in range(n)]))
        elif t == 0x1F:                    # TEMPLATE declaration
            n_tok = r.u16(); assert n_tok == 0x01, f'template name token {n_tok:#x}'
            n = r.u32(); name = r.bytes_(n).decode('latin-1')
            tpl = {'kind': 'template', 'type': name, 'name': None, 'children': []}
            root['children'].append(tpl)
            _skip_template(r, tpl)
        elif t in NO_DATA:
            pass
        else:
            raise ValueError(f'unknown token {t:#x} at offset {r.p - 2}')
    if pending:
        flush_pending_as_refs(root)
    if len(stack) != 1:
        raise ValueError('unterminated object at EOF')
    return root['children']


def _skip_template(r, tpl):
    """Consume a template declaration body (OBRACE ... CBRACE)."""
    depth = 0
    while True:
        t = r.u16()
        if t == 0x0A:
            depth += 1
        elif t == 0x0B:
            depth -= 1
            if depth == 0:
                return
        elif t == 0x01:
            n = r.u32(); r.bytes_(n)
        elif t == 0x05:
            r.bytes_(16)
        elif t == 0x03:
            r.u32()
        elif t in NO_DATA or t == 0x02:
            if t == 0x02:
                n = r.u32(); r.bytes_(n)
        else:
            raise ValueError(f'template token {t:#x} at {r.p-2}')


def check_file(path):
    raw = open(path, 'rb').read()
    tag, fb, payload = decode_container(raw)
    tree = parse(payload, fb)
    return tag, len(payload), tree


if __name__ == '__main__':
    p = sys.argv[1]
    tag, n, tree = check_file(p)
    print(tag, n, len(tree))



def parse_text(payload: bytes):
    """Text xof ('xof 0303txt 0032'). Produces the same node shape as parse().

    Number statements inside an object are emitted as 'ints' or 'floats' leaves.
    Consecutive leaves of the same kind are merged, which gives the same flattened
    layout as the binary parser (mesh positions -> one 'floats' leaf; the face
    list starts with nFaces, as in binary).
    """
    import re
    text = re.sub(r'//[^\n]*', '', payload.decode('latin-1'))
    toks = re.findall(r'"[^"]*"|[{};,]|[-+]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][-+]?\d+)?|[A-Za-z_][A-Za-z0-9_\-]*', text)
    root = {'kind': 'root', 'type': None, 'name': None, 'children': []}
    stack = [root]
    pending = []
    stmt = []

    def emit_stmt():
        if stmt:
            if all(('.' not in t and 'e' not in t.lower()) for t in stmt):
                stack[-1]['children'].append(('ints', [int(t) for t in stmt]))
            else:
                stack[-1]['children'].append(('floats', [float(t) for t in stmt]))
            stmt.clear()

    i = 0
    while i < len(toks):
        t = toks[i]; i += 1
        if t.startswith('"'):
            emit_stmt()
            stack[-1]['children'].append(('str', t[1:-1]))
        elif t == '{':
            emit_stmt()
            if pending:
                obj = {'kind': 'object', 'type': pending[0],
                       'name': pending[1] if len(pending) == 2 else None, 'children': []}
            else:
                obj = {'kind': 'block', 'type': None, 'name': None, 'children': []}
            pending.clear()
            stack[-1]['children'].append(obj)
            stack.append(obj)
        elif t == '}':
            emit_stmt()
            if len(stack) > 1:
                stack.pop()
        elif t == ';':
            emit_stmt()
        elif t == ',':
            pass
        elif re.match(r'^[-+]?(\d|\.\d)', t):
            stmt.append(t)
        else:
            emit_stmt()
            pending.append(t)
            if i < len(toks) and toks[i] != '{' and not re.match(r'^[A-Za-z_"]', toks[i]):
                # bare identifier not used as a header (e.g. a reference)
                stack[-1]['children'].append(('ref', t))
                pending.clear()

    def merge(children):
        out = []
        for c in children:
            if isinstance(c, dict):
                c['children'] = merge(c['children'])
                out.append(c)
            elif out and isinstance(out[-1], tuple) and isinstance(c, tuple) \
                    and out[-1][0] == c[0] and c[0] in ('ints', 'floats'):
                out[-1] = (c[0], out[-1][1] + c[1])
            else:
                out.append(c)
        return out

    return merge(root['children'])
