import re
t = open('oikos_church/en/book2/chapter06.html', encoding='utf-8-sig').read()
i = t.find('<div class="chapter-header">')
# find matching close: print until </header>
h = t.find('</header>')
print(t[i:h][:1200])
print('====== chapter-footer block ======')
f = t.find('<div class="chapter-footer">')
e = t.find('</article>')
print(t[f:e][:2000] if f >= 0 else 'NO chapter-footer')
print('====== after article ======')
print(t[e:e+1500])
