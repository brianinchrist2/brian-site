import re

for f in ['oikos_church/zh/book2/guide.html','oikos_church/en/book2/guide.html','oikos_church/en/book2/chapter06.html']:
    t = open(f, encoding='utf-8-sig').read()
    items = re.findall(r'toc-item.*?href=.([a-z0-9]+\.html).', t)
    print(f, len(items))
    print('   ', items)

print('=== en guide sidebar nav ===')
t = open('oikos_church/en/book2/guide.html', encoding='utf-8-sig').read()
m = re.search(r'<nav.*?</nav>', t, re.S)
print(m.group(0)[:3000] if m else 'NO NAV')
