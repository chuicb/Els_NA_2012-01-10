#!/usr/bin/env python3
"""Resolve STR_ID_* references used by mined game data.

Input : analysis/lua-data/StringID_def.lua.json  (STR_ID_* -> numeric id)
        analysis/game-data/*.json                 (mined templet calls)
Output: analysis/game-data/string-ids.json        (name -> id, all 15,593 defs)
        analysis/game-data/string-refs.json       (refs used, count, id, found?)

Finding: STR_ID_N maps to N for 15,592 entries; STR_ID_EMPTY maps to -1.
The text lives in data/general.ess (loose file, not in any KOM; see tools/ess/ess.py).
Run `python3 tools/ess/ess.py data/general.ess analysis/strings/general.json` first.
This script resolves each reference to its text (text is null if the id is out of range).
"""
import json, glob, re, collections, os

STRINGS = 'analysis/strings/general.json'

LUA = 'analysis/lua-data/StringID_def.lua.json'
GAME = 'analysis/game-data'

def main():
    defs = {k: v for k, v in json.load(open(LUA, encoding='utf-8'))['globals'].items()
            if k.startswith('STR_ID_')}
    # Identity check: STR_ID_<N> should map to N. Non-numeric names (STR_ID_EMPTY) are
    # skipped by name, not by value, and reported separately.
    identity_ok = identity_bad = 0; sentinels = []
    for k, v in defs.items():
        suffix = k[len('STR_ID_'):]
        if not suffix.isdigit():
            sentinels.append((k, v)); continue
        if isinstance(v, int) and not isinstance(v, bool) and v == int(suffix):
            identity_ok += 1
        else:
            identity_bad += 1
    print(f'identity: {identity_ok} ok, {identity_bad} mismatched, sentinels={sentinels}')
    json.dump(defs, open(os.path.join(GAME, 'string-ids.json'), 'w'), indent=0, sort_keys=True)
    refs = collections.Counter(); where = collections.defaultdict(set)
    for f in sorted(glob.glob(os.path.join(GAME, '*.json'))):
        if os.path.basename(f) in ('string-ids.json', 'string-refs.json'):
            continue
        for row in json.load(open(f, encoding='utf-8')):
            for m in re.findall(r'\$ref:(STR_ID_[A-Za-z0-9_]+)', json.dumps(row['args'])):
                refs[m] += 1; where[m].add(os.path.basename(f))
    texts = json.load(open(STRINGS, encoding='utf-8')) if os.path.exists(STRINGS) else []
    def text_of(name):
        v = defs.get(name)
        if isinstance(v, int) and 0 <= v < len(texts):
            return texts[v]
        return None
    out = {r: {'count': refs[r], 'id': defs.get(r), 'found': r in defs,
               'text': text_of(r), 'used_by': sorted(where[r])[:5]} for r in sorted(refs)}
    resolved = sum(1 for r in refs if out[r]['text'] is not None)
    print(f'text resolved for {resolved}/{len(refs)} distinct refs')
    json.dump(out, open(os.path.join(GAME, 'string-refs.json'), 'w'), indent=1)
    print(f'defs={len(defs)} distinct_refs={len(refs)} total_refs={sum(refs.values())} '
          f'missing={sum(1 for r in refs if r not in defs)}')

if __name__ == '__main__':
    main()
