#!/usr/bin/env python3
"""Side-by-side zh outline vs en md headings for mismatched chapters."""
import json, re, pathlib

BASE = pathlib.Path("/Users/brianw/projects/brian-site")

def md_headings(md_path):
    out = []
    for line in pathlib.Path(md_path).read_text(encoding="utf-8").split("\n"):
        m = re.match(r"^(#{2,4})\s+(.*)$", line.rstrip())
        if m:
            tx = m.group(2).strip()
            tx = re.sub(r"\*\*(.+?)\*\*", r"\1", tx)
            tx = tx.replace("**", "").replace("`", "")
            out.append((len(m.group(1)), tx))
    return out

def main():
    cw = json.loads((BASE / "oikos_church/en/courseware/assets/data/courseware.json").read_text(encoding="utf-8"))
    man = json.loads((BASE / "brianinchrist/organicchurch/library/oikos_church_en/manifest.json").read_text(encoding="utf-8"))
    cw2file = {}
    for part in man["parts"]:
        for c in part["chapters"]:
            cw2file[c["cw"]] = c["file"]
    want = {"introduction", "chapter07", "conclusion", "appendix", "guide"}
    for p in cw["parts"]:
        for c in p["chapters"]:
            if c["id"] not in want:
                continue
            print("=" * 30, c["id"])
            ol = c.get("outline", [])
            en = md_headings(BASE / "brianinchrist/organicchurch/library/oikos_church_en" / cw2file[c["id"]])
            n = max(len(ol), len(en))
            for i in range(n):
                z = f"L{ol[i]['level']} {ol[i]['text']}" if i < len(ol) else "---"
                e = f"L{en[i][0]} {en[i][1]}" if i < len(en) else "---"
                print(f"[{i}] ZH: {z}\n     EN: {e}")

if __name__ == "__main__":
    main()
