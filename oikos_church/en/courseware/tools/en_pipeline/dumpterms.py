#!/usr/bin/env python3
"""Dump keyTerms per chapter + the 8 outline items needing fresh translation."""
import json, pathlib
BASE = pathlib.Path("/Users/brianw/projects/brian-site")
cw = json.loads((BASE / "oikos_church/en/courseware/assets/data/courseware.json").read_text(encoding="utf-8"))
terms = []
for p in cw["parts"]:
    for c in p["chapters"]:
        kt = c.get("keyTerms", [])
        if kt:
            print(f"### {c['id']} ({len(kt)})")
            for t in kt:
                print(f"  {t}")
                terms.append((c["id"], t))
print("TOTAL TERMS:", len(terms))
print("\n--- 8 outline items ---")
for p in cw["parts"]:
    for c in p["chapters"]:
        if c["id"] == "chapter07":
            for it in c["outline"][21:25]:
                print(f"ch07 L{it['level']}: {it['text']}")
        if c["id"] == "appendix":
            for it in c["outline"][2:6]:
                print(f"appendix L{it['level']}: {it['text']}")
