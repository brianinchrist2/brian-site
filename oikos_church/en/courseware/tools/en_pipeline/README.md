# EN 课件翻译管线（抢救归档）

> 2026-10-04 从 `/tmp/en_translation_review/fix/` 原样拷入：55 个文件，**逐个 `cmp` 与源目录字节一致**（排除 `__pycache__/`、`*.png`、`.DS_Store`）。
> 背景：该目录是英文版课件数据的唯一可复现管线，此前只存在于 /tmp（重启即失，见缺陷报告 P1-4）。
> 本目录**原样保留**，未改任何脚本逻辑；脚本内写死的路径未改（复跑前的处理见「复跑」一节）。

## 目录内容

### 核心管线（生成 EN courseware.json，可复跑）
| 文件 | 用途 | 读 | 写 |
|---|---|---|---|
| `termmap.py` | 手工审定的映射表：`TERMS`（keyTerms 中→英）、`OUTLINES_MANUAL`（8 条无法按位置对齐的大纲）、`BOOKS`（经文书名中→英） | — | — |
| `parse_guide_en.py` | 解析英文学习手册 `guide.md`，按章拆出 overview + guided / exploratory / practical 问题，并与现有 courseware 比对题数（OK / MISMATCH） | `library/oikos_church_en/manuscript/guide.md`、`oikos_church/en/courseware/assets/data/courseware.json` | `guide_en.json` |
| `build_en.py` | 主脚本：以 zh 快照为骨架（键序、href、经文、术语），套英文标题、篇名、概要、大纲、问题，组装 EN 课件数据；有任何错误（未知术语/书名、题数不符等）即 `exit 1`，不落盘 | `orig/courseware-data.json`、`library/oikos_church_en/manifest.json`、`library/oikos_church_en/manuscript/*.md`（取 `##`–`####` 标题作大纲）、`guide_en.json`、`termmap.py` | `oikos_church/en/courseware/assets/data/courseware.json`、`oikos_church/en/courseware/assets/js/courseware-data.js` |
| `selftest.py` | 构建后自检：JSON 可解析、结构键与 `keys_before.json` 一致、CJK / 全角残留扫描、`courseware-data.js` 包装与 JSON 等价 | 上述两个产物、`keys_before.json` | — |

（`library/…` 均指 `brianinchrist/organicchurch/library/…`。）

### 学习手册 guide 的一次性修复流程（**已执行，勿重跑**）
| 文件 | 用途 | 为什么不能重跑 |
|---|---|---|
| `snap0.py` | 第 0 步：把翻译前的 EN 源数据 / JS / 部署副本备份到 `orig/`，并写 `keys_before.json` | 重跑会用**已经是英文**的数据覆盖 `orig/courseware-data.json`，`build_en.py` 的 zh 输入就没了 |
| `step1_md.py` | 第 1 步：统一 `guide.md` 的章节标题写法（原地改写，按精确命中次数断言） | 原地改写；二次运行断言必然失败，且会覆盖 `guide.md.orig` 备份 |
| `step2_build.py` | 第 2 步：以 zh `guide.html` 为骨架 + 修订后的 `guide.md` 重建 `oikos_church/en/book2/guide.html` | 原地覆盖目标文件，并覆盖 `guide.html.orig` 备份 |
| `step3_static.py` | 第 3 步：guide.html / guide.md 静态自检（BOM、CJK 残留、与 `.orig` 的 diff 等） | 只读，可重跑，但依赖 `/tmp` 下的 `guide.md.orig` |

### 检查工具（只读，可重复使用）
`qcounts.py`（每章题数/字段计数）、`cjk_scan.py`（独立课件页 CJK 残留）、`align_check.py`（zh/en 书稿行对齐）、`outline_align.py`（大纲 vs 书稿标题对齐，写 `outline_align.json`）、`side_by_side.py`、`spot_outline.py`（抽查大纲映射，import `build_en`）、`diffkeys.py`（源 vs 部署副本结构比对）、`render.cjs`（Playwright 渲染检查，参数为 URL，截图写 `/tmp`）、`shot.js`（独立课件页截图，需本地服务在 `127.0.0.1:8932`）

### 机翻辅助（只用于生成术语候选，`build_en.py` 不 import）
- `mt.py`：调用非官方 `translate.googleapis.com … client=gtx` 端点 + 本地缓存 `mt_cache.json`（需联网）
- `mt_terms.py`：对全部 keyTerms 取机翻候选 → `terms_mt.json` / `mt_terms.log`，供人工审定后写入 `termmap.TERMS`
- 最终 TERMS 是否全部经人工审定：**未核实**（缺陷报告 §5-4）

### 过程排查脚本（一次性，保留作审计线索）
`scan1.py`–`scan11.py`（用相对路径，须在仓库根目录运行）、`dump_struct.py`、`dumprefs.py`、`dumpterms.py`、`scripture_books.py`（经文引用与书名**盘点**；真正的书名映射表在 `termmap.BOOKS`）、`term_ctx.py`–`term_ctx3.py`、`samples.py`

