#!/usr/bin/env python3
"""Align outlines: zh book2 HTML headings vs courseware; en md headings vs courseware."""
import json, re, pathlib
from html.parser import HTMLParser

BASE = pathlib.Path("/Users/brianw/projects/brian-site")

class HeadingParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.in_body = 0
        self.body_done = False
        self.seen_p = False
        self.cur = None
        self.cur_skip = False
        self.headings = []  # (level, text, order_index_after_first_p)
        self._buf = []

    def handle_starttag(self, tag, attrs):
        d = dict(attrs)
        cls = d.get("class", "")
        if tag == "div" and "body-text" in cls and not self.body_done:
            self.in_body += 1
        if self.in_body and tag == "p":
            self.seen_p = True
        if self.in_body and tag in ("h2", "h3", "h4"):
            self.cur = int(tag[1])
            self.cur_skip = ("chapter-epigraph" in cls) or (not self.seen_p)
            self._buf = []

    def handle_endtag(self, tag):
        if tag == "div" and self.in_body:
            self.in_body -= 1
            if self.in_body == 0:
                self.body_done = True
        if self.cur and tag == f"h{self.cur}":
            text = "".join(self._buf).strip()
            if not self.cur_skip and text:
                self.headings.append((self.cur, text))
            self.cur = None

    def handle_data(self, data):
        if self.cur is not None:
            self._buf.append(data)

def zh_headings(html_path):
    p = HeadingParser()
    p.feed(pathlib.Path(html_path).read_text(encoding="utf-8"))
    return [{"level": lv, "text": tx} for lv, tx in p.headings]

def md_headings(md_path):
    out = []
    for line in pathlib.Path(md_path).read_text(encoding="utf-8").split("\n"):
        m = re.match(r"^(#{2,4})\s+(.*)$", line.rstrip())
        if m:
            lv = len(m.group(1))
            tx = m.group(2).strip()
            tx = re.sub(r"\*\*(.+?)\*\*", r"\1", tx)
            tx = tx.replace("**", "").replace("`", "")
            out.append({"level": lv, "text": tx})
    return out

def main():
    cw = json.loads((BASE / "oikos_church/en/courseware/assets/data/courseware.json").read_text(encoding="utf-8"))
    man = json.loads((BASE / "brianinchrist/organicchurch/library/oikos_church_en/manifest.json").read_text(encoding="utf-8"))
    cw2file = {}
    for part in man["parts"]:
        for c in part["chapters"]:
            cw2file[c["cw"]] = c["file"]
    id2html = {"preface": "preface.html", "keywords": "keywords.html",
               "introduction": "introduction.html", "conclusion": "conclusion.html",
               "appendix": "appendix.html", "guide": "guide.html"}
    for i in range(1, 19):
        id2html[f"chapter{i:02d}"] = f"chapter{i:02d}.html"

    align = {}
    for p in cw["parts"]:
        for c in p["chapters"]:
            cid = c["id"]
            ol = c.get("outline", [])
            zh = zh_headings(BASE / "oikos_church/zh/book2" / id2html[cid])
            zhmatch = (zh == ol)
            en = md_headings(BASE / "brianinchrist/organicchurch/library/oikos_church_en" / cw2file[cid])
            print(f"{cid}: cw_ol={len(ol)} zh_html={len(zh)} zhmatch={zhmatch} en_md={len(en)}")
            if not zhmatch:
                for a, b in zip(ol, zh):
                    if a != b:
                        print(f"   ZH-DIFF cw={a} html={b}")
                        break
            align[cid] = {"ol": len(ol), "en": len(en),
                          "mode": "order" if len(en) == len(ol) else "NEEDS-MT"}
    pathlib.Path("/tmp/en_translation_review/fix/outline_align.json").write_text(
        json.dumps(align, indent=1), encoding="utf-8")

if __name__ == "__main__":
    main()
