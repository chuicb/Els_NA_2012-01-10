#!/usr/bin/env python3
"""Cross-check the extracted line-map data against the native reader.

Validates every extracted line against the schema implemented by
``sub_48B4D0`` / ``sub_47BBE0`` (data/x2.exe.c):

  * every line must carry a resolvable START_POS / END_POS triple
  * BEFORE_LINE / NEXT_LINE must reference existing LINE_NUM values
  * LINE_NUM must be unique inside a script
  * the segment endpoints must be finite numbers
"""
from __future__ import annotations

import json
import math
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def main():
    idx = json.loads((ROOT / "analysis" / "linemaps.json").read_text())
    problems = Counter()
    samples = []
    total = 0
    total_segments = 0.0
    for entry in idx:
        path = ROOT / "analysis" / "linemaps" / (Path(entry["script"]).with_suffix(".json"))
        if not path.exists():
            problems["missing_file"] += 1
            continue
        doc = json.loads(path.read_text())
        lines = doc["lines"]
        total += len(lines)
        nums = {}
        for ln in lines:
            num = ln.get("LINE_NUM")
            if num is None:
                problems["no_line_num"] += 1
            else:
                if num in nums:
                    problems["duplicate_line_num"] += 1
                nums[int(num)] = ln
            for key in ("START_POS", "END_POS"):
                v = ln.get(key)
                if not isinstance(v, list) or len(v) != 3:
                    problems[f"bad_{key.lower()}"] += 1
                elif not all(isinstance(x, (int, float)) and math.isfinite(x) for x in v):
                    problems[f"nonfinite_{key.lower()}"] += 1
            sp, ep = ln.get("START_POS"), ln.get("END_POS")
            if isinstance(sp, list) and isinstance(ep, list):
                total_segments += math.dist(sp, ep)
        for ln in lines:
            for key in ("BEFORE_LINE", "NEXT_LINE"):
                v = ln.get(key)
                if v is None:
                    continue
                if v < 0:
                    continue
                if int(v) not in nums:
                    problems[f"dangling_{key.lower()}"] += 1
                    if len(samples) < 10:
                        samples.append((entry["script"], ln.get("LINE_NUM"), key, v))
    print(f"files={len(idx)} lines={total}")
    print(f"problems: {dict(problems) if problems else 'none'}")
    for s in samples:
        print("  ", s)
    print(f"total segment length = {total_segments:.1f}")
    return 0 if not problems else 1


if __name__ == "__main__":
    sys.exit(main())
