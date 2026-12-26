#!/usr/bin/env python3
"""KME static-mesh reader ('KME ' magic, version 0x200).

Layout, reconstructed from the loader in data/x2.exe.c (around lines 173700-174760,
the function that calls sub_4E2910(…, 0x3C) and then D3DXCreateMeshFVF):

  header 60 B (all little-endian):
    +0   u32  magic 'KME '
    +4   u32  version (0x200)
    +8   u32  FVF (0x152 in all 253 corpus files: XYZ | NORMAL | DIFFUSE | TEX1)
    +12  u32  flags (bit0 = 32-bit indices; 0 in the corpus, so 16-bit indices)
    +16  u32  materialCount (the loader names it nBones; see material record below)
    +20  u32  materialTableOffset (72-byte records)
    +24  u32  vertexCount
    +28  u32  vertexOffset (stride from FVF)
    +32  u32  faceCount
    +36  u32  indexOffset (3 * faceCount indices)
    +40  u32  attributeOffset (faceCount u32; 0 = none)
    +44  f32  x3  bounding-sphere centre
    +56  f32      bounding-sphere radius
  material record (72 B; same 72-byte shape as the KSM container table, but the
    matrix is unused here and the name is a texture file):
    +0   16 f32  unused matrix (64 B; not read)
    +64  u32     unknown
    +68  u32     name offset (length-prefixed string) -> texture name, e.g. '*.dds'
  Face attribute ids index this material table. Verified: all 707 names end in
  '.dds' and every attribute id < materialCount in all 253 files.

Verified on extracted/Elder_Village_Bank_alpa.Y: material table 60..204, vertices 267..1995,
indices 1995..2163, attributes 2163..2275 = file size.

Usage:
  python3 tools/xof/kme.py <file.Y>
  python3 tools/xof/kme.py --scan <dir> [report.json]
"""
import glob
import json
import math
import os
import struct
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from ksm import _u32, _f32, read_name, fvf_stride  # noqa: E402

MAGIC = b'KME '
HEADER_SIZE = 60


def parse(path):
    with open(path, 'rb') as fh:
        b = fh.read()
    if len(b) < HEADER_SIZE or b[:4] != MAGIC:
        raise ValueError('not a KME file')
    version = _u32(b, 4)
    fvf = _u32(b, 8)
    flags = _u32(b, 12)
    nbones = _u32(b, 16)
    bone_off = _u32(b, 20)
    nverts = _u32(b, 24)
    vert_off = _u32(b, 28)
    nfaces = _u32(b, 32)
    idx_off = _u32(b, 36)
    attr_off = _u32(b, 40)
    centre = [_f32(b, 44), _f32(b, 48), _f32(b, 52)]
    radius = _f32(b, 56)

    stride = fvf_stride(fvf)
    idx_size = 4 if flags & 1 else 2

    bones = []
    for i in range(nbones):
        o = bone_off + 72 * i
        matrix = list(struct.unpack_from('<16f', b, o))
        name_off = _u32(b, o + 68)
        name = read_name(b, name_off) if name_off and name_off + 4 <= len(b) else None
        bones.append(dict(matrix=matrix, unknown=_u32(b, o + 64), name_off=name_off, name=name))

    verts = []
    for i in range(nverts):
        o = vert_off + stride * i
        pos = list(struct.unpack_from('<3f', b, o))
        o += 12
        normal = None
        if fvf & 0x10:
            normal = list(struct.unpack_from('<3f', b, o)); o += 12
        diffuse = None
        if fvf & 0x40:
            diffuse = _u32(b, o); o += 4
        uv = []
        for t in range((fvf >> 8) & 0xF):
            uv.append(list(struct.unpack_from('<2f', b, o))); o += 8
        verts.append(dict(pos=pos, normal=normal, diffuse=diffuse, uv=uv))

    indices = list(struct.unpack_from('<%d%s' % (3 * nfaces, 'I' if idx_size == 4 else 'H'),
                                      b, idx_off)) if nfaces else []
    attributes = list(struct.unpack_from('<%dI' % nfaces, b, attr_off)) if (nfaces and attr_off) else []

    return dict(file=path, version=version, fvf=fvf, flags=flags, stride=stride,
                nmaterials=nbones, nverts=nverts, nfaces=nfaces, centre=centre, radius=radius,
                materials=bones, vertices=verts, indices=indices, attributes=attributes,
                offsets=dict(material=bone_off, vertex=vert_off, index=idx_off, attribute=attr_off,
                             end=attr_off + 4 * nfaces if attr_off else idx_off + idx_size * 3 * nfaces),
                size=len(b))


