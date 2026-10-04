#!/usr/bin/env python3
"""Unique scripture refs + zh book names in courseware; en abbrev inventory from manuscript."""
import json, re, pathlib
from collections import Counter

BASE = pathlib.Path("/Users/brianw/projects/brian-site")
cw = json.loads((BASE / "oikos_church/en/courseware/assets/data/courseware.json").read_text(encoding="utf-8"))
refs = []
for p in cw["parts"]:
    for c in p["chapters"]:
        refs += c.get("scriptures", [])
print("total refs:", len(refs), "unique:", len(set(refs)))
books = Counter()
for r in refs:
    m = re.match(r"(.+?)\s*\d+\s*[:：]", r)
    books[m.group(1) if m else r] += 1
for b, n in books.most_common():
    print(f"{n:3d} {b}")
