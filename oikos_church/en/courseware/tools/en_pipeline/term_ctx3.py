#!/usr/bin/env python3
"""Final targeted lookups: full lines + ch07 bold items + appendix items."""
import pathlib, json, re

BASE = pathlib.Path("/Users/brianw/projects/brian-site")
zhdir = BASE / "brianinchrist/organicchurch/library/oikos_church/manuscript"
endir = BASE / "brianinchrist/organicchurch/library/oikos_church_en/manuscript"
man = json.loads((BASE / "brianinchrist/organicchurch/library/oikos_church_en/manifest.json").read_text(encoding="utf-8"))
cw2file = {c["cw"]: c["file"].replace("manuscript/", "") for part in man["parts"] for c in part["chapters"]}

zh_map = {"preface": "preface_前言_教会论本体的回归.md", "keywords": "keywords_关键术语简释.md",
          "introduction": "00_导言_从_形式的困境_到_国度的呼唤.md", "conclusion": "conclusion_结语_回归唯独圣经的彻底性.md",
          "appendix": "appendix_附录_家教会启动路线图.md"}
import glob
for i in range(1, 19):
    hits = glob.glob(str(zhdir / f"{i:02d}_*"))
    zh_map[f"chapter{i:02d}"] = pathlib.Path(hits[0]).name if hits else None

def show(cid, needle, key=None, n=1):
    """Find needle in en file (key or needle), print full lines."""
    en = (endir / cw2file[cid]).read_text(encoding="utf-8").split("\n")
    k = key or needle
    cnt = 0
    for j, ln in enumerate(en):
        if k in ln:
            print(f"  [{cid} en L{j+1}] {ln.strip()}")
            cnt += 1
            if cnt >= n:
                break
    if cnt == 0:
        print(f"  [{cid}] NO MATCH for {k!r}")

print("== 取代性 en (search 'displace') =="); show("chapter02", "取代性", "displace", 3)
print("== 综合判断 zh occurrences ==")
zh = (zhdir / zh_map["chapter02"]).read_text(encoding="utf-8").split("\n")
for i, ln in enumerate(zh):
    if "综合判断" in ln:
        print(f"  zh L{i+1}: {ln.strip()[:150]}")
print("== 普世化延展 en (search 'universal') =="); show("chapter04", "普世化延展", "universal", 3)
print("== 群体免疫力 en (search 'immunity'/'immune') =="); show("chapter13", "群体免疫力", "immun", 4)
print("== 无权强制干涉 en full L123 =="); show("chapter09", "无权", "no authority", 2)
print("== 轻易 en (search 'lightly' / 'charge') =="); show("chapter09", "轻易", "lightly", 3)
print("== 完全 zh ch10 bold ==")
zh = (zhdir / zh_map["chapter10"]).read_text(encoding="utf-8").split("\n")
for i, ln in enumerate(zh):
    if "**完全**" in ln or "完全" in ln:
        print(f"  zh L{i+1}: {ln.strip()[:130]}")
print("== 完全 en (search 'perfect') =="); show("chapter10", "完全", "perfect", 4)
print("== 释放 en full (search 'liberat') =="); show("chapter01", "释放", "liberat", 2)
print("== 结构本身 en full (search 'structure itself') =="); show("chapter14", "结构本身", "structure itself", 2)
print("== 看见 zh ch12 bold ==")
zh = (zhdir / zh_map["chapter12"]).read_text(encoding="utf-8").split("\n")
for i, ln in enumerate(zh):
    if "**看见**" in ln or "**经历**" in ln or "**深度**" in ln:
        print(f"  zh L{i+1}: {ln.strip()[:130]}")
print("== 看见/深度 en =="); show("chapter12", "看见", "see the", 3); show("chapter12", "深度", "depth", 3)
print("== 吸收 zh ch11 bold ==")
zh = (zhdir / zh_map["chapter11"]).read_text(encoding="utf-8").split("\n")
for i, ln in enumerate(zh):
    if "**吸收**" in ln or "**定义边界**" in ln:
        print(f"  zh L{i+1}: {ln.strip()[:150]}")
print("== 吸收/定义边界 en =="); show("chapter11", "吸收", "absorb", 3); show("chapter11", "定义边界", "definition", 3); show("chapter11", "定义边界", "limit", 3)
print("== 交托 en =="); show("chapter12", "交托", "entrust", 3)
print("== 本质原则 en =="); show("preface", "本质原则", "essential principle", 3)
print("== ch07 bold items in en md ==")
en7 = (endir / cw2file["chapter07"]).read_text(encoding="utf-8").split("\n")
for j, ln in enumerate(en7):
    if re.search(r"\*\*[ABCD][\.\s]", ln) or "demograph" in ln.lower() or "Constantine" in ln:
        print(f"  [ch07 en L{j+1}] {ln.strip()[:220]}")
print("== appendix en phase items ==")
ena = (endir / cw2file["appendix"]).read_text(encoding="utf-8").split("\n")
for j, ln in enumerate(ena):
    if "Phase" in ln or "第三阶段" in ln or "陷阱" in ln or "反思" in ln or "园丁" in ln or "Gardener" in ln:
        print(f"  [appendix en L{j+1}] {ln.strip()[:200]}")
