import re
lines = open('brianinchrist/organicchurch/library/oikos_church_en/manuscript/guide.md', encoding='utf-8').read().split('\n')
print('total lines:', len(lines))
# inline markdown check
for i, l in enumerate(lines, 1):
    if re.search(r'\*\*|\*[^ ]|\[.+?\]\(|#{1,6} |<[^>]+>|&[a-z]+;', l):
        print(i, repr(l[:120]))
print('=== bullet chars ===')
from collections import Counter
c = Counter()
for l in lines:
    s = l.lstrip()
    if s and s[0] in '-•*':
        c[s[0]] += 1
print(c)
print('=== numbered-item pattern: lines that are just a number+dot ===')
bare = [i for i, l in enumerate(lines, 1) if re.match(r'^\d+\.\s*$', l)]
print(len(bare), bare[:10])
print('=== lines starting with number+dot+text ===')
num = [(i, l[:60]) for i, l in enumerate(lines, 1) if re.match(r'^\d+\.\s+\S', l)]
print(len(num))
for x in num[:10]: print(x)
print('=== blank-line structure around Q blocks (lines 19-30) ===')
for i in range(19, 31):
    print(i, repr(lines[i-1][:100]))
print('=== scripture block sample (lines 46-50) ===')
for i in range(46, 51):
    print(i, repr(lines[i-1][:140]))
print('=== Guiding/Exploratory label lines ===')
print([(i+1, l) for i, l in enumerate(lines) if l.strip() in ('Guiding Questions', 'Exploratory Questions')][:6])
print('total GQ labels:', sum(1 for l in lines if l.strip() == 'Guiding Questions'))
print('total EQ labels:', sum(1 for l in lines if l.strip() == 'Exploratory Questions'))
print('=== & < > chars ===')
for i, l in enumerate(lines, 1):
    if '&' in l or '<' in l or '>' in l:
        print(i, repr(l[:120]))
