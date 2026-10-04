import re
z = open('oikos_church/zh/book2/guide.html', encoding='utf-8').read()
t = open('oikos_church/en/book2/chapter06.html', encoding='utf-8-sig').read()
cur = open('oikos_church/en/book2/guide.html', encoding='utf-8-sig').read()

def style(s):
    m = re.search(r'<style>.*?</style>', s, re.S)
    return m.group(0) if m else ''

print('### zh guide style == current en guide style?', style(z) == style(cur))
print('### CJK in zh style block:', len(re.findall(r'[\u4e00-\u9fff]', style(z))))
for m in re.finditer(r'[^\n]*[\u4e00-\u9fff][^\n]*', style(z)):
    print(repr(m.group(0)[:120]))
print('### CJK in zh endscript?', len(re.findall(r'[\u4e00-\u9fff]', re.findall(r'<script>.*?</script>', z, re.S)[-1])))
print('### CJK in zh headscript?', len(re.findall(r'[\u4e00-\u9fff]', re.findall(r'<script>.*?</script>', z, re.S)[0])))
print('### font stacks zh guide ###')
for m in re.finditer(r'--font-[a-z]+:[^;]+;', style(z)):
    print(m.group(0))
print('### font stacks en ch06 ###')
for m in re.finditer(r'--font-[a-z]+:[^;]+;', style(t)):
    print(m.group(0))
print('### en ch06 style comment head ###')
print(style(t)[:600])
print('### en ch06 toc-part headers ###')
print(re.findall(r'toc-part">(.*?)</div>', t))
print('### zh guide hamburger/topbar aria ###')
i = z.find('<header')
print(z[i:i+400])
print('### zh guide fonts link (full) ###')
f = z.find('fonts.googleapis.com/css2')
print(z[f-60:f+400])
print('### en ch06 fonts link (full) ###')
g = t.find('fonts.googleapis.com/css2')
print(t[g-60:g+400])
