#!/usr/bin/env python3
"""Diff src vs online courseware.json (parsed + raw)."""
import json, pathlib
BASE = pathlib.Path("/Users/brianw/projects/brian-site")
src = json.loads((BASE / "oikos_church/en/courseware/assets/data/courseware.json").read_text(encoding="utf-8"))
onl = json.loads((BASE / "brianinchrist/organicchurch/library/oikos_church_en/courseware/assets/data/courseware.json").read_text(encoding="utf-8"))

def walk(a, b, path="root"):
    if type(a) != type(b):
        print(f"TYPE-DIFF {path}: {type(a).__name__} vs {type(b).__name__}")
        return
    if isinstance(a, dict):
        ka, kb = set(a), set(b)
        if ka != kb:
            print(f"KEYS-DIFF {path}: src-only={sorted(ka-kb)} online-only={sorted(kb-ka)}")
        for k in ka & kb:
            walk(a[k], b[k], f"{path}.{k}")
    elif isinstance(a, list):
        if len(a) != len(b):
            print(f"LEN-DIFF {path}: {len(a)} vs {len(b)}")
        for i, (x, y) in enumerate(zip(a, b)):
            walk(x, y, f"{path}[{i}]")
    else:
        if a != b:
            print(f"VAL-DIFF {path}: src={str(a)[:80]!r} online={str(b)[:80]!r}")

walk(src, onl)
print("done")
