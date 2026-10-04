#!/usr/bin/env python3
"""CJK residue scan for in-scope files."""
import re, pathlib, sys
cjk = re.compile(r'[\u4e00-\u9fff]')
base = pathlib.Path('/Users/brianw/projects/brian-site/oikos_church/en/courseware')
files = sorted(list(base.glob('*.html')) + list(base.glob('assets/js/*.js')))
for f in files:
    t = f.read_text(encoding='utf-8')
    hits = cjk.findall(t)
    print(f"{len(hits):4d}  {f.name}")
    if hits:
        for i, line in enumerate(t.split('\n'), 1):
            if cjk.search(line):
                print(f"      L{i}: {line.strip()[:120]}")
