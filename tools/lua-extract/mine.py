#!/usr/bin/env python3
"""Mine templet-registration calls from analysis/lua-data/*.json into
analysis/game-data/<category>.json (one JSON array per registering function).

Usage: python3 tools/lua-extract/mine.py
"""
import glob, json, os, re, collections

SRC = 'analysis/lua-data'
OUT = 'analysis/game-data'
# Registration calls we care about: data-table entries, not drawing/UI calls.
PAT = re.compile(r'(Add\w*Templet\w*|Add\w*Data\w*|Add\w*Stat|AddPackageItemData|AddNpcEnumData_LUA|AddWordFilter|AddNickNameWordFilter|AddRandomItemTemplet|AddItemExchangeData)$')

def revive(v):
    """Turn recorder stub markers into plain reference strings."""
    if isinstance(v, dict):
        if set(v.keys()) == {'$stub'}:
            m = re.match(r'<stub (.*)>', v['$stub'])
            return '$ref:' + (m.group(1) if m else v['$stub'])
        return {k: revive(x) for k, x in v.items()}
    if isinstance(v, list):
        return [revive(x) for x in v]
    return v

def main():
    os.makedirs(OUT, exist_ok=True)
    buckets = collections.defaultdict(list)
    for f in sorted(glob.glob(os.path.join(SRC, '*.json'))):
        d = json.load(open(f, encoding='utf-8'))
        src = os.path.basename(f)[:-len('.lua.json')]
        for i, c in enumerate(d.get('calls', [])):
            fn = c.get('fn', '')
            name = fn.split('.')[-1]
            if '(' in fn or not PAT.search(name):
                continue
            args = c.get('args', [])
            payload = [revive(a) for a in args[1:]]  # args[0] is the manager stub
            key = fn.split('.')[-1] if '.' in fn else fn
            buckets[name].append({'source': src, 'seq': i, 'call': fn, 'args': payload})
    for name, rows in sorted(buckets.items()):
        with open(os.path.join(OUT, name + '.json'), 'w', encoding='utf-8') as out:
            json.dump(rows, out, ensure_ascii=False, indent=1)
        print(f'{name:40s} {len(rows):7d} calls  files={len({r["source"] for r in rows})}')

if __name__ == '__main__':
    main()
