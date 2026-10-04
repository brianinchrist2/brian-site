import re
z = open('oikos_church/zh/book2/guide.html', encoding='utf-8').read()
# split out article interior
a0, a1 = z.find('<article'), z.find('</article>')
outside = z[:a0] + z[a1:]
print('### all CJK lines OUTSIDE article (translate these) ###')
seen = set()
for i, l in enumerate(outside.split('\n'), 1):
    if re.search(r'[\u4e00-\u9fff]', l):
        s = l.strip()[:150]
        if s not in seen:
            seen.add(s)
            print(repr(s))
print()
print('### resumeLink/outline/data-label in zh guide ###')
for m in re.finditer(r'resumeLink|buildOutline|data-label|outline', z):
    s = z[max(0, m.start()-100):m.start()+150].replace('\n', ' ')
    print('...', s[:220])
    print('---')
    if m.start() > 30000:
        break
