#!/usr/bin/env python3
"""Extract 3 zh->en sample pairs for the report + preface guided order check."""
import json, pathlib
BASE = pathlib.Path("/Users/brianw/projects/brian-site")
OLD = json.loads(pathlib.Path("/tmp/en_translation_review/fix/orig/courseware-data.json").read_text(encoding="utf-8"))
NEW = json.loads((BASE / "oikos_church/en/courseware/assets/data/courseware.json").read_text(encoding="utf-8"))

def get(d, pid, cid):
    for p in d["parts"]:
        for c in p["chapters"]:
            if c["id"] == cid:
                return c
    raise KeyError(cid)

print("### SAMPLE 1: summary (introduction)")
print("ZH:", get(OLD, 0, "introduction")["summary"])
print("EN:", get(NEW, 0, "introduction")["summary"])
print()
print("### SAMPLE 2: question (preface exploratory[0])")
print("ZH:", get(OLD, 0, "preface")["questions"]["exploratory"][0])
print("EN:", get(NEW, 0, "preface")["questions"]["exploratory"][0])
print()
print("### SAMPLE 3: outline (chapter01 [1])")
print("ZH:", get(OLD, 0, "chapter01")["outline"][1])
print("EN:", get(NEW, 0, "chapter01")["outline"][1])
print()
print("### preface guided order check (zh vs en first 30 chars each)")
zo = get(OLD, 0, "preface")["questions"]["guided"]
ne = get(NEW, 0, "preface")["questions"]["guided"]
for i, (z, e) in enumerate(zip(zo, ne)):
    print(f"[{i}] ZH: {z[:36]!r}\n     EN: {e[:60]!r}")
