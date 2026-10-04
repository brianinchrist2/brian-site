import re
for fn in ['oikos_church/en/book2/chapter07.html', 'oikos_church/en/book2/appendix.html']:
    try:
        t = open(fn, encoding='utf-8-sig').read()
    except Exception as e:
        print(fn, 'ERR', e)
        continue
    print('############', fn, 'len', len(t))
    print('CJK count:', len(re.findall(r'[\u4e00-\u9fff]', t)))
    m = re.search(r'<style>.*?</style>', t, re.S)
    st = m.group(0) if m else ''
    print('style len:', len(st))
    z = open('oikos_church/zh/book2/guide.html', encoding='utf-8').read()
    zs = re.search(r'<style>.*?</style>', z, re.S).group(0)
    # compare style after removing the CJK comment line
    zs2 = zs.replace('家教会的本体论革命', 'BOOK')
    print('style==zh-guide-style (modulo bookname)?', st == zs2)
    if st != zs2:
        import difflib
        d = list(difflib.unified_diff(zs2.split('\n'), st.split('\n')))
        print('style diff lines:', len(d))
        for l in d[:40]:
            print(l[:160])
    # endscript compare
    se = re.findall(r'<script>.*?</script>', t, re.S)[-1]
    ze = re.findall(r'<script>.*?</script>', z, re.S)[-1]
    print('endscript len en:', len(se), 'zh:', len(ze))
    print('--- chrome strings ---')
    for pat in [r'<aside[^>]*>', r'outline-title[^<]*<[^>]*>[^<]*', r"data-label[^,]*, '[^']*'",
                r'settings-label">[^<]+', r'seg-btn[^>]*>[^<]*(?:<[^>]+>[^<]*)*[^<]*</button>',
                r'aria-label="[^"]*"', r'chapter-meta">[^<]*', r'courseware-footer-btn[^>]*>[^<]*',
                r'foot-home[^>]*>[^<]*', r'nav-label">[^<]*']:
        print(pat, '=>', re.findall(pat, t)[:14])
