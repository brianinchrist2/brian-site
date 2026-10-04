#!/usr/bin/env python3
"""Question/practical counts per chapter in current courseware.json + en guide practice check."""
import json, re, pathlib
BASE = pathlib.Path("/Users/brianw/projects/brian-site")
d = json.loads((BASE / "oikos_church/en/courseware/assets/data/courseware.json").read_text(encoding="utf-8"))
for p in d["parts"]:
    for c in p["chapters"]:
        q = c.get("questions", {})
        print(f"{c['id']}: guided={len(q.get('guided', []))} expl={len(q.get('exploratory', []))} pract={len(q.get('practical', []))} summary_len={len(c.get('summary',''))} outline={len(c.get('outline',[]))} script={len(c.get('scriptures',[]))} terms={len(c.get('keyTerms',[]))}")
        for pq in q.get("practical", [])[:3]:
            print(f"    PRACT: {pq[:100]!r}")