def check(r, warns=None):
    """Structural checks. Returns list of problems (empty = ok)."""
    probs = []
    if warns is None:
        warns = []
    size = r['size']
    if r['version'] != 0x200:
        probs.append('unexpected version')
    if r['fvf'] & 0xE != 0x2:
        probs.append('unsupported position type (not XYZ)')
    if r['flags'] & ~1:
        probs.append('unknown flags')
    if r['nverts'] == 0 or r['nfaces'] == 0:
        probs.append('empty mesh')
    o = r['offsets']
    if o['material'] + 72 * r['nmaterials'] > size: probs.append('material table out of file')
    if o['vertex'] + r['stride'] * r['nverts'] > size: probs.append('vertex block out of file')
    if o['index'] + 3 * r['nfaces'] * (4 if r['flags'] & 1 else 2) > size: probs.append('index block out of file')
    if o['attribute'] and o['attribute'] + 4 * r['nfaces'] > size: probs.append('attribute block out of file')
    if r['indices'] and max(r['indices']) >= r['nverts']: probs.append('index >= nverts')
    for bn in r['materials']:
        if not bn['name_off']: probs.append('bone name offset zero')
        elif bn['name'] is None: probs.append('bone name offset out of file')
        elif not bn['name'].isprintable(): warns.append('bone name not printable')
    if r['attributes'] and len(r['attributes']) != r['nfaces']:
        probs.append('attribute count mismatch')
    if r['attributes'] and max(r['attributes']) >= r['nmaterials']:
        probs.append('attribute id >= material count')
    if any(not math.isfinite(v) for v in r['centre'] + [r['radius']]):
        probs.append('non-finite bounds')
    if r['offsets']['end'] != size:
        warns.append('trailing bytes after attributes: %d' % (size - r['offsets']['end']))
    return probs


def main(argv):
    if not argv:
        print(__doc__)
        return 2
    if argv[0] == '--scan':
        root = argv[1]
        report = argv[2] if len(argv) > 2 else None
        files = [f for f in glob.glob(os.path.join(root, '**', '*'), recursive=True)
                 if f.lower().endswith(('.x', '.y'))]
        stats = dict(files=0, ok=0, verts=0, faces=0)
        probs, warns, per_file = {}, {}, {}
        for f in files:
            with open(f, 'rb') as fh:
                if fh.read(4) != MAGIC:
                    continue
            stats['files'] += 1
            try:
                r = parse(f)
            except Exception as e:
                probs.setdefault('exception: ' + str(e)[:60], []).append(f)
                continue
            w = []
            p = check(r, w)
            stats['materials'] = stats.get('materials', 0) + r['nmaterials']; stats['verts'] += r['nverts']; stats['faces'] += r['nfaces']
            for x in set(w): warns.setdefault(x, []).append(f)
            for x in set(p): probs.setdefault(x, []).append(f)
            if not p:
                stats['ok'] += 1
            per_file[os.path.relpath(f, root)] = dict(materials=r['nmaterials'], verts=r['nverts'],
                                                      faces=r['nfaces'], problems=p, warnings=w)
        print(json.dumps(stats))
        print('problems', {k: (len(v), v[0]) for k, v in probs.items()})
        print('warnings', {k: (len(v), v[0]) for k, v in warns.items()})
        if report:
            with open(report, 'w') as fh:
                json.dump(dict(stats=stats, files=per_file), fh, indent=1)
        return 0
    r = parse(argv[0])
    w = []
    print('fvf 0x%x stride %d materials %d verts %d faces %d' % (r['fvf'], r['stride'], r['nmaterials'], r['nverts'], r['nfaces']))
    print('centre', [round(v, 3) for v in r['centre']], 'radius', round(r['radius'], 3))
    print('materials', [bn['name'] for bn in r['materials']])
    print('problems', check(r, w), 'warnings', w)
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
