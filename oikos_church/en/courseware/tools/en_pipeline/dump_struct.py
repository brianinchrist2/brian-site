#!/usr/bin/env python3
"""Dump zh courseware chapter titles/kickers/hrefs + check zh/en manuscript line alignment."""
import json, pathlib, re

BASE = pathlib.Path("/Users/brianw/projects/brian-site")
FIX = pathlib.Path("/tmp/en_translation_review/fix")
cw = json.loads((FIX / "orig/courseware-data.json").read_text(encoding="utf-8"))
for pi, p in enumerate(cw["parts"]):
    print(f"PART{pi}: {p['title']!r}")
    for c in p["chapters"]:
        print(f"   {c['id']}: title={c['title']!r} kicker={c['kicker']!r} href={c['href']!r}")

# --- line alignment check: zh md vs en md for a sample chapter ---
zhdir = BASE / "brianinchrist/organicchurch/library/oikos_church/manuscript"
endir = BASE / "brianinchrist/organicchurch/library/oikos_church_en/manuscript"
man = json.loads((BASE / "brianinchrist/organicchurch/library/oikos_church_en/manifest.json").read_text(encoding="utf-8"))
cw2file = {c["cw"]: c["file"] for part in man["parts"] for c in part["chapters"]}

zh_map = {
    "preface": "preface_前言_教会论本体的回归.md",
    "keywords": "keywords_关键术语简释.md",
    "introduction": "00_导言_从_形式的困境_到_国度的呼唤.md",
    "conclusion": "conclusion_结语_回归唯独圣经的彻底性.md",
    "appendix": "appendix_附录_家教会启动路线图.md",
}
import glob
for i in range(1, 19):
    hits = glob.glob(str(zhdir / f"{i:02d}_*"))
    zh_map[f"chapter{i:02d}"] = pathlib.Path(hits[0]).name if hits else None

print("\n--- alignment check ---")
for cid in ["chapter01", "chapter02", "chapter04", "chapter08", "chapter16"]:
    zh = (zhdir / zh_map[cid]).read_text(encoding="utf-8").split("\n")
    en = (endir / cw2file[cid]).read_text(encoding="utf-8").split("\n")
    print(f"{cid}: zh_lines={len(zh)} en_lines={len(en)} diff={len(zh)-len(en)}")
    # sample: find a strong term line in zh and show same line in en
    for i, ln in enumerate(zh, 1):
        if "**" in ln and len(ln.strip()) > 20:
            print(f"  zh L{i}: {ln.strip()[:90]}")
            if i-1 < len(en):
                print(f"  en L{i}: {en[i-1].strip()[:90]}")
            break
