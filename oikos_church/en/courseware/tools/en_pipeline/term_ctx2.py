#!/usr/bin/env python3
"""Precise en-line lookup: search en file for keyword near expected line."""
import pathlib, json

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
import glob
for i in range(1, 19):
    hits = glob.glob(str(zhdir / f"{i:02d}_*"))
    zh_map[f"chapter{i:02d}"] = pathlib.Path(hits[0]).name if hits else None

# check line diffs for all
print("=== line diffs ===")
for cid in sorted(zh_map):
    zh = (zhdir / zh_map[cid]).read_text(encoding="utf-8").split("\n")
    en = (endir / cw2file[cid]).read_text(encoding="utf-8").split("\n")
    d = len(zh) - len(en)
    if d != 0:
        print(f"{cid}: zh={len(zh)} en={len(en)} diff={d}")

print("\n=== targeted lookups ===")
CASES = [
    ("chapter02", "取代性", ["displace", "Displace", "supersede", "crowd"]),
    ("chapter02", "形式即信息", ["message", "form is", "carries"]),
    ("chapter02", "综合判断", ["Case ", "verdict", "Synthesis", "assessment", "Assessment"]),
    ("chapter04", "普世化延展", ["universal", "Universal"]),
    ("chapter06", "前来", ["come to", "came to", "must come"]),
    ("chapter06", "前往", ["travel", "go ", "went "]),
    ("chapter06", "回归", ["return", "Return"]),
    ("chapter08", "具体家规", ["household rules", "house rules", "specific household", "family rules"]),
    ("chapter09", "无权强制干涉", ["coerc", "no authority", "forcib", "interfere"]),
    ("chapter09", "轻易", ["lightly", "admit", "charge"]),
    ("chapter10", "完全", ["perfect", "Perfect", "complete", "Complete"]),
    ("chapter11", "定义边界", ["definition", "Definition", "limit"]),
    ("chapter11", "吸收", ["absorb", "Absorb"]),
    ("chapter13", "慎思明辨", ["weigh", "Weigh", "diakrino"]),
    ("chapter13", "群体免疫力", ["immune", "Immune", "immunity"]),
    ("chapter14", "结构本身", ["structure itself", "the structure"]),
    ("chapter12", "看见", ["see ", "See ", "saw", "seeing"]),
    ("chapter12", "经历", ["experienc", "Experienc", "live"]),
    ("chapter12", "深度", ["depth", "Depth"]),
    ("chapter12", "透镜", ["lens", "Lens"]),
    ("chapter01", "释放", ["liberat", "Liberat", "freed", "free "]),
]
for cid, term, kws in CASES:
    zh_lines = (zhdir / zh_map[cid]).read_text(encoding="utf-8").split("\n")
    en_lines = (endir / cw2file[cid]).read_text(encoding="utf-8").split("\n")
    # find bold occurrence line
    lineno = None
    for i, ln in enumerate(zh_lines):
        if f"**{term}**" in ln:
            lineno = i
            break
    if lineno is None:
        for i, ln in enumerate(zh_lines):
            if term in ln:
                lineno = i
                break
    print(f"### {term} [{cid}] zh L{(lineno or 0)+1}")
    if lineno is None:
        continue
    # search en for keyword within whole file, print nearest to lineno
    best = None
    for j, ln in enumerate(en_lines):
        if any(k in ln for k in kws):
            if best is None or abs(j - lineno) < abs(best - lineno):
                best = j
    if best is not None:
        print(f"  EN L{best+1}: {en_lines[best].strip()[:420]}")
    else:
        print(f"  EN: no keyword match {kws}")
