import re
t = open('oikos_church/en/book2/chapter06.html', encoding='utf-8-sig').read()

def show(name, pat):
    m = re.search(pat, t, re.S)
    print('##### ' + name + ' #####')
    print(m.group(0) if m else 'NOT FOUND')
    print()

show('TITLE', r'<title>.*?</title>')
show('ARTICLE_OPEN', r'<article.*?>')
show('CHAPTER_HEADER', r'<div class="chapter-header">.*?</div>')
show('TOPBAR_HEADER', r'<header.*?</header>')
show('BOTTOMNAV', r'<div class="chapter-nav-bottom">.*?</div>|<footer class="chapter-nav.*?</footer>|<div class="bottom-nav">.*?</div>')
# all script blocks at end
scripts = re.findall(r'<script>.*?</script>', t, re.S)
print('##### NUM_SCRIPTS:', len(scripts))
for i, s in enumerate(scripts):
    print('--- script', i, 'len', len(s))
    print(s[:1500])
    print()
# courseware hrefs
print('COURSEWARE:', re.findall(r'courseware[^"\']*', t))
# settings labels
m = re.search(r'settings-panel.*?</div>\s*</div>\s*</div>', t, re.S)
print('##### SETTINGS #####')
print(m.group(0)[:2500] if m else 'NOT FOUND')
