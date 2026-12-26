#!/usr/bin/env python3
"""Resolve STR_ID_* references used by mined game data.

Input : analysis/lua-data/StringID_def.lua.json  (STR_ID_* -> numeric id)
        analysis/game-data/*.json                 (mined templet calls)
Output: analysis/game-data/string-ids.json        (name -> id, all 15,593 defs)
        analysis/game-data/string-refs.json       (refs used, count, id, found?)

Finding: STR_ID_N maps to N for 15,592 entries; STR_ID_EMPTY maps to -1.
The localized text itself is NOT present in the extracted archives
(no string-table file, no RT_STRING in x2.exe). This script resolves IDs only.
"""
import json, glob, re, collections, os

LUA = 'analysis/lua-data/StringID_def.lua.json'
GAME = 'analysis/game-data'

def main():
    defs = {k: v for k, v in json.load(open(LUA, encoding='utf-8'))['globals'].items()
            if k.startswith('STR_ID_')}
    json.dump(defs, open(os.path.join(GAME, 'string-ids.json'), 'w'), indent=0, sort_keys=True)
    refs = collections.Counter(); where = collections.defaultdict(set)
    for f in sorted(glob.glob(os.path.join(GAME, '*.json'))):
        if os.path.basename(f) in ('string-ids.json', 'string-refs.json'):
            continue
        for row in json.load(open(f, encoding='utf-8')):
            for m in re.findall(r'\$ref:(STR_ID_[A-Za-z0-9_]+)', json.dumps(row['args'])):
                refs[m] += 1; where[m].add(os.path.basename(f))
    out = {r: {'count': refs[r], 'id': defs.get(r), 'found': r in defs,
               'used_by': sorted(where[r])[:5]} for r in sorted(refs)}
    json.dump(out, open(os.path.join(GAME, 'string-refs.json'), 'w'), indent=1)
    print(f'defs={len(defs)} distinct_refs={len(refs)} total_refs={sum(refs.values())} '
          f'missing={sum(1 for r in refs if r not in defs)}')

if __name__ == '__main__':
    main()
