#!/usr/bin/env python3
"""Translate unique keyTerms (singles) and dump for review."""
import json, sys, pathlib
sys.path.insert(0, "/tmp/en_translation_review/fix")
from mt import tr_list
BASE = pathlib.Path("/Users/brianw/projects/brian-site")
cw = json.loads((BASE / "oikos_church/en/courseware/assets/data/courseware.json").read_text(encoding="utf-8"))
seen = []
for p in cw["parts"]:
    for c in p["chapters"]:
        for t in c.get("keyTerms", []):
            if t not in seen:
                seen.append(t)
print("unique terms:", len(seen), flush=True)
res = tr_list(seen)
out = dict(zip(seen, res))
pathlib.Path("/tmp/en_translation_review/fix/terms_mt.json").write_text(
    json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
for k, v in out.items():
    print(f"{k}  =>  {v}")
print("DONE")
