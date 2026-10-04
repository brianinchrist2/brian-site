# T2 修复报告：英文版互动课件全量英文化

- 日期：2026-10-04（UTC）
- 范围：`oikos_church/en/courseware/` 数据 + 4 HTML + 5 JS（含线上副本），未碰 tests/tools/README
- 方法：确定性映射（标题←manifest、问题/summary←en guide.md 原文、经文←en 手稿缩写体例）+ MT（summary/outline/keyTerms）+ 书稿术语后处理

## 1. 改动统计

| 文件 | 改动 |
|---|---|
| `assets/data/courseware.json` | 985 个含中文字符串 → 英文（1996 行 diff，纯值替换） |
| `assets/js/courseware-data.js` | 同数据 JS 副本同步，包裹格式不变（前缀 `window.COURSEWARE_DATA = `／后缀 `;\n` 保持） |
| 线上副本 `brianinchrist/organicchurch/library/oikos_church_en/courseware/assets/data/courseware.json` | 与源逐字节相同（cmp 通过） |
| `index.html` | 22 行：lang/title/topbar（Dashboard/Study/Review/Print）/Resume 卡/统计标签/导出打印按钮 |
| `chapter.html` | 10 行：lang/nav/Chapter X/kicker/Loading/概要空态/完成按钮 |
| `review.html` | 7 行：title/nav/Review Quiz/visually-hidden |
| `print.html` | 4 行：title/nav/返回 Dashboard/打印按钮 |
| `assets/js/app.js` | 6 行：Completed/Visited/Start Study/Read Text →/Continue:/加载失败提示 |
| `assets/js/chapter.js` | 16 行：Chapter Summary/Key Scriptures/Key Terms/Chapter Outline/Discussion Questions/Guided/Exploratory/Practical/Type your answer here…/Contents/Mark-Unmark Complete/Chapter not found |
| `assets/js/review.js` | 15 行：No key terms yet/Key Term Flashcards/Click a card…/Random Self-Quiz/Show-Hide Hint/Scripture Review 等 |
| `assets/js/export.js` | 22 行：Study Report/Generated:/Chapters completed:/Total study time:/Q:/A:/study-report.*/(Unanswered)/en-US/[Part] |
| `assets/js/print.js` | 1 行：加载报告失败提示 |

翻译量：1020 内容字符串（报告口径；json 全量字符串 1044，另 24 为 href 链接），~44k 字符 → 全部英文。

## 2. 自测原始输出

```
== 1. JSON parse + string counts ==
total strings: 1044                      # 1020 内容 + 24 href，与修复前一致
== 2. keys structure diff vs before ==
keys diff empty: True
== 3. CJK + fullwidth scan (courseware.json) ==
CJK hits: 0
FULLWIDTH hits: 0
== 4. CJK scan all in-scope files ==
     0 index.html / chapter.html / review.html / print.html
     0 app.js / chapter.js / review.js / export.js / print.js / courseware-data.js
     0 courseware.json（源） / courseware.json（线上副本）
TOTAL CJK: 0
== 5. courseware-data.js wrapper check ==
prefix ok: True / suffix ok: True / js payload == json payload: True
CMP-OK（源 vs 线上副本逐字节相同）
node --check：app/chapter/review/export/print/courseware-data 全 OK
Playwright（http://127.0.0.1:8932）：index/chapter/review 三页全英文渲染，ERRORS: none
```

截图：`fix/shot_index.png`（仪表盘全英文、布局正常）、`fix/shot_chapter.png`、`fix/shot_review.png`。
构建具确定性：重跑 `build_en.py` 输出 md5 不变（json `c1f651fc…`、js `2fd9d7
...[truncated]