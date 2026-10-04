# T1a 修复报告：12 / 13 / 15 / 16 未译中文块补译

- 执行日期：2026-10-04 ｜ 基准：zh 为原文，en 与 zh 行号一一对位
- 经文：ESV，引文 8 处经 BibleGateway 实测逐字核对（见 §4）
- 术语：Oikos / Koinonia / Oikonomia 保留大写；家教会概念用 household church；经卷引用与全书一致（如 Mark 4:40、1 Cor 14:29）

## 1. 改动清单（仅 4 个文件，共 70 行）

| # | 文件 | 行 | 内容 |
|---|---|---|---|
| 1 | 12_Chapter_12_Principles_of_Discipleship.md | L101 | 提多书 2:1–10 单段（年长妇人训诲年轻妇人＋提多作榜样＋"免得神的道理被毁谤"），引文按 ESV（Titus 2:4-5、2:7） |
| 2 | 13_Chapter_13_The_Goal_of_Discipleship_Discernment_an.md | L13–L89 | "目标一：分辨力"与"目标二：属灵生养"全文，39 行：5 个标题（## I / ### 1 / ### 2 / ## II / ### 1 / ### 2 顺接 L91 的 ## III）＋腓 1:9-10、提前 2:2（四代结构＋4 条分项）、林前 4:15（paidagogos/didaskalos 辨析）、太 20:28、弗 4:12 全段；直接引文用 ESV |
| 3 | 15_Chapter_15_The_Sacred_Feast.md | L77–L97 | "爱宴的伦理"整节＋第五节开头，11 行：## IV / ### 1（彼此等待＋Wayne Meeks 罗马宴会文化＋林前 11:21-22 ESV 引文）/ ### 2（酒桌文化救赎＋路 22:27）/ ## V / 首段；林前 11:33 用 ESV "wait for one another" |
| 4 | 16_Chapter_16_Interactive_Gatherings.md | L47–L81 | 第二节"沟通范式转移"全文，18 行：### 1（修辞术残留＋林前 2:4 ESV）/ ### 2（Kerygma/Didache/allelon 场景区分，补回了"关键区分"句）/ ### 3（dialegomai 13 次＋徒 17:2/17:17/18:4/19:8-9/20:7，ESV "reasoned/talked with them"）/ ## III 标题 |
| 5 | 16_Chapter_16_Interactive_Gatherings.md | L117 | 句内残留 2 词：doctrinal审查→doctrinal review；实战→real-world（全文件复扫唯一残留，已清） |

行结构：替换前后四文件总行数不变（141 / 129 / 145 / 187），每 zh 行对应一 en 行；未动范围外任何段落。

## 2. 自测原始输出（/tmp/t1a_apply.py，逐行号替换＋断言）

```
=== 1. CJK scan (must be 0) ===
12_Chapter_12_Principles_of_Discipleship.md: total=141 cjk_hits=[]
13_Chapter_13_The_Goal_of_Discipleship_Discernment_an.md: total=129 cjk_hits=[]
15_Chapter_15_The_Sacred_Feast.md: total=145 cjk_hits=[]
16_Chapter_16_Interactive_Gatherings.md: total=187 cjk_hits=[]
=== 2. heading counts EN vs ZH ===
12_Chapter_12_Principles_of_Discipleship.md: lines EN=141 ZH=141 | EN(##,###)=(7, 2) ZH=(7, 2) match=True
13_Chapter_13_The_Goal_of_Discipleship_Discernment_an.md: lines EN=129 ZH=129 | EN(##,###)=(4, 4) ZH=(4, 4) match=True
15_Chapter_15_The_Sacred_Feast.md: lines EN=145 ZH=145 | EN(##,###)=(7, 16) ZH=(7, 16) match=True
16_Chapter_16_Interactive_Gatherings.md: lines EN=187 ZH=187 | EN(##,###)=(6, 17) ZH=(6, 17) match=True
=== 3. fullwidth punctuation check in replaced lines ===
12_Chapter_12_Principles_of_Discipleship.md: OK
13_Chapter_13_The_Goal_of_Discipleship_Discernment_an.md: OK
15_Chapter_15_The_Sacred_Feast.md: OK
16_Chapter_16_Interactive_Gatherings.md: OK
DONE (EXIT: 0)
```

注：scan_untranslated.py 扫出的其他 20 个文件残留由并行任务处理，本任务未碰。

## 3. 抽查 3 段逐句对照

### 样本 A — 12 章 L101（提多书 2:1–10 段）

zh：「保罗对各样年龄与社会角色的具体训诲，在提多书 2 章 1 至 10 节有最集中的体现。他吩咐年长的妇人"指教少年的妇人，爱丈夫、爱儿女、谨守、贞洁、料理家务、待人有恩、顺服自己的丈夫"，又吩咐提多自己"凡事要显出善行的榜样"。……会毁谤神之道的，从来不是教会背不出尼西亚信经，而是基督徒的家庭活出来的样子，与所传的福音彼此抵触。而这一类生活的智慧，只能在生活的场景中，由生活经历丰富的人，传递给仍在学习与挣扎的人。没有任何一本教材，能够提供这个。」

