#!/usr/bin/env python3
"""KSM skinned-mesh reader (game-specific format, 'KSM ' magic, version 0x200).

Layout (reconstructed from the loader in data/x2.exe.c: sub_4D8830, sub_4D7D20, sub_4E33D0):
  header 32 B : 'KSM ', u32 version, u32 sectionOffset, 4 f32 (bounds), u32 boneCount
  bones 84 B  : u32 nameOff, 16 f32 matrix, f32 +68, u32 containerOff(+72),
                i32 sibling(+76), i32 firstChild(+80)     (D3DXFRAME-style tree)
  container 56 B (at containerOff): u32 nameOff, FVF, flags, numBones, boneOff,
                numVerts, vertOff, numFaces, idxOff, attrOff, numSkin, skinOff, 0, 0
     bone list  : numBones * 72 B  (64 B matrix, u32 @64, u32 nameOff @68)
     vertices   : numVerts * FVF stride
     indices    : numFaces*3 * (2 B, or 4 B when flags&1)
     attributes : numFaces * u32
     skin       : numSkin * 76 B (64 B matrix, u32 boneIndex, u32 nInfl, u32 inflOff)
                  influence block at inflOff: nInfl * u32 vertex index, then nInfl * f32 weight
  animation section at sectionOffset: 'KAC ', u32 version(0x100), u32 setCount,
     setCount u32 offsets at +12 (relative to section; set layout not decoded yet)

Usage: python3 tools/xof/ksm.py <file.x> | --scan <dir> <report.json>
"""
import struct, sys, os, glob, json


def _u32(b, o): return struct.unpack_from('<I', b, o)[0]
def _i32(b, o): return struct.unpack_from('<i', b, o)[0]
def _f32(b, o): return struct.unpack_from('<f', b, o)[0]


def read_name(b, off):
    n = _u32(b, off)
    return b[off + 4:off + 4 + n].decode('latin-1')


def fvf_stride(fvf):
    """Vertex stride as D3DXGetFVFVertexSize computes it."""
    size = 0
    pos = fvf & 0xE
    if pos == 0x2: size += 12
    elif pos == 0x4: size += 16
    elif pos >= 0x6:
        size += 12 + 4 * ((pos >> 1) - 1)
    if fvf & 0x10: size += 12           # normal
    if fvf & 0x20: size += 4            # point size
    if fvf & 0x40: size += 4            # diffuse
    if fvf & 0x80: size += 4            # specular
    count = (fvf >> 8) & 0xF
    for i in range(count):
        kind = (fvf >> (16 + 2 * i)) & 0x3
        size += {0: 8, 1: 12, 2: 16, 3: 4}[kind]
    return size


def read_container(b, off, nbones_frames):
    hdr = struct.unpack_from('<14I', b, off)
    nameoff, fvf, flags, nbones, boneoff, nverts, vertoff, nfaces, idxoff, attroff, nskin, skinoff = hdr[:12]
    name = read_name(b, nameoff) if nameoff else '<no_name>'
    c = dict(name=name, fvf=hex(fvf), flags=flags, num_bones=nbones, num_verts=nverts,
             num_faces=nfaces, num_skin=nskin, offsets=dict(bones=boneoff, verts=vertoff,
             idx=idxoff, attr=attroff, skin=skinoff))
    stride = fvf_stride(fvf)
    c['stride'] = stride
    # bone list
    bones = []
    for i in range(nbones):
        o = boneoff + 72 * i
        bones.append(dict(matrix=list(struct.unpack_from('<16f', b, o)),
                          unknown64=_u32(b, o + 64), name=read_name(b, _u32(b, o + 68))))
    c['bones'] = bones
    # vertices (raw position floats only; full attribute decode is FVF-dependent)
    c['positions'] = [struct.unpack_from('<3f', b, vertoff + stride * v) for v in range(nverts)] if stride >= 12 else []
    # indices
    isz = 4 if flags & 1 else 2
    fmt = '<%d%s' % (nfaces * 3, 'I' if isz == 4 else 'H')
    c['indices'] = list(struct.unpack_from(fmt, b, idxoff)) if nfaces else []
    c['attributes'] = list(struct.unpack_from('<%dI' % nfaces, b, attroff)) if nfaces else []
    # skin
    skins = []
    for i in range(nskin):
        o = skinoff + 76 * i
        bi, ninf, infoff = _u32(b, o + 64), _u32(b, o + 68), _u32(b, o + 72)
        idx = list(struct.unpack_from('<%dI' % ninf, b, infoff)) if ninf else []
        wts = list(struct.unpack_from('<%df' % ninf, b, infoff + 4 * ninf)) if ninf else []
        skins.append(dict(bone_index=bi, matrix=list(struct.unpack_from('<16f', b, o)),
                          vertices=idx, weights=wts))
    c['skin'] = skins
    return c


