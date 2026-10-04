import re
lines = open('brianinchrist/organicchurch/library/oikos_church_en/manuscript/guide.md', encoding='utf-8').read().split('\n')
print('### all "- " bullet lines ###')
for i, l in enumerate(lines, 1):
    if l.startswith('- '):
        print(i, repr(l[:130]))
print('### bold/link/backtick/asterisk check ###')
for i, l in enumerate(lines, 1):
    if '**' in l or '](' in l or '`' in l or re.search(r'(?<!\S)\*[^*]', l):
        print(i, repr(l[:130]))
print('### structural parse: classify every non-blank line ###')
import collections
kinds = collections.Counter()
anomalies = []
prev = ''
for i, l in enumerate(lines, 1):
    s = l.strip()
    if not s:
        kinds['blank'] += 1
        continue
    if l.startswith('# '):
        kinds['h1'] += 1
    elif l.startswith('## '):
        kinds['h2'] += 1
    elif l.startswith('### '):
        kinds['h3'] += 1
    elif s in ('Guiding Questions', 'Exploratory Questions'):
        kinds['qlabel'] += 1
    elif re.match(r'^\d+\.\s*$', s):
        kinds['qnum'] += 1
    elif s[0] in '-•':
        kinds['bullet'] += 1
    elif s in ('About the question types:',) or s.startswith('Note for facilitators:'):
        kinds['howto-label'] += 1
    else:
        kinds['para'] += 1
        # para should follow: h1/h2/h3(overview)/qnum/bullet/howto or another para?
        if prev not in ('h3ov', 'qnum', 'bullet', 'howto-intro', 'h2howto', 'para-ok?'):
            anomalies.append((i, prev, s[:80]))
    # track prev
    if l.startswith('### Chapter Overview'):
        prev = 'h3ov'
    elif l.startswith('### Key Scriptures'):
        prev = 'h3key'
    elif l.startswith('### '):
        prev = 'h3theme'
    elif re.match(r'^\d+\.\s*$', s):
        prev = 'qnum'
    elif s[0] in '-•':
        prev = 'bullet'
    elif l.startswith('## How'):
        prev = 'h2howto'
    elif l.startswith('## '):
        prev = 'h2'
    elif l.startswith('# '):
        prev = 'h1'
    elif s in ('Guiding Questions', 'Exploratory Questions'):
        prev = 'qlabel'
    elif s == 'About the question types:':
        prev = 'howto-intro'
    elif s.startswith('Note for facilitators:'):
        prev = 'howto-note'
    else:
        prev = 'para'
print(kinds)
print('anomalies (para in unexpected slot):')
for a in anomalies:
    print(a)
