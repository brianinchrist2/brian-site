"""Step 3: static self-tests."""
import re, os

BASE = '/Users/brianw/projects/brian-site'
EN = BASE + '/oikos_church/en/book2/guide.html'
ZH = BASE + '/oikos_church/zh/book2/guide.html'
MD = BASE + '/brianinchrist/organicchurch/library/oikos_church_en/manuscript/guide.md'

t = open(EN, 'rb').read()
print('1a. BOM:', 'PRESENT-BAD' if t[:3] == b'\xef\xbb\xbf' else 'absent-ok')
s = t.decode('utf-8')
m = open(MD, encoding='utf-8').read()
print('1b. EN html CJK:', len(re.findall(r'[\u4e00-\u9fff]', s)))
print('1c. guide.md CJK:', len(re.findall(r'[\u4e00-\u9fff]', m)))
print('1d. trailing bytes:', repr(t[-20:]))

z = open(ZH, encoding='utf-8').read()
for name, x in (('zh', z), ('en', s)):
    print(f'2. {name}: h3={len(re.findall(r"<h3", x))} h4={len(re.findall(r"<h4", x))} '
          f'ol={len(re.findall(r"<ol>", x))} li={len(re.findall(r"<li>", x))} '
          f'strong={len(re.findall(r"<strong>", x))} em={len(re.findall(r"<em>", x))}')
print('   title:', re.search(r'<title>(.*?)</title>', s).group(1))
print('   lang:', re.search(r'<html lang="([^"]+)"', s).group(1))

print('3. href check:')
d = os.path.dirname(EN)
ok = True
for href in sorted(set(re.findall(r'href="([^"#]+?\.html[^"#]*)"', s))):
    f = href.split('?')[0]
    hit = os.path.exists(os.path.join(d, f)) or os.path.exists(os.path.join(BASE, 'oikos_church/en', f))
    rel = f
    p = os.path.normpath(os.path.join(d, f))
    hit = os.path.exists(p)
    print(f'   {href:45s} -> {p} {"OK" if hit else "MISSING"}')
    ok &= hit
print('   all hrefs resolve:', ok)

print('5. md diff scope:')
import subprocess
r = subprocess.run(['diff', '/tmp/en_translation_review/fix/guide.md.orig', MD],
                   capture_output=True, text=True)
changed = [l for l in r.stdout.split('\n') if l.startswith(('<', '>'))]
print('   changed content lines:', len(changed))
bad = [l for l in changed if not re.search(r'Chapter \d|Theme (One|Two|Three)|Topic', l)]
print('   lines outside Theme/Topic/Chapter scope:', len(bad))
for l in bad[:10]:
    print('   ?', l[:120])