### 数据产物
- `orig/` — `snap0.py` 于 2026-10-04 做的翻译前快照（`copy2` 保留了原 mtime 2026-09-01）。注意命名：`orig/courseware-data.json` 实为当时的 **EN 源 courseware.json**（那时还是 zh 逐字节拷贝；`snap0.py:25` 的字符串替换把 `src_json` 改名成了 `courseware-data.json`），md5 `1c1efc11…`，与当前 `oikos_church/zh/courseware/assets/data/courseware.json` 相同；`orig/courseware-data.js`、`orig/online-courseware.json` 同期备份
- `guide_en.json` — `parse_guide_en.py` 产物，`build_en.py` 的输入
- `keys_before.json` — 翻译前结构签名，`selftest.py` 的比对基准
- `T1a_map.json` / `T1b_map.json` — md 补译映射
- `terms_mt.json` / `mt_cache.json` / `mt_terms.log` — 机翻缓存与日志
- `outline_align.json` — 大纲对齐结果
- `guide.html.orig` / `guide.md.orig` — guide 修复前备份

### 报告
`T1a_report.md` / `T1b_report.md` / `T2_report.md` / `T3_report.md`

## 复跑（重新生成 EN courseware.json）

依赖：Python 3 标准库（json / re / pathlib / sys / html.parser / urllib），**不需要 bs4**；`render.cjs` / `shot.js` 需要仓库 `node_modules` 里的 playwright；`mt.py` 需要联网。

### 1. 先处理写死路径（二选一）

**A. 不改脚本（推荐，零改动）**：把本目录软链回脚本期望的位置（前提是 `/tmp/en_translation_review/fix` 不存在）。

```bash
mkdir -p /tmp/en_translation_review
ln -s "$PWD/oikos_church/en/courseware/tools/en_pipeline" /tmp/en_translation_review/fix   # 在仓库根目录执行
```

**B. 改成仓库相对路径**：按下表改（P1-4 根治时做）。另外几乎所有脚本都把 `BASE` 写死为 `/Users/brianw/projects/brian-site`（`align_check / build_en / cjk_scan / diffkeys / dump_struct / dumprefs / dumpterms / mt_terms / outline_align / parse_guide_en / qcounts / samples / scripture_books / selftest / side_by_side / snap0 / step1_md / step2_build / step3_static / term_ctx / term_ctx2 / term_ctx3 / render.cjs`），换机器或换目录都要改。

写死 `/tmp/en_translation_review/fix` 的位置（`grep -n` 结果）：

| 脚本 | 行 | 内容 |
|---|---|---|
| `build_en.py` | 4、8、10 | `sys.path.insert`、`FIX`、zh 快照 `orig/courseware-data.json` |
| `parse_guide_en.py` | 111 | 输出 `guide_en.json` |
| `selftest.py` | 6 | `FIX`（读 `keys_before.json`） |
| `mt.py` | 5 | 缓存 `mt_cache.json` |
| `mt_terms.py` | 4、17 | `sys.path.insert`、输出 `terms_mt.json` |
| `outline_align.py` | 92 | 输出 `outline_align.json` |
| `spot_outline.py` | 4 | `sys.path.insert` |
| `samples.py` | 5 | 读 `orig/courseware-data.json` |
| `dump_struct.py` | 6 | `FIX` |
| `term_ctx.py` | 6 | `FIX` |
| `snap0.py` | 6 | `FIX`（**勿重跑**） |
| `step1_md.py` | 5 | 备份 `guide.md.orig`（**勿重跑**） |
| `step2_build.py` | 8 | 备份 `guide.html.orig`（**勿重跑**） |
| `step3_static.py` | 40 | `diff guide.md.orig` |
| `render.cjs` | 19 | 截图输出 |
| `shot.js` | 14 | 截图输出 |

### 2. 运行（在本目录或经软链后的任意目录）

```bash
python3 parse_guide_en.py   # guide.md → guide_en.json；逐章打印题数比对，出现 MISMATCH 先查 guide.md
python3 build_en.py         # 打印 ERRORS: N；N>0 时 exit 1 且不写文件；成功打印 "wrote json + js"
python3 selftest.py         # 期望：keys diff empty: True、CJK hits: 0、js payload == json payload: True
python3 qcounts.py          # 可选：核对每章 guided / exploratory / practical 题数
```

### 3. 同步到部署树（脚本不做）

`build_en.py` 只写 `oikos_church/en/courseware/…`。阅读器读的是 `brianinchrist/organicchurch/library/oikos_church_en/courseware/assets/data/courseware.json`，目前靠手工 `cp`（EN 副本保留了 `href`，与 zh 副本的裁剪口径不一致，见缺陷报告 P2-2）。同步前先确认题数不变（P2-4：笔记按题型 + 序号绑定，题目增删会让已有作答错位）。

## 其他说明
- 被排除项：`__pycache__/`（3 个 .pyc）、`*.png`（`guide_render.png`、`shot_chapter.png`、`shot_index.png`、`shot_review.png`，过程截图）。
- 翻译**成品**不在本目录：EN 课件数据在 `oikos_church/en/courseware/assets/{data,js}/`，英文书稿在 `brianinchrist/organicchurch/library/oikos_church_en/manuscript/`。
- 同源审计文件（`/tmp/en_translation_review/` 根目录下非 `fix/` 的文件）未含在本归档中；质检报告另存于 `.memory/sessions/en-translation-review-2026-10-04/`。
