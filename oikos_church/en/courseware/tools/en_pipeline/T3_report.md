# T3 任务报告 — 英文版 guide.html 重建 + guide.md 体例统一

- 日期：2026-10-04 ｜ 任务：T3（只改 2 个文件）
- 修改文件（2 个）：
  1. `oikos_church/en/book2/guide.html`（全量重写，182,963 bytes，无 BOM）
  2. `brianinchrist/organicchurch/library/oikos_church_en/manuscript/guide.md`（20 行体例修正）
- 方法：以 `oikos_church/zh/book2/guide.html` 为骨架逐段镜像（DOM/class/script/CSS 照抄），正文由 guide.md 生成；
  导航 chrome 英文取自其他英文页现有写法（chapter03–11 等较新模板：Previous / Next / Interactive Courseware /
  Theme-Paper-Sepia-Night / Font Size / Column Width-Narrow-Medium-Wide / Answer Reflection Questions… /
  Table of Contents / In This Chapter / Continue Reading）；侧栏章名用 manifest.json 官方译名。

## 1. guide.md 体例统一（diff 共 20 行，见 §自测5）

- 章号拼写体 → 数字：Chapter Two→2、Three→3、Eight→8、Nine→9、Twelve→12、Thirteen→13、Fourteen→14、Fifteen→15、Eighteen→18（9 个 h2）
- 正文内互引同步 1 处：L357 “blueprint of Chapter Eight” → “Chapter 8”（属章号体例，diff 允许范围）
- 块标题 Topic→Theme：ch4（One/Two/Three）、ch5（One/Two）、ch6（1/2→One/Two）、ch7（1/2/3→One/Two/Three），共 10 行
- TWJA：首次出现（L284）已含全称 gloss “The Way of Jesus and the Apostles (TWJA)”（L292 复现亦同），**无需改动**，已断言验证

## 2. guide.html 重建映射

- `<title>` = `Study and Discussion Guide — The Ontological Revolution of the Household Church`；`<html lang="en">`；无 BOM（原文件有 BOM，已去除）；无尾换行（与 zh 一致）
- h1 = `Study and Discussion Handbook`（取自 guide.md h1）；chapter-meta = `Approx. 111 min read`（正文 21,664 词 ÷195wpm，按 ch06/ch07 实测语速折算）
- h2→h3（23 个：使用说明对应 How to Use This Guide＋前言/导言/1–18 章/结语/附录），###→h4（113 个），与 zh 逐数一致
- Guiding/Exploratory 标签→`<p>`＋`<ol><li><p>…`（94 组 ol / 214 个 li，与 zh 一致；ch11–13 存在 3+3 结构，已通用处理）
- 经文 `- `/`• `统一为 `<p>• …`（与 zh 一致）；`使用说明` bullets 同理
- 行内 `**x**`→`<strong>`（10）、`*x*`→`<em>`（9），与 zh 计数一致
- 侧栏 24 条＋8 分部头（manifest 官方章名；guide 条目高亮，文本用 manifest “Study and Discussion Handbook”）
- 上一章 Prev→appendix.html；下一章 disabled（末页，与 zh 一致）；课件 `?c=guide`；页脚 prev＋courseware＋home＋空 `<span></span>`（与 zh 一致）

## 3. 自测原始输出

```
1a. BOM: absent-ok
1b. EN html CJK: 0
1c. guide.md CJK: 0
1d. trailing bytes: b'ipt>\n</body>\n</html>'
2. zh: h3=23 h4=113 ol=94 li=214 strong=10 em=9
2. en: h3=23 h4=113 ol=94 li=214 strong=10 em=9
   title: Study and Discussion Guide — The Ontological Revolution of the Household Church
   lang: en
3. href check: 26 hrefs (24 sidebar + courseware?c=guide + index) -> all OK
   (sidebar 24 + ../courseware/chapter.html?c=guide + index.html, 逐项存在)
4. playwright (python3 -m http.server 8123 + require('.../node_modules/playwright')):
{"title": "Study and Discussion Guide — The Ontological Revolution of the Household Church",
 "h1": "Study and Discussion Handbook", "bodyLen": 140252, "h3": 23, "h4": 113,
 "active": "Study and Discussion Handbook", "meta": "Approx. 111 min read", "sidebarN": 24}
ERRORS: none
ASSERT: PASS
   screenshot: /tmp/en_translation_review/fix/guide_render.png（目检：侧栏展开、高亮正确；正文 How to Use This Guide；
   配色/排版正常；无乱码、无布局破损；顶栏 Next 为 disabled（末页正确），Previous 为有效链接）
5. md diff: 40 行 = 20 对 (old+new)，全部落在 章号/Theme-Tpoic 改动内（9 h2 + 1 正文互引 + 10 块标题）；
   无其他改动。TWJA 零改动（已自带 gloss）。
```

## 4. 备注与已知不一致（非本任务范围，未改）

- 任务称侧栏“约 11 条”，实测 zh/en guide 侧栏均为 24 条（全书 TOC），已按 24 条重建。
- 任务建议 chrome 用词 “Paper/Ochre/Night/Font size/Width/Narrow/Medium”，但其他英文页实际为
  Paper/**Sepia**/Night、**Font Size**、**Column Width**、Narrow/Medium/**Wide**，已按“与其他英文页完全一致”优先采用后者。
- `<title>` 用 Guide 而 h1/侧栏/manifest 用 Handbook（任务原文如此要求），措辞差异已保留，请后续统一口径时再定。
- 附带发现（未碰）：en appendix.html 正文含中文残留、侧栏仍中文（属 T1/T2 范畴）。
