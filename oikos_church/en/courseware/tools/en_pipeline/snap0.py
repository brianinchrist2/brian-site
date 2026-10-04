#!/usr/bin/env python3
"""Step 0: snapshot key structure + backup originals for T2 task."""
import json, shutil, pathlib

BASE = pathlib.Path("/Users/brianw/projects/brian-site")
FIX = pathlib.Path("/tmp/en_translation_review/fix")
ORIG = FIX / "orig"
ORIG.mkdir(parents=True, exist_ok=True)

FILES = {
    "src_json": "oikos_church/en/courseware/assets/data/courseware.json",
    "src_js": "oikos_church/en/courseware/assets/js/courseware-data.js",
    "online_json": "brianinchrist/organicchurch/library/oikos_church_en/courseware/assets/data/courseware.json",
}

def key_sig(o):
    if isinstance(o, dict):
        return {k: key_sig(v) for k, v in o.items()}
    if isinstance(o, list):
        return [len(o)] + ([key_sig(o[0])] if o else [])
    return type(o).__name__

for name, rel in FILES.items():
    src = BASE / rel
    dst = ORIG / name.replace("src_js", "courseware-data.js").replace("src_json", "courseware.json").replace("online_json", "online-courseware.json")
    shutil.copy2(src, dst)
    print(f"backup {rel} -> {dst} ({src.stat().st_size}B)")

d = json.loads((BASE / FILES["src_json"]).read_text(encoding="utf-8"))
sig = key_sig(d)
(FIX / "keys_before.json").write_text(json.dumps(sig, ensure_ascii=False, indent=1), encoding="utf-8")

# string counts
strs = []
def walk(o):
    if isinstance(o, str):
        strs.append(o)
    elif isinstance(o, list):
        for x in o:
            walk(x)
    elif isinstance(o, dict):
        for v in o.values():
            walk(v)
walk(d)
import re
cjk = re.compile(r"[\u4e00-\u9fff]")
print("total strings:", len(strs), "| with CJK:", sum(1 for s in strs if cjk.search(s)))

# part/chapter inventory
for i, p in enumerate(d["parts"]):
    print(f"part{i}: {p['title']} -> {[c['id'] for c in p['chapters']]}")
# guide chapter detail
for p in d["parts"]:
    for c in p["chapters"]:
        if c["id"] == "guide":
            print("GUIDE-CHAPTER:", json.dumps(c, ensure_ascii=False)[:800])
# online vs src diff summary
d2 = json.loads((BASE / FILES["online_json"]).read_text(encoding="utf-8"))
print("online == src (parsed):", d == d2)
print("online keys == src keys:", key_sig(d) == key_sig(d2))
