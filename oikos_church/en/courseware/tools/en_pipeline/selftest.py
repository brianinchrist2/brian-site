#!/usr/bin/env python3
"""T2 self-tests: parse/counts/keys-diff/CJK-scan/fullwidth-scan/js-wrapper-check."""
import json, re, pathlib

BASE = pathlib.Path("/Users/brianw/projects/brian-site")
FIX = pathlib.Path("/tmp/en_translation_review/fix")

print("== 1. JSON parse + string counts ==")
d = json.loads((BASE / "oikos_church/en/courseware/assets/data/courseware.json").read_text(encoding="utf-8"))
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
print("total strings:", len(strs))

def key_sig(o):
    if isinstance(o, dict):
        return {k: key_sig(v) for k, v in o.items()}
    if isinstance(o, list):
        return [len(o)] + ([key_sig(o[0])] if o else [])
    return type(o).__name__

print("== 2. keys structure diff vs before ==")
before = json.loads((FIX / "keys_before.json").read_text(encoding="utf-8"))
print("keys diff empty:", key_sig(d) == before)

CJK = re.compile(r"[\u4e00-\u9fff]")
FW = re.compile(r"[　-〿＀-￯]")
print("== 3. CJK + fullwidth scan (courseware.json) ==")
cjk_hits = [(i, s[:60]) for i, s in enumerate(strs) if CJK.search(s)]
fw_hits = [(i, s[:80]) for i, s in enumerate(strs) if FW.search(s)]
print("CJK hits:", len(cjk_hits))
for i, s in cjk_hits[:10]:
    print(f"  [{i}] {s!r}")
print("FULLWIDTH hits:", len(fw_hits))
for i, s in fw_hits[:15]:
    print(f"  [{i}] {s!r}")

print("== 4. CJK scan all in-scope files ==")
scope = ["oikos_church/en/courseware/index.html", "oikos_church/en/courseware/chapter.html",
         "oikos_church/en/courseware/review.html", "oikos_church/en/courseware/print.html",
         "oikos_church/en/courseware/assets/js/app.js", "oikos_church/en/courseware/assets/js/chapter.js",
         "oikos_church/en/courseware/assets/js/review.js", "oikos_church/en/courseware/assets/js/export.js",
         "oikos_church/en/courseware/assets/js/print.js",
         "oikos_church/en/courseware/assets/js/courseware-data.js",
         "oikos_church/en/courseware/assets/data/courseware.json",
         "brianinchrist/organicchurch/library/oikos_church_en/courseware/assets/data/courseware.json"]
tot = 0
for rel in scope:
    t = (BASE / rel).read_text(encoding="utf-8")
    n = len(CJK.findall(t))
    tot += n
    print(f"  {n:4d} {rel}")
print("TOTAL CJK:", tot)

print("== 5. courseware-data.js wrapper check ==")
js = (BASE / "oikos_church/en/courseware/assets/js/courseware-data.js").read_text(encoding="utf-8")
print("prefix ok:", js.startswith("window.COURSEWARE_DATA = Object.freeze({"))
print("suffix ok:", js.endswith("});\n"))
inner = js[len("window.COURSEWARE_DATA = Object.freeze("):-len(");\n")]
print("js payload == json payload:", json.loads(inner) == d)