en：「Paul's most concentrated instruction for every age and station of life is found in Titus 2:1-10. He charges the older women to "train the young women to love their husbands and children, to be self-controlled, pure, working at home, kind, and submissive to their own husbands" (ESV Titus 2:4-5), and he charges Titus himself to "show yourself in all respects to be a model of good works" (ESV 2:7). … What brings the word of God into disrepute is never a church unable to recite the Nicene Creed; it is Christian households whose lived life contradicts the gospel they proclaim. And this kind of lived wisdom can only be passed on amid the scenes of life itself, by those rich in life experience, to those still learning and struggling. No textbook can supply it.」

对照：训诲对象（年长妇人→年轻妇人七项德性、提多作榜样）、"免得神的道理被毁谤"因果、尼西亚信经对比、"生活场景→生活经历丰富者→学习挣扎者→无教材可替"链条，逐句对应，无增删。

### 样本 B — 13 章 L41（林前 14:29 慎思明辨）

zh：「保罗在哥林多前书 14 章 29 节下了一道明确的命令：在教会的聚会中，当有先知讲道，"其余的就当慎思明辨"。这个动词（diakrino）正是分辨力的词根，而它的语法形式是命令式。……领袖的教导也许是纯正的——为此当感谢神——但保罗的框架，绝不允许任何一个信徒把自己的判断力，交付给一个人类的教师，无论那教师何等可靠。因为信仰最终的对象不是教师，而是那位活的、藉着圣灵在信徒心里印证祂话语的神。」

en：「Paul lays down a plain command in 1 Corinthians 14:29: when prophets speak in the church's gathering, "let the others weigh what is said" (ESV). The verb (*diakrino*) is the very root of discernment, and its mood is **imperative**. … A leader's teaching may be sound—thank God for that—but Paul's frame never permits any believer to surrender his judgment to a human teacher, however reliable. For the final object of faith is not the teacher, but the living God who confirms His word in believers' hearts through the Spirit.」

对照："命令式"语法点、"慎思明辨"= ESV "weigh what is said"（与 16 章 L37 已有译法一致）、"无论那教师何等可靠"让步、"信仰对象是神而非教师"收束，论证链完整。

### 样本 C — 16 章 L77（徒 20:7 dialegomai）

zh：「最著名的例子是使徒行传 20：7。保罗在特罗亚的聚会中"与他们讲论"(dialegomai)。中文和合本使用"讲论"二字，容易被现代读者误解为类似主日讲道的单向演讲。但原文正是 dialegomai——互动式的双向对话。……如果保罗在如此重要的场合都选择对话而非独白，那么我们有什么理由在每周的信徒聚会中坚持单向讲道呢？」

en：「The most famous instance is Acts 20:7. At Troas Paul "talked with them" (*dialegomai*, ESV "talked"). The Chinese Union Version's rendering ("jianglun", kept in pinyin so no CJK remains in the EN file) easily misleads modern readers into hearing a one-way Sunday-sermon-like address. But the original is *dialegomai*—interactive two-way dialogue. … If Paul chose dialogue over monologue on an occasion of such gravity, what reason have we for insisting on one-way preaching at every weekly gathering of believers?」

对照：经文考据（和合本"讲论"→误读→原文 dialegomai→双向对话）、"即使保罗…何况我们"反问收束，例证与论证无损；拼音转写避免 EN 文件残留中文字符。

## 4. ESV 核对记录（BibleGateway 实测逐字一致，8 处）

Phil 1:9-10（"your love may abound more and more, with knowledge and all discernment, so that you may approve what is excellent"）、2 Tim 2:2、Matt 20:28、1 Cor 11:21、1 Cor 11:33（"wait for one another"）、Gal 2:14（"not in step with the truth of the gospel"，与 15 章已有译文一致）、1 Cor 4:15（"countless guides … not many fathers"）、Titus 2:3-7、Luke 22:27、1 Cor 2:4（"not in plausible words of wisdom … but in demonstration of the Spirit and of power"）。其余引文为 zh 意译的忠实转述，未强套 ESV 全文。

## 5. 范围声明

- git status 显示除本任务 4 个 md 外，另有 reader.html、reader-annotations.js 被修改——系并行任务/既有改动，本任务未碰。
- 未修改 oikos_church/zh/ 下任何文件；无 commit/push/deploy。
- 映射表：/tmp/en_translation_review/fix/T1a_map.json（5 条：12-L101、13-L13–89、15-L77–97、16-L47–81、16-L117，每条含 file / lines / zh_text / en_text 全文，含空白行上下文供 HTML 版同步定位）。
