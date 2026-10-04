#!/usr/bin/env python3
"""Parse en guide.md into per-chapter {overview, guided, exploratory, practical}."""
import json, re, pathlib

BASE = pathlib.Path("/Users/brianw/projects/brian-site")
GUIDE = BASE / "brianinchrist/organicchurch/library/oikos_church_en/manuscript/guide.md"

NUMW = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6,
        "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11,
        "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15,
        "sixteen": 16, "seventeen": 17, "eighteen": 18}

def section_id(title):
    t = title.strip()
    if t.startswith("Preface"):
        return "preface"
    if t.startswith("Introduction"):
        return "introduction"
    if t.startswith("Conclusion"):
        return "conclusion"
    if t.startswith("Appendix"):
        return "appendix"
    m = re.match(r"Chapter\s+(\S+)", t, re.I)
    if m:
        n = m.group(1).strip(",.:;")
        if n.isdigit():
            return f"chapter{int(n):02d}"
        if n.lower() in NUMW:
            return f"chapter{NUMW[n.lower()]:02d}"
    return None

def parse_questions(lines, i):
    """lines[i] is 'Guiding Questions'/'Exploratory Questions'. Returns (items, next_i)."""
    items = []
    i += 1
    cur = None
    while i < len(lines):
        ln = lines[i].rstrip()
        s = ln.strip()
        if s.startswith("##") or s in ("Guiding Questions", "Exploratory Questions") or s.startswith("### "):
            break
        if re.match(r"^\d+\.\s*$", s):
            if cur:
                items.append(cur.strip())
            cur = ""
        elif s == "":
            if cur:
                cur += "\n"
        else:
            if cur is not None:
                if cur and not cur.endswith("\n"):
                    cur += " " + s
                else:
                    cur += s
            # text before first number: ignore
        i += 1
    if cur:
        items.append(cur.strip())
    # collapse internal newlines from blank-line handling
    items = [re.sub(r"\n+", " ", x).strip() for x in items]
    return items, i

def parse_section(body):
    lines = body.split("\n")
    overview, guided, exploratory, practical = "", [], [], []
    i = 0
    while i < len(lines):
        s = lines[i].strip()
        if s == "### Chapter Overview":
            buf = []
            i += 1
            while i < len(lines) and not lines[i].strip().startswith("###") and lines[i].strip() not in ("Guiding Questions", "Exploratory Questions"):
                if lines[i].strip():
                    buf.append(lines[i].strip())
                i += 1
            overview = " ".join(buf)
            continue
        elif s == "Guiding Questions":
            items, i = parse_questions(lines, i)
            guided += items
            continue
        elif s == "Exploratory Questions":
            items, i = parse_questions(lines, i)
            exploratory += items
            continue
        elif s == "### This Week's Practice Challenge":
            buf = []
            i += 1
            while i < len(lines) and not lines[i].strip().startswith("##"):
                if lines[i].strip():
                    buf.append(lines[i].strip())
                i += 1
            practical = [" ".join(buf)] if buf else []
            continue
        i += 1
    return overview, guided, exploratory, practical

def main():
    text = GUIDE.read_text(encoding="utf-8")
    parts = re.split(r"(?m)^## ", text)
    result = {}
    for p in parts[1:]:
        title = p.split("\n", 1)[0]
        gid = section_id(title)
        if gid is None:
            print("SKIP section:", title[:60])
            continue
        ov, g, e, pr = parse_section(p)
        result[gid] = {"overview": ov, "guided": g, "exploratory": e, "practical": pr}
        print(f"{gid}: overview_len={len(ov)} guided={len(g)} expl={len(e)} pract={len(pr)}")
    (pathlib.Path("/tmp/en_translation_review/fix/guide_en.json")
     .write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8"))
    # verify against courseware counts
    cw = json.loads((BASE / "oikos_church/en/courseware/assets/data/courseware.json").read_text(encoding="utf-8"))
    print("\n--- count check vs courseware ---")
    for p in cw["parts"]:
        for c in p["chapters"]:
            q = c.get("questions", {})
            g = result.get(c["id"])
            if g is None:
                qq = q.get("guided", []), q.get("exploratory", []), q.get("practical", [])
                print(f"{c['id']}: NO GUIDE SECTION (g={len(qq[0])} e={len(qq[1])} p={len(qq[2])})")
                continue
            ok = (len(g["guided"]) == len(q.get("guided", [])) and
                  len(g["exploratory"]) == len(q.get("exploratory", [])) and
                  len(g["practical"]) == len(q.get("practical", [])))
            print(f"{c['id']}: {'OK' if ok else 'MISMATCH'} cw=({len(q.get('guided',[]))},{len(q.get('exploratory',[]))},{len(q.get('practical',[]))}) guide=({len(g['guided'])},{len(g['exploratory'])},{len(g['practical'])})")

if __name__ == "__main__":
    main()
