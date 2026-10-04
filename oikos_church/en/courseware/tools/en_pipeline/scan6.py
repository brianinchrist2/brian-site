import re
print('### en ch06 header div ###')
t = open('oikos_church/en/book2/chapter06.html', encoding='utf-8-sig').read()
i = t.find('<div class="chapter-header">')
print(t[i:i+500])
print('### zh guide header div ###')
z = open('oikos_church/zh/book2/guide.html', encoding='utf-8').read()
j = z.find('<div class="chapter-header">')
print(z[j:j+500])
print('### zh guide footer (after article) ###')
e = z.find('</article>')
print(z[e:e+1200])
print('### zh guide topbar nav ###')
h = z.find('<div class="chapter-nav">')
print(z[h:h+700])
print('### template tag-sequence diff (zh guide vs en ch06) ###')
def tags(s):
    s = re.sub(r'<(script|style)>.*?</\1>', r'<\1>', s, flags=re.S)
    return re.findall(r'</?(?:html|head|meta|title|link|body|div|nav|button|a|header|main|article|footer|p|h1|h2|h3|h4|ol|ul|li|small|span)[^>]*>', s)
a, b = tags(z), tags(t)
print('zh tags:', len(a), 'en tags:', len(b))
na = [x for x in a if 'h3' in x or 'h4' in x]
nb = [x for x in b if 'h3' in x or 'h4' in x]
print('zh h3/h4 tags:', len(na), 'en-ch06 h3/h4 tags:', len(nb))
# compare skeleton ignoring content-bearing article interior: compare up to <article> and from </article>
def skel(s):
    i, e = s.find('<article'), s.find('</article>')
    head = re.sub(r'<[^>]+>', lambda m: re.sub(r'\s\w+="[^"]*"', '', m.group(0)), s[:i])
    tail = re.sub(r'<[^>]+>', lambda m: re.sub(r'\s\w+="[^"]*"', '', m.group(0)), s[e:])
    return head, tail
print('head skel equal:', skel(z)[0] == skel(t)[0])
print('tail skel equal:', skel(z)[1] == skel(t)[1])
print('### style block equal (zh guide vs en ch06)? ###')
def style(s):
    m = re.search(r'<style>.*?</style>', s, re.S)
    return m.group(0) if m else ''
print('style equal:', style(z) == style(t), len(style(z)), len(style(t)))
print('### end scripts equal? ###')
def endscript(s):
    m = re.findall(r'<script>.*?</script>', s, re.S)
    return m[-1] if m else ''
print('endscript equal:', endscript(z) == endscript(t), len(endscript(z)), len(endscript(t)))
