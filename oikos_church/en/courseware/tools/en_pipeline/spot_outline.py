#!/usr/bin/env python3
"""Spot-check: zh outline vs mapped en for preface + chapter01."""
import json, re, sys, pathlib
sys.path.insert(0, "/tmp/en_translation_review/fix")
from build_en import ZH, ENH, outline_en
for cid in ("preface", "chapter01", "chapter14"):
    zc = next(c for p in ZH["parts"] for c in p["chapters"] if c["id"] == cid)
    en = outline_en(cid, zc["outline"])
    print("=" * 20, cid)
    for o, t in zip(zc["outline"], en):
        print(f"  L{o['level']} {o['text']}\n    -> {t}")
