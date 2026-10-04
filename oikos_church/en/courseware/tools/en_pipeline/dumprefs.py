#!/usr/bin/env python3
"""Dump all scripture entries grouped by chapter."""
import json, pathlib
BASE = pathlib.Path("/Users/brianw/projects/brian-site")
cw = json.loads((BASE / "oikos_church/en/courseware/assets/data/courseware.json").read_text(encoding="utf-8"))
for p in cw["parts"]:
    for c in p["chapters"]:
        sc = c.get("scriptures", [])
        if sc:
            print(f"### {c['id']} ({len(sc)})")
            for s in sc:
                print(f"  {s}")