def parse(path):
    b = open(path, 'rb').read()
    if b[:4] != b'KSM ':
        raise ValueError('not KSM')
    version = _u32(b, 4); secoff = _u32(b, 8)
    bounds = list(struct.unpack_from('<4f', b, 12)); nb = _u32(b, 28)
    bones = []
    for i in range(nb):
        o = 32 + 84 * i
        bones.append(dict(name=read_name(b, _u32(b, o)),
                          matrix=list(struct.unpack_from('<16f', b, o + 4)),
                          f68=_f32(b, o + 68), container_off=_u32(b, o + 72),
                          sibling=_i32(b, o + 76), child=_i32(b, o + 80)))
    containers = []
    for i, bn in enumerate(bones):
        if bn['container_off']:
            c = read_container(b, bn['container_off'], nb)
            c['bone'] = i
            containers.append(c)
    anim = None
    if secoff and secoff + 16 <= len(b):
        magic, aver, aset = struct.unpack_from('<3I', b, secoff)
        n = aset if aset <= 4096 else 0
        anim = dict(magic=struct.pack('<I', magic).decode('latin-1'), version=aver,
                    sets=aset, set_offsets=list(struct.unpack_from('<%dI' % n, b, secoff + 12)) if n else [])
    return dict(file=path, version=version, section_offset=secoff, bounds=bounds,
                bones=bones, containers=containers, animation=anim, size=len(b))


def check(r):
    """Self-consistency checks; returns list of problems (empty = ok)."""
    probs = []
    if r['section_offset'] >= r['size']: probs.append('section offset out of file')
    for c in r['containers']:
        n = c['num_verts']
        for k, o in c['offsets'].items():
            if o and o > r['size']: probs.append(f'{k} offset out of file')
        if c['indices'] and max(c['indices']) >= n: probs.append('index >= numVerts')
        if c['num_faces'] and c['indices'] and len(c['indices']) != 3 * c['num_faces']:
            probs.append('index count mismatch')
        if c['num_faces'] and c['attributes'] and len(c['attributes']) != c['num_faces']:
            probs.append('attr count mismatch')
        for s in c['skin']:
            if s['vertices'] and max(s['vertices']) >= n: probs.append('skin vertex index >= numVerts')
            if s['bone_index'] >= len(r['bones']): probs.append('skin bone index out of range')
    a = r['animation']
    if a is not None:
        if a['magic'] != 'KAC ' or a['version'] != 256:
            probs.append('animation header unexpected')
        if len(a['set_offsets']) != a['sets']:
            probs.append('animation offset table truncated')
        if any(o >= r['size'] for o in a['set_offsets']):
            probs.append('animation set offset out of file')
    return probs


if __name__ == '__main__':
    if sys.argv[1] == '--scan':
        files = [f for f in glob.glob(os.path.join(sys.argv[2], '**', '*'), recursive=True)
                 if f.lower().endswith(('.x', '.y')) and open(f, 'rb').read(4) == b'KSM ']
        stats = dict(files=0, ok=0, containers=0, bones=0, verts=0, faces=0, anim_sets=0)
        probs = {}
        for f in files:
            stats['files'] += 1
            try:
                r = parse(f)
            except Exception as e:
                probs.setdefault('exception: ' + str(e)[:50], []).append(f); continue
            p = check(r)
            stats['bones'] += len(r['bones']); stats['containers'] += len(r['containers'])
            stats['verts'] += sum(c['num_verts'] for c in r['containers'])
            stats['faces'] += sum(c['num_faces'] for c in r['containers'])
            stats['anim_sets'] += r['animation']['sets'] if r['animation'] else 0
            if p:
                for x in set(p): probs.setdefault(x, []).append(f)
            else:
                stats['ok'] += 1
        print(json.dumps(stats))
        print({k: (len(v), v[0]) for k, v in probs.items()})
    else:
        r = parse(sys.argv[1])
        print('bones', len(r['bones']), 'containers', len(r['containers']), 'anim', r['animation'])
        print('problems', check(r))
        for c in r['containers'][:3]:
            print(' ', c['name'], c['fvf'], 'stride', c['stride'], 'verts', c['num_verts'], 'faces', c['num_faces'], 'skin', c['num_skin'])
