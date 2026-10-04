"""Step 2: rebuild oikos_church/en/book2/guide.html from zh skeleton + patched guide.md."""
import re, shutil

BASE = '/Users/brianw/projects/brian-site'
ZH = BASE + '/oikos_church/zh/book2/guide.html'
EN = BASE + '/oikos_church/en/book2/guide.html'
MD = BASE + '/brianinchrist/organicchurch/library/oikos_church_en/manuscript/guide.md'
shutil.copy2(EN, '/tmp/en_translation_review/fix/guide.html.orig')

# ---------- 1. md -> article blocks ----------
raw = open(MD, encoding='utf-8').read().split('\n')

def inline(s):
    assert '&' not in s and '<' not in s and '>' not in s, 'raw HTML char in: ' + s[:80]
    s = s.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
    s = re.sub(r'\*\*(.+?)\*\*', r'<strong>\1</strong>', s)
    assert '**' not in s, 'unpaired ** in: ' + s[:100]
    s = re.sub(r'(?<!\*)\*([^*\n]+?)\*(?!\*)', r'<em>\1</em>', s)
    assert '*' not in s, 'stray * in: ' + s[:100]
    return s

blocks, h1 = [], None
ol_open, expect_num, label_count, ol_count = False, 0, 0, 0
h2n = h3n = lin = 0

def close_ol():
    global ol_open
    if ol_open:
        blocks.append('</ol>')
        ol_open = False

i, n = 0, len(raw)
while i < n:
    l = raw[i]
    s = l.strip()
    i += 1
    if not s:
        continue
    if l.startswith('# '):
        assert h1 is None
        h1 = s[2:]
        continue
    if l.startswith('## '):
        close_ol()
        blocks.append('<h3>' + inline(s[3:]) + '</h3>')
        h2n += 1
        expect_num = 0
        continue
    if l.startswith('### '):
        close_ol()
        blocks.append('<h4>' + inline(s[4:]) + '</h4>')
        h3n += 1
        expect_num = 0
        continue
    if s in ('Guiding Questions', 'Exploratory Questions'):
        close_ol()
        blocks.append('<p>' + s + '</p>')
        label_count += 1
        expect_num = 1
        continue
    m = re.match(r'^(\d+)\.\s*$', s)
    if m:
        assert expect_num and int(m.group(1)) == expect_num, f'qnum out of sequence near line {i}: {s!r}'
        assert i < n and raw[i].strip(), f'missing question text after line {i}'
        txt = raw[i].strip()
        i += 1
        assert not re.match(r'^\d+\.\s*$', txt) and not txt.startswith(('##', '###', '-', '•')), 'bad qtext: ' + txt[:60]
        if not ol_open:
            blocks.append('<ol>')
            ol_open = True
            ol_count += 1
        blocks.append('<li>\n<p>' + inline(txt) + '</p>\n</li>')
        lin += 1
        expect_num += 1
        continue
    if s[0] in '-•':
        close_ol()
        blocks.append('<p>• ' + inline(s[1:].strip()) + '</p>')
        expect_num = 0
        continue
    close_ol()
    blocks.append('<p>' + inline(s) + '</p>')
    expect_num = 0
close_ol()

print(f'h1={h1!r} h2->h3={h2n} h3->h4={h3n} labels={label_count} ols={ol_count} li={lin}')
assert h1 == 'Study and Discussion Handbook', h1
assert h2n == 23 and h3n == 113 and label_count == 94 and ol_count == 94 and lin == 214, 'count mismatch'

article = '\n' + '\n'.join(blocks) + '\n'
words = len(re.sub(r'<[^>]+>', ' ', article).split())
minutes = round(words / 195)
print('rendered words:', words, '-> minutes:', minutes)

# ---------- 2. chrome replacements on zh skeleton ----------
z = open(ZH, encoding='utf-8').read()
assert 'guide.html.orig' not in z

