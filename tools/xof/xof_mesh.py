#!/usr/bin/env python3
"""Extract frames, meshes, materials and animation key counts from binary xof trees.

Usage:
  python3 tools/xof/xof_mesh.py <file.x> [--json]
  python3 tools/xof/xof_mesh.py --scan <dir> --report report.json
"""
import sys, os, json, glob, argparse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import xof


def _ints(n): return n[1] if n and n[0] == 'ints' else None
def _floats(n): return n[1] if n and n[0] == 'floats' else None


def _split_faces(ints):
    """ints = [nFaces, (count, idx...)*] -> list of index lists."""
    if not ints: return []
    n, i, out = ints[0], 1, []
    for _ in range(n):
        c = ints[i]; out.append(ints[i + 1:i + 1 + c]); i += 1 + c
    return out


def _mesh(obj):
    res = {'name': obj.get('name')}
    kids = obj['children']
    vals = [k for k in kids if isinstance(k, tuple)]
    subs = [k for k in kids if isinstance(k, dict)]
    ints = [v for v in vals if v[0] == 'ints']
    floats = [v for v in vals if v[0] == 'floats']
    nverts = ints[0][1][0] if ints else 0
    pos = floats[0][1] if floats else []
    res['vertex_count'] = nverts
    res['positions'] = [pos[i:i + 3] for i in range(0, len(pos), 3)]
    res['faces'] = _split_faces(ints[1][1]) if len(ints) > 1 else []
    for s in subs:
        if s['type'] == 'MeshNormals':
            nf = [v for v in s['children'] if isinstance(v, tuple)]
            fl = [v for v in nf if v[0] == 'floats']
            res['normals'] = [fl[0][1][i:i + 3] for i in range(0, len(fl[0][1]), 3)] if fl else []
        elif s['type'] == 'MeshTextureCoords':
            fl = [v for v in s['children'] if isinstance(v, tuple) and v[0] == 'floats']
            res['uvs'] = [fl[0][1][i:i + 2] for i in range(0, len(fl[0][1]), 2)] if fl else []
        elif s['type'] == 'MeshMaterialList':
            mats = [c for c in s['children'] if isinstance(c, dict) and c['type'] == 'Material']
            res.setdefault('materials', len(mats))
    res['ok'] = len(res['positions']) == nverts
    idx_ok = all(0 <= i < nverts for f in res['faces'] for i in f)
    res['empty'] = nverts == 0
    res['indices_ok'] = idx_ok  # vacuously true for empty meshes (tracked via 'empty')
    return res


def walk(node, frame_path, out):
    if not isinstance(node, dict): return
    if node['kind'] == 'object' and node['type'] == 'Frame':
        fp = frame_path + [node['name']]
        for c in node['children']:
            walk(c, fp, out)
        return
    if node['kind'] == 'object' and node['type'] == 'Mesh':
        m = _mesh(node); m['frame'] = '/'.join(str(x) for x in frame_path); out['meshes'].append(m)
        return
    if node['kind'] == 'object' and node['type'] == 'AnimationSet':
        out['animation_sets'].append({'name': node['name'],
            'animations': sum(1 for c in node['children'] if isinstance(c, dict) and c['type'] == 'Animation')})
        return
    for c in node.get('children', []):
        walk(c, frame_path, out)


def extract_ksm(path):
    """KSM skinned mesh (tools/xof/ksm.py). Containers are reported as meshes; animation
    sets are summarised (set name, period, track count, keys decoded exactly)."""
    import ksm
    r = ksm.parse(path)
    warns = []
    probs = ksm.check(r, warns)
    out = {'file': path, 'format': 'KSM', 'float_bits': 32, 'meshes': [], 'animation_sets': [],
           'problems': probs, 'warnings': warns}
    for c in r['containers']:
        idx = c['indices'] or []
        out['meshes'].append({
            'frame': c.get('name') or '', 'vertex_count': c['num_verts'],
            'faces': [idx[i:i + 3] for i in range(0, len(idx), 3)],
            'empty': c['num_faces'] == 0, 'ok': not probs,
            'indices_ok': not idx or max(idx) < c['num_verts']})
    anim = r['animation'] or {'animation_sets': []}
    for st in anim['animation_sets']:
        out['animation_sets'].append({'name': st['name'], 'period': st['period'],
                                      'tracks': len(st['tracks']),
                                      'keys_exact': all(t['ok'] for t in st['tracks'])})
    return out


