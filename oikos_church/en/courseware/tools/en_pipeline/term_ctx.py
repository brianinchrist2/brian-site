#!/usr/bin/env python3
"""Dump bilingual context for ambiguous keyTerms: zh snippet + aligned en line."""
import json, pathlib, glob, re

BASE = pathlib.Path("/Users/brianw/projects/brian-site")
FIX = pathlib.Path("/tmp/en_translation_review/fix")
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

cw = json.loads((FIX / "orig/courseware-data.json").read_text(encoding="utf-8"))
# term -> chapter id
term_ch = {}
for p in cw["parts"]:
    for c in p["chapters"]:
        for t in c.get("keyTerms", []):
            term_ch.setdefault(t, c["id"])

TARGETS = ["综合判断","取代性","形式即信息","经纶","互渗互存","非场所性","普世化延展","家庭学概念","绝非","阶段性安排","逆行","前来","前往","回归","神学三角","经济三角","具体家规","无权强制干涉","轻易","完全","同心合意","知识扫盲教育","慎思明辨","包办一切教导","建造人","释放","预表","心态","吩咐","知识本身偶像化","定义边界","隐性激励机制","四代传承结构","吸收","管道","结构性免疫力","群体免疫力","属灵生养力","拓荒宣教","教义校准","盟约供给","结构本身","血缘限制","交托","透镜","深度","看见","经历","替换","有意识","盟约关系","普世性质","外部建制","家庭学","替代"]

for t in TARGETS:
    cid = term_ch.get(t)
    if not cid:
        print(f"### {t}: NOT FOUND as term")
        continue
    zh_lines = (zhdir / zh_map[cid]).read_text(encoding="utf-8").split("\n")
    en_lines = (endir / cw2file[cid]).read_text(encoding="utf-8").split("\n")
    found = False
    for i, ln in enumerate(zh_lines):
        if t in ln:
            pos = ln.find(t)
            snip = ln[max(0, pos-40):pos+60].replace("\n", " ")
            print(f"### {t} [{cid}] zh L{i+1}: …{snip}…")
            if i < len(en_lines):
                en = en_lines[i].strip()
                # try to find plausible region: print up to 300 chars
                print(f"    EN L{i+1}: {en[:300]}")
            found = True
            break
    if not found:
        print(f"### {t} [{cid}]: not found in zh file")