SIDEBAR = [
    ('前言 / 导论', 'Preface / Introduction'),
    ('前言：教会论本体的回归', 'Preface: The Return of Ecclesiological Ontology'),
    ('关键术语简释', 'Key Terms Explained'),
    ('导言：从"形式的困境"到"国度的呼唤"', 'Introduction: From the "Dilemma of Form" to the "Summons of the Kingdom"'),
    ('第一部 解构与危机', 'Part 1: Deconstruction and Crisis'),
    ('第一章 身份的迷失', 'Chapter 1: The Loss of Identity'),
    ('第二部 本体与根基', 'Part 2: Ontology and Foundation'),
    ('第二章 寻找蓝图', 'Chapter 2: Searching for the Blueprint'),
    ('第三章 上帝的计划与使命', "Chapter 3: God's Plan and Mission"),
    ('第四章 神圣的原型：Oikos', 'Chapter 4: The Sacred Prototype: Oikos'),
    ('第五章 国度社群：Koinonia', 'Chapter 5: The Kingdom Community: Koinonia'),
    ('第三部 国度的动态扩张', 'Part 3: The Dynamic Expansion of the Kingdom'),
    ('第六章 救赎史的轨迹', 'Chapter 6: The Trajectory of Redemption History'),
    ('第七章 动态的策略', 'Chapter 7: Dynamic Strategy'),
    ('第四部 治理与秩序：Oikonomia', 'Part 4: Governance and Order: Oikonomia'),
    ('第八章 Oikonomia（上）', 'Chapter 8: Oikonomia (Part 1)'),
    ('第九章 Oikonomia（下）', 'Chapter 9: Oikonomia (Part 2)'),
    ('第十章 国度的权能', 'Chapter 10: The Power of the Kingdom'),
    ('第五部 生命的传递', 'Part 5: The Transmission of Life'),
    ('第十一章 门徒栽培的失落', 'Chapter 11: The Loss of Discipleship — A Stage Omitted by Systematic Theology'),
    ('第十二章 门徒栽培的原则', 'Chapter 12: Principles of Discipleship'),
    ('第十三章 门徒栽培的目标', 'Chapter 13: The Goal of Discipleship—Discernment and Spiritual Reproduction'),
    ('第六部 实践与生活', 'Part 6: Practice and Life'),
    ('第十四章 祭坛的转移', 'Chapter 14: The Shift of the Altar'),
    ('第十五章 神圣爱宴', 'Chapter 15: The Sacred Feast'),
    ('第十六章 互动式聚会', 'Chapter 16: Interactive Gatherings'),
    ('第十七章 从孤立到联结', 'Chapter 17: From Isolation to Connection'),
    ('第十八章 功能的分化与协作', 'Chapter 18: Functional Differentiation and Collaboration'),
    ('结语 / 附录', 'Conclusion / Appendix'),
    ('结语：回归唯独圣经的彻底性', 'Conclusion: The Radical Return to Sola Scriptura'),
    ('附录：家教会启动路线图', 'Appendix: Household Church Launch Roadmap'),
    ('学习讨论手册', 'Study and Discussion Handbook'),
]
CHROME = [
    ('<html lang="zh-CN">', '<html lang="en">'),
    ('<title>学习讨论手册 — 家教会的本体论革命</title>',
     '<title>Study and Discussion Guide — The Ontological Revolution of the Household Church</title>'),
    ('家教会的本体论革命 — Digital Scriptorium reading theme',
     'The Ontological Revolution of the Household Church — Digital Scriptorium reading theme'),
    ('<nav aria-label="目录"', '<nav aria-label="Table of Contents"'),
    ('>家教会的本体论革命<small>', '>The Ontological Revolution of the Household Church<small>'),
    ('aria-label="关闭目录"', 'aria-label="Close table of contents"'),
    ('<aside aria-label="本章导航"', '<aside aria-label="In this chapter"'),
    ('aria-label="打开目录"', 'aria-label="Open table of contents"'),
    ('<span class="topbar-title">家教会的本体论革命</span>',
     '<span class="topbar-title">The Ontological Revolution of the Household Church</span>'),
    ('> 上一章</span>', '> Previous</span>'),
    ('>下一章 </span>', '>Next </span>'),
    ('>互动课件</a>', '>Interactive Courseware</a>'),
    ('aria-label="阅读设置"', 'aria-label="Reading settings"'),
    ('>主题</div>', '>Theme</div>'),
    ('>纸</button>', '>Paper</button>'),
    ('>赭</button>', '>Sepia</button>'),
    ('>夜</button>', '>Night</button>'),
    ('>字号</div>', '>Font Size</div>'),
    ('aria-label="减小字号"', 'aria-label="Decrease font size"'),
    ('aria-label="增大字号"', 'aria-label="Increase font size"'),
    ('>版宽</div>', '>Column Width</div>'),
    ('>窄</button>', '>Narrow</button>'),
    ('>适中</button>', '>Medium</button>'),
    ('>宽</button>', '>Wide</button>'),
    ('<h1 class="chapter-title">学习讨论手册</h1>', '<h1 class="chapter-title">Study and Discussion Handbook</h1>'),
    ('<div class="chapter-meta">约 101 分钟阅读</div>',
     f'<div class="chapter-meta">Approx. {minutes} min read</div>'),
    ('<article class="body-text" lang="zh-CN">', '<article class="body-text">'),
    ('← 附录：家教会启动路线图', '← Appendix: Household Church Launch Roadmap'),
    ('>作答思考题 / 互动课件</a>', '>Answer Reflection Questions / Interactive Courseware</a>'),
    ('>≡ 目录</a>', '>≡ Table of Contents</a>'),
    ('aria-label="回到顶部"', 'aria-label="Back to top"'),
    ("|| '继续阅读'", "|| 'Continue Reading'"),
    ("outline-title\">本章导航", 'outline-title">In This Chapter'),
]
# swap article interior FIRST (sidebar strings also occur as h3 in old zh body)
a0 = z.find('<article')
g0 = z.find('>', a0) + 1
a1 = z.find('</article>')
z = z[:g0] + article + z[a1:]
EXPECTED_COUNTS = {'aria-label="阅读设置"': 2}
for old, new in CHROME + SIDEBAR:
    c = z.count(old)
    exp = EXPECTED_COUNTS.get(old, 1)
    assert c == exp, f'count={c} (expected {exp}) for {old[:60]!r}'
    z = z.replace(old, new)
print('chrome replacements ok:', len(CHROME) + len(SIDEBAR))

cjk = re.findall(r'[\u4e00-\u9fff]', z)
assert not cjk, f'CJK remains: {cjk[:10]}'
print('CJK = 0 ok')
open(EN, 'w', encoding='utf-8', newline='').write(z)
print('wrote', EN, len(z), 'chars')