def extract_kme(path):
    """KME static mesh (tools/xof/kme.py): one mesh, materials reported as textures."""
    import kme
    r = kme.parse(path)
    warns = []
    probs = kme.check(r, warns)
    faces = [r['indices'][i:i + 3] for i in range(0, len(r['indices']), 3)]
    return {'file': path, 'format': 'KME', 'float_bits': 32,
            'meshes': [{'frame': 'KME', 'vertex_count': r['nverts'], 'faces': faces,
                        'empty': r['nfaces'] == 0, 'ok': not probs,
                        'indices_ok': not faces or max(r['indices']) < r['nverts']}],
            'animation_sets': [], 'materials': [m['name'] for m in r['materials']],
            'problems': probs, 'warnings': warns}


def extract(path):
    raw = open(path, 'rb').read()
    if raw[:4] == b'KSM ':
        return extract_ksm(path)
    if raw[:4] == b'KME ':
        return extract_kme(path)
    tag, fb, payload = xof.decode_container(raw)
    if raw[8:12] == b'txt ':
        tree = xof.parse_text(payload)
    else:
        tree = xof.parse(payload, fb)
    out = {'file': path, 'format': tag, 'float_bits': fb, 'meshes': [], 'animation_sets': []}
    for top in tree:
        walk(top, [], out)
    return out


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('path', nargs='?')
    ap.add_argument('--json', action='store_true')
    ap.add_argument('--scan')
    ap.add_argument('--report')
    a = ap.parse_args()
    if a.scan:
        files = [f for f in glob.glob(os.path.join(a.scan, '**', '*'), recursive=True)
                 if f.lower().endswith(('.x', '.y'))]
        stats = {'files': 0, 'parsed': 0, 'failed': 0, 'meshes': 0, 'meshes_bad': 0, 'index_bad': 0,
                 'empty_meshes': 0, 'ksm': 0, 'kme': 0, 'problem_files': 0}
        errors = {}
        for f in files:
            stats['files'] += 1
            try:
                r = extract(f); stats['parsed'] += 1
                if r['format'] == 'KSM': stats['ksm'] += 1
                if r['format'] == 'KME': stats['kme'] += 1
                if r.get('problems'): stats['problem_files'] += 1
                stats['meshes'] += len(r['meshes'])
                stats['meshes_bad'] += sum(1 for m in r['meshes'] if not m['ok'])
                stats['index_bad'] += sum(1 for m in r['meshes'] if not m['indices_ok'])
                stats['empty_meshes'] += sum(1 for m in r['meshes'] if m['empty'])
            except Exception as e:
                stats['failed'] += 1; errors.setdefault(str(e)[:60], []).append(f)
        print(json.dumps(stats))
        print({k: (len(v), v[0]) for k, v in sorted(errors.items(), key=lambda kv: -len(kv[1]))[:8]})
        if a.report:
            json.dump({'stats': stats, 'errors': errors}, open(a.report, 'w'), indent=1)
    elif a.path:
        r = extract(a.path)
        if a.json:
            print(json.dumps(r, indent=1)[:4000])
        else:
            print(r['format'], 'meshes', len(r['meshes']), 'anim sets', len(r['animation_sets']))
            for m in r['meshes'][:5]:
                print(' ', m['frame'], m['vertex_count'], 'verts', len(m['faces']), 'faces', 'ok' if m['ok'] else 'MISMATCH')
