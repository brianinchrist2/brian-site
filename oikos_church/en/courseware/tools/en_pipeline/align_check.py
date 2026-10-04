#!/usr/bin/env python3
"""Check zh/en manuscript line alignment for term context lookups."""
import json, pathlib, glob

BASE = pathlib.Path("/Users/brianw/projects/brian-site")
zhdir = BASE / "brianinchrist/organicchurch/library/oikos_church/manuscript"
endir = BASE / "brianinchrist/organicchurch/library/oikos_church_en/manuscript"
man = json.loads((BASE / "brianinchrist/organicchurch/library/oikos_church_en/manifest.json").read_text(encoding="utf-8"))
cw2file = {c["cw"]: c["file"].replace("manuscript/", "") for part in man["parts"] for c in part["chapters"]}

zh_map = {
    "preface": "preface_前言_教会论本体的回归.md",
    "keywords": "keywords_关键术语简释.md",
    "introduction": "00_导言_从_形式的困境_到_国度的呼唤.md",
    "conclusion": "conclusion_结语_回归唯独圣经的彻底性.md",
    "appendix": "appendix_附录_家教会启动路线图.md",
}
for i in range(1, 19):
    hits = glob.glob(str(zhdir / f"{i:02d}_*"))
    zh_map[f"chapter{i:02d}"] = pathlib.Path(hits[0]).name if hits else None

for cid in ["chapter01", "chapter02", "chapter04", "chapter08", "chapter16", "preface"]:
    zh = (zhdir / zh_map[cid]).read_text(encoding="utf-8").split("\n")
    en = (endir / cw2file[cid]).read_text(encoding="utf-8").split("\n")
    print(f"{cid}: zh={len(zh)} en={len(en)} diff={len(zh)-len(en)}")
    # sample a bold term line
    cnt = 0
    for i, ln in enumerate(zh, 1):
        if "**" in ln and len(ln.strip()) > 40 and cnt < 2:
            print(f"  zh L{i}: {ln.strip()[:100]}")
            if i-1 < len(en):
                print(f"  en L{i}: {en[i-1].strip()[:100]}")
            cnt += 1
