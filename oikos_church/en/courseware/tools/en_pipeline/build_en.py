#!/usr/bin/env python3
"""Assemble fully-translated en courseware.json from deterministic sources."""
import json, re, sys, pathlib
sys.path.insert(0, "/tmp/en_translation_review/fix")
from termmap import TERMS, OUTLINES_MANUAL, BOOKS

BASE = pathlib.Path("/Users/brianw/projects/brian-site")
FIX = pathlib.Path("/tmp/en_translation_review/fix")

ZH = json.loads(pathlib.Path("/tmp/en_translation_review/fix/orig/courseware-data.json").read_text(encoding="utf-8"))
MAN = json.loads((BASE / "brianinchrist/organicchurch/library/oikos_church_en/manifest.json").read_text(encoding="utf-8"))
GEN = json.loads((FIX / "guide_en.json").read_text(encoding="utf-8"))

MAN_PARTS = [p["part"] for p in MAN["parts"]]
MAN_TITLES = {}
for p in MAN["parts"]:
    for c in p["chapters"]:
        MAN_TITLES[c["cw"]] = c["title"]

# courseware part index -> manifest part name
PARTMAP = {
    0: "Preface / Introduction",
    1: "Part 1: Deconstruction and Crisis",
    2: "Part 2: Ontology and Foundation",
    3: "Part 3: The Dynamic Expansion of the Kingdom",
    4: "Part 4: Governance and Order: Oikonomia",
    5: "Part 5: The Transmission of Life",
    6: "Part 6: Practice and Life",
    7: "Conclusion / Appendix",
}
for v in PARTMAP.values():
    assert v in MAN_PARTS, f"manifest missing part: {v}"

CW2FILE = {}
for p in MAN["parts"]:
    for c in p["chapters"]:
        CW2FILE[c["cw"]] = c["file"]

def md_headings(md_path):
    out = []
    for line in pathlib.Path(md_path).read_text(encoding="utf-8").split("\n"):
        m = re.match(r"^(#{2,4})\s+(.*)$", line.rstrip())
        if not m:
            continue
        tx = m.group(2).strip()
        tx = re.sub(r"\*\*(.+?)\*\*", r"\1", tx)
        tx = re.sub(r"\*(.+?)\*", r"\1", tx)
        tx = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", tx)
        tx = tx.replace("**", "").replace("`", "").replace("\u00a0", " ")
        tx = re.sub(r"\s+", " ", tx).strip()
        out.append(tx)
    return out

ENH = {cid: md_headings(BASE / "brianinchrist/organicchurch/library/oikos_church_en" / f)
       for cid, f in CW2FILE.items()}
GUIDE_H = ENH["guide"]  # 136 items, [0] = How to Use This Guide
assert GUIDE_H[0] == "How to Use This Guide", GUIDE_H[0]

def tr_scripture(s):
    t = s.replace("：", ":").replace("–", "-").replace("—", "-").strip()
    m = re.match(r"^(.+?)\s*(\d.*)$", t)
    assert m, f"bad ref: {s!r}"
    book, rest = m.group(1).strip(), m.group(2).strip()
    assert book in BOOKS, f"unknown book: {book!r}"
    return f"{BOOKS[book]} {rest}"

def outline_en(cid, zh_outline):
    """Return en texts aligned to zh outline order (levels kept from zh)."""
    n = len(zh_outline)
    if cid == "introduction":
        src = ENH[cid][1:]
        assert len(src) == n, (cid, len(src), n)
        return src
    if cid == "conclusion":
        src = ENH[cid][1:]
        assert len(src) == n, (cid, len(src), n)
        return src
    if cid == "appendix":
        # en md: [0]=Preface bridge, [1]=Phase 1, [2]=Phase 2, [3]=Phase 3,
        # [4]=Common Pitfalls, [5]=Reflective Questions, [6]=Conclusion
        src = ENH[cid][1:]
        assert len(src) == n, (cid, len(src), n)
        return src
    if cid == "chapter07":
        src = ENH[cid]
        assert len(src) == n, (cid, len(src), n)
        return src
    if cid == "guide":
        src = GUIDE_H[1:]
        assert len(src) == n, (cid, len(src), n)
        return src
    src = ENH[cid]
    assert len(src) == n, (cid, len(src), n)
    return src

def build():
    errors = []
    data = {"title": "The Ontological Revolution of the Household Church · Interactive Courseware",
            "parts": []}
    for pi, zp in enumerate(ZH["parts"]):
        part = {"title": PARTMAP[pi], "chapters": []}
        for zc in zp["chapters"]:
            cid = zc["id"]
            g = GEN.get(cid)
            if g is not None:
                summary = g["overview"]
                questions = {"guided": g["guided"], "exploratory": g["exploratory"],
                             "practical": g["practical"]}
                # verify counts match zh structure
                for k in ("guided", "exploratory", "practical"):
                    if len(questions[k]) != len(zc["questions"][k]):
                        errors.append(f"{cid}.{k}: {len(questions[k])} vs {len(zc['questions'][k])}")
                if not summary and zc["summary"]:
                    errors.append(f"{cid}: empty en summary")
            else:
                assert cid in ("keywords", "guide"), cid
                if cid == "keywords":
                    summary = ""
                    questions = {"guided": [], "exploratory": [], "practical": []}
                else:  # guide chapter mirrors preface summary (as zh does)
                    summary = GEN["preface"]["overview"]
                    questions = {"guided": [], "exploratory": [], "practical": []}
                    if summary != GEN["preface"]["overview"]:
                        errors.append("guide summary mismatch")
            # outline
            try:
                en_texts = outline_en(cid, zc.get("outline", []))
            except AssertionError as e:
                errors.append(f"outline {cid}: {e}")
                en_texts = []
            outline = [{"level": o["level"], "text": t}
                       for o, t in zip(zc.get("outline", []), en_texts)]
            if len(outline) != len(zc.get("outline", [])):
                errors.append(f"{cid}: outline len {len(outline)} vs {len(zc.get('outline', []))}")
            # scriptures
            try:
                scriptures = [tr_scripture(s) for s in zc.get("scriptures", [])]
            except AssertionError as e:
                errors.append(f"scripture {cid}: {e}")
                scriptures = zc.get("scriptures", [])
            # keyTerms
            keyterms = []
            for t in zc.get("keyTerms", []):
                if t not in TERMS:
                    errors.append(f"term missing: {t!r} in {cid}")
                    keyterms.append(t)
                else:
                    keyterms.append(TERMS[t])
            ch = {"id": cid,
                  "title": MAN_TITLES[cid],
                  "kicker": PARTMAP[pi],
                  "href": zc["href"],
                  "summary": summary,
                  "outline": outline,
                  "scriptures": scriptures,
                  "keyTerms": keyterms,
                  "questions": questions}
            # key order identical to zh
            assert list(ch.keys()) == list(zc.keys()), (cid, list(ch.keys()), list(zc.keys()))
            part["chapters"].append(ch)
        data["parts"].append(part)
    return data, errors

def main():
    data, errors = build()
    print("ERRORS:", len(errors))
    for e in errors[:30]:
        print("  -", e)
    if errors:
        raise SystemExit(1)
    out_json = BASE / "oikos_church/en/courseware/assets/data/courseware.json"
    out_json.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    js = "window.COURSEWARE_DATA = Object.freeze(" + json.dumps(data, ensure_ascii=False, indent=2) + ");\n"
    (BASE / "oikos_church/en/courseware/assets/js/courseware-data.js").write_text(js, encoding="utf-8")
    print("wrote json + js")

if __name__ == "__main__":
    main()
