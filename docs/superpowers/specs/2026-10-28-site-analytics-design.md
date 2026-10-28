# 设计文档：站点访问分析系统（浏览量 · 读者画像 · 后台管理）

> 日期：2026-10-28
> 来源：用户需求（"观察用户行为，比如浏览次数、哪类人浏览，要有后台管理界面"）
> 决策（建议，待批准）：**方案 B**——自建第一方采集（`ev.js` → `POST /api/ev`）+ **独立 D1 库** `brianinchrist-analytics` + 惰性日汇总 + 博客同域 `/admin/` 后台；访问量涨到免费额度上限时，原始事件迁到 Workers Analytics Engine（方案 C）
> 状态：**已批准并实现（2026-10-28）**——P1 采集、P2 后台、P3 行为事件均已落地，本地全量测试 472 通过；远端建库/迁移/部署待执行（§15）。实现期偏差见 §15。
> 关联：ADR-011（博客同域最小 API + `_routes.json` 白名单）、ADR-012（本方案，Accepted）、`2026-10-03-reader-highlight-annotations-design.md`

---

## 0. 结论摘要（TL;DR）

1. **自己采集，不接第三方统计。** GA4 在中国大陆基本不可达，主要读者的数据会大面积丢失。百度统计虽然可达，但会把"谁在读基督教神学内容"交给第三方。宗教信仰在《个人信息保护法》第 28 条里列为敏感个人信息，这是硬约束，不是"有更好"。Cloudflare Web Analytics 免费、无 Cookie，但分不出登录用户和角色，也没有"读完率""课件作答"这类自定义事件，最多当作旁证。
2. **采集链路**：每个页面加载一个约 3 KB 的第一方脚本 `ev.js`。页面加载时发一条 `pageview`，离开或切到后台时用 `sendBeacon` 补一条 `engage`（有效阅读时长、最大滚动深度、是否读到末尾）；另有少量白名单自定义事件。后端 `POST /api/ev` 校验 Host、过滤爬虫、验证可选的 JWT（取 `sub` 和 `roles`，不查库），从 `request.cf` 取国家/省份，从 UA 解析设备/系统/浏览器/**应用内浏览器（微信、QQ、微博……）**，写入 D1。**不存 IP、不存完整 UA、不存原始 URL 和查询串**。
3. **"哪类人"分六层**：①登录状态与角色（匿名 / 注册用户；student/teacher/advisor/admin）②地理（国家 → 省级）③设备环境（手机/电脑、系统、微信内打开与否）④语言（简体/繁体/英文，可以看出港台和海外读者）⑤来源（直接、搜索、微信、社交、站内、UTM 活动）⑥行为分群（新访客/回访/常客，浅读/深读）。年龄、性别不推断；"慕道友/信徒/同工"这类自报身份敏感，列为待决策项（§14）。
4. **数据放在独立 D1 库**，不进 `brianinchrist-db`。原始事件会一直增长，D1 Free 计划单库上限约 500 MB；和账号、课件笔记、批注放在一起，统计数据一旦撑满，登录和笔记会跟着挂掉。分库之后可以随时清空重建，`backup-d1.sh` 备份的核心库体积也不受影响。代价是不能直接 SQL join `users`。这个代价很小：JWT 里本来就带 `roles`，需要用户昵称的地方，在代码里按 ID 批量查一次即可。
5. **两层查询**：已结束的日子（早于昨天，按 UTC+8 切日）读日汇总表 `daily_*`，每次查询只读几十行；今天和昨天从原始事件实时计算；带分群筛选的交叉查询（例如"广东 + 微信内打开的读者看了哪些文章"）走原始事件，范围限制在保留期 90 天以内。Pages Functions 没有 cron，汇总改为**惰性补算**：后台查询前先检查 `rollup_log`，缺哪天补哪天；原始事件清理挂在采集请求的 `waitUntil` 上按概率触发。
6. **后台在博客同域 `/admin/`**，是一个纯静态外壳，所有数据都经 `/api/admin/analytics/*` 拿，后端统一 `verifyAuth` + `requireRole(['admin'])`。`_routes.json` 只放行 `/api/admin/analytics/*`，**不能**写成 `/api/admin/*`，否则会把 `functions/api/admin/migrate-users.js` 暴露到公网。页面包括：总览 / 内容 / 读者 / 来源 / 行为 / 注册用户 / 实时 / 设置。涉及"某个具名用户读了什么"的页面另加一道白名单，每次访问写审计日志。
7. **成本**：Free 计划下，每个 PV 大约产生 2 次 Functions 请求和 5–6 行 D1 写入，日均 PV 上限约 1.5 万（瓶颈是 D1 每日 10 万行写入）。超过这个量就升级 Workers Paid（$5/月），或者把原始事件改写到 Analytics Engine（§3、§13）。采集接口**不能**用现有 `rateLimit()`：它每次调用都写一次 KV，而 KV Free 每天只有 1000 次写入。防刷改用 Cloudflare WAF 的速率限制规则（Free 计划含 1 条）。
8. **分期**：P0 准备 → P1 采集上线（先攒数据）→ P2 后台 v1（总览/内容/读者/来源/实时）→ P3 行为深化（读完率、书籍章节漏斗、路径、课件/批注/注册事件、注册用户页）→ P4 可选增强（UTM 分享链接生成器、读者分群、迁 AE）。每期都有可判定的验收标准（§12）。

---

## 1. 需求拆解

### 1.1 要回答的问题 → 指标 → 数据来源

| 站长想知道的 | 指标 | 来源 |
|---|---|---|
| 网站每天有多少人来、看了多少页？ | PV、UV、会话数、日趋势、环比 | `pageview` |
| 哪些文章 / 哪本书的哪一章最受欢迎？ | 单页 PV/UV、平均有效阅读时长、读完率 | `pageview` + `engage` |
| 读者是真在读，还是点开就走？ | 有效阅读时长分布、滚动深度分布、跳出率 | `engage` |
| 一本书读者能读到第几章？ | 章节漏斗（第 1 章 UV → 第 2 章 UV → …）、流失章节 | `pageview`（`ch:` 页） |
| 读者是什么人？ | 匿名/登录占比、角色分布、地区、设备、微信内打开占比、语言、新老访客 | `pageview` 维度字段 + `visitors` |
| 读者从哪来？哪次分享带来的人最多？ | 来源类型、来源站点、搜索引擎、UTM 活动 | `pageview` 来源字段 |
| 读者在找什么？ | 站内搜索词 Top N、零结果搜索 | `search` 事件 |
| 注册转化怎样？ | 打开登录/注册弹窗 → 注册成功 → 课件首答 / 首次批注 | 自定义事件 |
| 某个注册用户最近在读什么？（牧养跟进） | 个人阅读轨迹 | `events.user_id`（受限 + 审计） |
| 此刻有人在看吗？ | 最近 5 分钟在线访客、最近 30 分钟每分钟 PV、正在看的页面 | `events.ts` |

### 1.2 范围

**在范围内**：博客站 `jiadongli.online` 的全部页面（首页、博客列表、文章页、书架、书库、阅读器、讲义），旧域名 `organicchurch.dpdns.org` 一并统计（同一部署）；登录/注册、课件、批注三类交互的转化事件；后台管理界面。

**不在范围内**：
- 课程站 `brianinchrist-courses`。它 2026-08-07 后就冻结了，`JWT_SECRET` 也和博客不同，另有 `videos/[id]/log.js`、`students/progress.js`、`reports` 等自己的学习记录。等课程站解冻再议。
- 推断年龄、性别、收入等人口属性：拿不到，也不该猜。
- 指纹识别、跨站追踪、广告像素。
- 服务端日志分析：Pages 拿不到原始访问日志，也没有必要。

### 1.3 非功能要求

| 项 | 要求 |
|---|---|
| 隐私 | 见 §10；默认最小化采集，可退出，有公开的隐私说明 |
| 性能 | `ev.js` ≤ 4 KB（未压缩），`defer` 加载，不阻塞渲染；发送失败静默，绝不往页面抛异常 |
| 成本 | Free 计划下可以运行（§13 有阈值），不新增服务器 |
| 安全 | 后台 API 一律管理员门禁；采集接口防刷、防篡改他人数据；SQL 一律参数化（ADR-003 精神） |
| 可测 | 采集、UA 解析、汇总 SQL、权限全部有 vitest 单测；上线有验收矩阵 |

---

## 2. 现状与约束（已读源码核实，2026-10-28）

| 事实 | 出处 | 对设计的影响 |
|---|---|---|
| 两个 Pages 项目共用 D1 `brianinchrist-db` 和 KV `USERS_KV`；博客经 `scripts/deploy-blog.sh` 部署 | `wrangler-blog.toml`、`.memory/project/architecture.md` | 新 D1 绑定加在 `wrangler-blog.toml`；部署脚本守卫要覆盖新迁移目录 |
| 博客 Functions 由 `brianinchrist/_routes.json` 白名单放行，目前 5 组 | `_routes.json` | 新增 `/api/ev`、`/api/admin/analytics/*` 两项 |
| `functions/api/admin/migrate-users.js` 存在（管理员 POST） | 源码 | 白名单**只能**精确到 `/api/admin/analytics/*` |
| signin 签发的 JWT payload 带 `roles` | `functions/api/auth/signin.js:71-74` | 采集时直接取角色，不用每次查 `users`（角色最多滞后 7 天，统计上可以接受） |
| `rateLimit()` 每次调用都 `USERS_KV.put` | `functions/_utils/rate-limit.js:27` | 采集接口不能用它，改用 WAF 速率限制 |
| Pages Functions 没有 cron / scheduled 触发器 | Cloudflare Pages 能力 | 汇总改为惰性补算 + `waitUntil` 概率清理 |
| 阅读器页 CSP：`script-src 'self' 'sha256-…'`、`connect-src 'self'` | `brianinchrist/_headers` | `ev.js` 必须是同源外链脚本（不能内联）；`/api/ev` 同源，`connect-src` 不用改 |
| JS/CSS 缓存 `max-age=14400`，HTML/JSON `max-age=0` | architecture.md「缓存」 | `ev.js` 改动必须 bump `?v=` |
| 共 15 个 HTML：7 个主模板（`index.html`、`reset.html`、`organicchurch/index.html`、`posts/post.html`、`bookshelf/index.html`、`library/index.html`、`library/reader.html`）+ 8 个讲义页 | `find brianinchrist -name '*.html'` | 一次性接入面很小 |
| 阅读器翻章是整页跳转（`reader.js:619/647` 用 `location.href`），没有 pushState | 源码 | 一次页面加载 = 一个 PV，不需要处理 SPA 路由 |
| `reset.html` 的 URL 带重置令牌 | `functions/api/auth/reset.js` 流程 | **绝不上报原始 URL / 查询串**，只上报规范化后的 `page_id` |
| 全站目前没有隐私说明页 | `grep 隐私/privacy` | P1 要补一页 |
| 测试：vitest + `tests/helpers/setup-db.js` 按迁移文件建库，`mock-env.js` | `tests/api/courseware/notes.test.js` | 新表的迁移文件同样可以喂给 `setupTestDB` |
| Node 26 下 vitest 拿不到 `localStorage` | auto-memory「Test env pitfalls」 | 前端单测需 `NODE_OPTIONS=--no-experimental-webstorage` |

---

## 3. 方案比较

| 维度 | A1 Cloudflare Web Analytics | A2 GA4 / 百度统计 | A3 自托管 Umami / Plausible | **B 自建：D1（推荐）** | C 自建：Analytics Engine + D1 |
|---|---|---|---|---|---|
| 按登录用户 / 角色分群 | ✗ | 需要自己埋 user_id，且要把它交给第三方 | 需二次开发 | ✓ 原生支持 | ✓ |
| 读完率、课件、批注等自定义事件 | ✗ | ✓ | ✓ | ✓ | ✓ |
| 中国大陆读者可达性 | 尚可 | GA4 基本不可达；百度可达 | 取决于自托管服务器 | ✓ 同域，与站点同等可达 | ✓ |
| 数据归属与宗教敏感性 | Cloudflare 汇总数据 | **交给广告公司，不可接受** | 自有 | 自有 | 自有（存于 Cloudflare） |
| 新增基础设施 | 无 | 无 | 一台服务器 + 数据库 | 无（新增一个 D1 库） | 无（需要 API Token 查询） |
| 自定义后台 | ✗（只有 CF 面板） | ✗ | 自带面板，与站点账号体系割裂 | ✓ | ✓ |
| 查询能力 | 固定报表 | 强 | 中 | 完整 SQL，可以和汇总表组合 | SQL API，不能 join，有采样 |
| 规模上限（Free） | 不限 | 不限 | 看服务器 | 约 1.5 万 PV/日 | 高得多 |
| 开发量 | 0 | 小 | 中 | 中 | 中偏大（查询要走 HTTPS API，本地难测） |

**推荐 B。** 现在流量不大，D1 足够用，而且跟现有技术栈（Functions + D1 + vitest 迁移测试）完全一致，开发和测试都走熟路。等日均 PV 逼近 1.5 万，再把**原始事件写入**换到 Analytics Engine，汇总表和后台 API 的形状保持不变（§13）。A1 可以顺手开着做旁证，但它的信标脚本来自 `static.cloudflareinsights.com`，阅读器页的 CSP 要额外放行，所以不默认开。

---

## 4. 总体架构

```
 读者浏览器                                  jiadongli.online（Pages: brianinchrist-site）
 ┌───────────────────────────┐            ┌───────────────────────────────────────────────┐
 │ 任意页面                   │  pageview  │ POST /api/ev           functions/api/ev.js      │
 │  └ /organicchurch/assets/  │──fetch────>│  ① 体积 ≤4KB ② Host 白名单 ③ 爬虫 UA 过滤       │
 │     js/ev.js?v=1 (defer)   │  keepalive │  ④ 字段白名单校验 ⑤ 可选 JWT → sub/roles        │
 │  window.SiteEv.track()     │            │  ⑥ request.cf → 国家/省  ⑦ UA → 设备/应用内     │
 │                            │  engage    │  ⑧ 写 ANALYTICS_DB      ⑨ 1/200 概率 waitUntil  │
 │ 离开/切后台                 │──beacon───>│     清理过期事件                                 │
 └───────────────────────────┘            └──────────────────────┬────────────────────────┘
                                                                  ▼
 站长浏览器                                         D1 brianinchrist-analytics（新库）
 ┌───────────────────────────┐                    events · visitors · daily_site · daily_page
 │ /admin/（静态外壳）         │                    daily_dim · daily_event · rollup_log · admin_audit
 │  admin.js + admin-charts.js│                                  ▲
 │  登录：复用 auth_token      │  GET /api/admin/analytics/*      │ ensureRollups()：补算缺失日
 │                            │──Bearer──────────>  verifyAuth + requireRole(['admin'])
 │  标题映射：posts.json、     │                     ├─ Cache API 300 s（今日数据 60 s）
 │  categories.json、manifest │                     ├─ 已归档日 → daily_*；今天/昨天 → events
 └───────────────────────────┘                     └─ 注册用户页 → events + DB.users（昵称）+ 审计
```

### 4.1 新增 / 改动文件清单

| 路径 | 类型 | 说明 |
|---|---|---|
| `brianinchrist/organicchurch/assets/js/ev.js` | 新增 | 采集脚本（§5.5） |
| `brianinchrist/privacy.html` | 新增 | 隐私说明 + "本设备不参与统计"开关（§10） |
| `brianinchrist/admin/index.html`、`admin/admin.css`、`admin/admin.js`、`admin/admin-charts.js` | 新增 | 后台（§8） |
| `functions/api/ev.js` | 新增 | 采集接口 |
| `functions/_utils/analytics.js` | 新增 | UA 解析、来源分类、`page_id` 校验、UTC+8 切日、语言归一 |
| `functions/_utils/rollup.js` | 新增 | `ensureRollups`、`rollupDay`、`purgeExpired`、分群 WHERE 构造 |
| `functions/api/admin/analytics/{overview,timeseries,pages,dimension,book,flow,events,realtime,rollup,export}.js`、`users/index.js`、`users/[id].js` | 新增 | 后台 API（§9） |
| `migrations-analytics/001_init.sql` | 新增 | 统计库表结构（§6） |
| `wrangler-blog.toml` | 改 | 加 `[[d1_databases]] binding = "ANALYTICS_DB"`，`migrations_dir = "migrations-analytics"` |
| `brianinchrist/_routes.json` | 改 | `include` 加 `/api/ev`、`/api/admin/analytics/*` |
| `brianinchrist/_headers` | 改 | `/admin/*`：CSP、`X-Robots-Tag: noindex`、`Referrer-Policy: no-referrer` |
| `scripts/deploy-blog.sh` | 改 | 守卫路径加 `migrations-analytics` |
| 7 个主模板 + 8 个讲义页 | 改 | 各加一行 `<script src="/organicchurch/assets/js/ev.js?v=1" defer></script>`；页脚加"隐私说明"链接 |
| `posts/assets/js/post-viewer.js`、`library/assets/js/reader.js`、`reader-auth.js`、`reader-annotations.js`、`organicchurch/index.html`（搜索） | 改（P3） | 每处 1–3 行埋点挂接（§5.4），同时 bump `?v=` |
| `tests/api/analytics/*.test.js`、`tests/unit/analytics-*.test.js`、`tests/frontend/ev.test.js` | 新增 | §11 |

---

## 5. 数据采集设计

### 5.1 标识体系

| 标识 | 生成与存放 | 生命周期 | 用途 |
|---|---|---|---|
| `visitor_id` | 首次访问时 `crypto.randomUUID()`，存 `localStorage.ev_vid` | 清除站点数据前一直有效 | UV、新老访客、回访频次 |
| `session_id` | `localStorage.ev_ses = {id, last}`；距上次活动超过 30 分钟就换新 | 30 分钟无活动即结束，同浏览器的多个标签页共用 | 会话数、跳出率、来源归因（按会话首页归因） |
| `pv_id` | 每次页面加载 `randomUUID()` | 单页 | `engage` 回写到对应的 `pageview`；自定义事件归属 |
| `user_id` | **服务端**从已验证的 JWT 取 `sub`，不信任客户端传值 | 随登录状态 | 登录占比、角色分群、注册用户页 |

`localStorage` 不可用（隐私模式、被禁用）时，`visitor_id` 退化为页面内临时 ID，会让 UV 略微偏高，后台说明里注明。随机 ID 不由任何设备特征派生，用户清掉站点数据就彻底失效。

### 5.2 页面标识 `page_id`（客户端规范化，服务端正则复核）

| 实际 URL（`.html` 被 Pages 308 去掉，两种都要认） | `page_id` |
|---|---|
| `/`、`/index.html` | `home` |
| `/organicchurch/` | `blog` |
| `/organicchurch/posts/post[.html]?id=7323` | `post:7323` |
| `/organicchurch/library/reader[.html]?book=lordship_gospel&ch=ch03` | `ch:lordship_gospel/ch03` |
| `/organicchurch/library/reader?book=lordship_gospel`（封面，无 `ch`） | `book:lordship_gospel` |
| `/organicchurch/bookshelf/` | `bookshelf` |
| `/organicchurch/library/` | `library` |
| `/reset.html?token=…` | `page:/reset`（**丢弃查询串**） |
| 其他（如讲义页） | `page:<去掉 .html 的路径>` |

服务端校验：`^(home|blog|bookshelf|library|post:\d{1,8}|book:[a-z0-9_]{1,40}|ch:[a-z0-9_]{1,40}/[A-Za-z0-9_-]{1,60}|page:/[A-Za-z0-9_\-/]{1,120})$`，不匹配就丢弃。标题不入库，后台用 `posts.json`、`categories.json` 和各书 `manifest.json` 映射成标题、分类和章节顺序。这样改了标题不会产生数据分裂，也省掉存储。

### 5.3 上报载荷

```jsonc
// pageview：fetch('/api/ev', { method:'POST', keepalive:true, headers:{Authorization?} })
{ "t":"pv", "id":"<pv_id>", "vid":"<visitor_id>", "sid":"<session_id>", "ns":1,
  "p":"post:7323", "pp":"blog",               // pp = 站内上一页（由 document.referrer 规范化；站外则为空）
  "rh":"www.baidu.com",                        // 站外来源只发 host，不发完整 referrer
  "us":"wechat", "um":"group", "uc":"2026-11-study",   // utm_source / medium / campaign，各 ≤ 40 字符
  "lg":"zh-CN", "sw":390 }                     // navigator.language、屏幕宽度（服务端分桶）

// engage：navigator.sendBeacon('/api/ev', Blob)——不带 Authorization，靠 pv_id + vid 定位
{ "t":"en", "id":"<pv_id>", "vid":"<visitor_id>", "ms":161000, "sc":92, "end":1 }

// 自定义事件：fetch keepalive
{ "t":"ev", "id":"<uuid>", "pv":"<pv_id>", "vid":"…", "sid":"…", "p":"post:7323",
  "n":"outbound", "k":"youtube.com" }          // n 白名单；k ≤ 80 字符
```

### 5.4 自定义事件白名单

| `n` | `k` | 触发位置 | 期 |
|---|---|---|---|
| `outbound` | 目标 host | `ev.js` 在 document 上委托监听外链点击 | P1 |
| `download` | 文件路径（仅本站 `.pdf/.docx/.pptx/.epub`） | 同上 | P1 |
| `search` | 搜索词（截断 40 字）+ `#0` 表示零结果 | `organicchurch/index.html` 搜索框，提交或停顿 1.5 s 后 | P3 |
| `auth_open` | `signin` / `signup` | `reader-auth.js`、`assets/js/auth.js` 弹窗打开 | P3 |
| `signup` / `signin` | 空 | 同上，接口成功返回后 | P3 |
| `cw_open` | `book/chapter` | `reader.js` 课件面板打开 | P3 |
| `cw_save` | `book/chapter` | `reader.js` 某题**首次** PUT 成功（同一页面同一题只报一次） | P3 |
| `anno_create` | `book/chapter` | `reader-annotations.js` 新建高亮或笔记成功 | P3 |

"读到末尾"不单独作为事件，而是 `engage` 里的 `end` 标志，回写到 `pageview` 行，省一次写入。

### 5.5 `ev.js` 行为规约

1. **不采集的情形**（直接 return，不发任何请求）：`navigator.globalPrivacyControl === true`；`navigator.doNotTrack === '1'`；`localStorage.ev_optout === '1'`；`navigator.webdriver === true`（自动化浏览器，也包括我们自己的 Playwright，除非设置 `localStorage.ev_force = '1'`，仅供测试）；页面是 `/admin/`。
2. **pageview**：脚本执行时立即发送。登录用户带 `Authorization: Bearer <localStorage.auth_token>`，与阅读器、课程系统共用同一个键。
3. **有效阅读时长**：只有页面可见（`visibilityState === 'visible'`）且最近 30 秒内有滚动、按键、触摸或指针移动时才计时，单页上限 2 小时。挂在后台的标签页不算阅读。
4. **滚动深度**：如果页面有 `[data-ev-content]` 容器，按容器底边相对视口计算，否则按整页计算；记录 0–100 的最大值。
5. **读到末尾**：页面渲染完正文后调用 `window.SiteEv && SiteEv.contentReady()`，`ev.js` 在 `[data-ev-content]` 末尾插一个 1px 哨兵，用 `IntersectionObserver` 观察；哨兵进入视口且累计有效时长 ≥ 15 秒，才置 `end = 1`，防止快速划到底也算读完。`post-viewer.js` 和 `reader.js` 渲染完成后各调用一次；静态页面在 `DOMContentLoaded` 时自动调用。
6. **engage 发送时机**：`visibilitychange → hidden` 和 `pagehide` 时各发一次（可能多次，服务端取最大值）。用 `sendBeacon`；不支持时退回 `fetch keepalive`。
7. **对外 API**：`window.SiteEv = { track(name, key), contentReady() }`。所有调用都包在 try/catch 里，失败静默。
8. 经典脚本、无依赖、`defer`，目标 ≤ 4 KB。改动后 bump 所有引用处的 `?v=`。

### 5.6 采集接口 `POST /api/ev`

处理顺序（任何一步不通过都返回 `204`，不暴露原因，也不引发客户端重试）：

1. `Content-Length` ≤ 4096，JSON 可解析。
2. `Host ∈ {jiadongli.online, organicchurch.dpdns.org}`。预览部署（`*.pages.dev`）和本地开发直接丢弃，测试数据不会污染线上。
3. UA 过滤：`/bot|spider|crawl|slurp|headless|lighthouse|pagespeed|python|curl|wget|httpclient|preview/i` 命中即丢弃；UA 为空也丢弃。
4. 字段校验：`t ∈ {pv,en,ev}`；ID 为 UUID 格式；`page_id` 过正则；`n` 在白名单；各字符串按 §5.3 截断；`ms ∈ [0, 7_200_000]`，`sc ∈ [0,100]`。
5. 只有 `pv` 和 `ev` 读 `Authorization`：`verifyJWT` 通过时取 `sub` 和 `roles`；**无效或过期 token 按匿名处理，不返回 401**。
6. 富化：
   - `request.cf.country`、`request.cf.regionCode`（省级）。城市默认**不存**（§14-5）。
   - UA → `device`（mobile/tablet/desktop）、`os`（iOS/Android/Windows/macOS/Linux/HarmonyOS/other）、`browser`（Chrome/Safari/Edge/Firefox/Samsung/UC/Quark/QQBrowser/other）、`in_app`（`MicroMessenger` 中带 `wxwork` 的为企业微信、其余为微信；`QQ/` 为 QQ；`Weibo`；`DingTalk`；`Lark`/`Feishu`；`FBAN|FBAV`；`Instagram`；`Line`；否则空）。
   - 语言归一：`zh-CN/zh-SG/zh-Hans*` → `zh-Hans`；`zh-TW/zh-HK/zh-MO/zh-Hant*` → `zh-Hant`；`en*` → `en`；其余保留主语言标签。
   - 屏宽分桶：`< 768` → `s`，`< 1200` → `m`，其余 → `l`。
   - 来源分类 `ref_type`：有 `pp` → `internal`；`rh` 命中搜索引擎表（baidu、google、bing、sogou、so.com、sm.cn、duckduckgo、yandex）→ `search`；命中社交表（weibo、t.cn、zhihu、douban、xiaohongshu、facebook、x.com、t.co、youtube）→ `social`；`rh` 含 `weixin.qq.com`，**或者无来源但 `in_app` 是微信/企业微信** → `wechat`（微信通常会抹掉 referrer，这条规则是微信分享能被统计到的关键）；其余有 `rh` → `other`；什么都没有 → `direct`。
   - `day` = `new Date(ts + 8 * 3600_000).toISOString().slice(0, 10)`，一律按 UTC+8 切日，海外读者的"当地日期"可能差一天，后台注明。
   - `is_admin` = JWT `roles` 含 `admin`。报表默认排除，可以切换。
7. 写库：
   - `pv`：`INSERT OR IGNORE INTO events …`（`id` 为主键，客户端重试天然幂等）。`ns = 1` 或带有 `user_id` 时，`visitors` 做 upsert（§6）。
   - `en`：`UPDATE events SET engaged_ms = MAX(COALESCE(engaged_ms,0), ?), max_scroll = MAX(COALESCE(max_scroll,0), ?), read_end = MAX(read_end, ?) WHERE id = ? AND visitor_id = ? AND type = 'pageview' AND ts > ?`（最后一个参数是 6 小时前）。`visitor_id` 必须吻合，所以别人拿到 `pv_id` 也改不了这一行。
   - `ev`：`INSERT OR IGNORE INTO events (type='event', name, ev_key, …)`。
8. 以 `1/200` 的概率执行 `context.waitUntil(purgeExpired(env))`（§7.3）。
9. D1 出错只记 `console.error`，照样返回 `204`。

**防刷**：配置一条 Cloudflare WAF 速率限制规则：路径等于 `/api/ev`，每个 IP 10 秒内超过 50 次就拦截 10 秒（Free 计划含 1 条规则，周期 10 s）。另外，汇总时把单日 PV 超过 500 的 `visitor_id` 当作异常，不计入 `daily_*`。采集接口本质上是公开的，有人存心伪造少量事件拦不住；统计数据只作参考，不用于任何计费或权限判断。

---

## 6. 数据模型（D1 `brianinchrist-analytics`，`migrations-analytics/001_init.sql`）

时间口径说明：核心库遵循 ADR-003/014，时间戳是 ISO 8601 文本。统计库里写入量和范围查询都很大，所以**刻意**改用 `ts INTEGER`（epoch 毫秒，UTC）加 `day TEXT`（UTC+8 的 `YYYY-MM-DD`）。这一偏离写进 ADR-012。

```sql
-- 原始事件：保留 90 天（§7.3）
CREATE TABLE events (
  id            TEXT PRIMARY KEY,               -- 客户端 UUID：pageview = pv_id；event = 事件 UUID（幂等）
  type          TEXT NOT NULL CHECK (type IN ('pageview','event')),
  name          TEXT,                           -- type='event' 时的事件名（§5.4 白名单）
  ev_key        TEXT,                           -- 事件附加键（host / 文件 / 搜索词 / book/chapter），≤ 80
  pv_id         TEXT,                           -- event 所属的 pageview
  ts            INTEGER NOT NULL,               -- 服务端接收时间，epoch ms（UTC）
  day           TEXT NOT NULL,                  -- UTC+8 日期
  page_id       TEXT NOT NULL,
  prev_page_id  TEXT,                           -- 站内上一页（路径分析）
  visitor_id    TEXT NOT NULL,
  session_id    TEXT NOT NULL,
  is_new_session INTEGER NOT NULL DEFAULT 0,
  user_id       TEXT,                           -- 仅来自已验证 JWT
  roles         TEXT,                           -- JWT roles 快照，逗号分隔：'student,teacher'
  is_admin      INTEGER NOT NULL DEFAULT 0,
  ref_type      TEXT,                           -- direct|internal|search|social|wechat|other
  ref_host      TEXT,
  utm_source    TEXT,
  utm_medium    TEXT,
  utm_campaign  TEXT,
  country       TEXT,                           -- ISO 3166-1 alpha-2
  region        TEXT,                           -- cf.regionCode（省级）
  device        TEXT,
  os            TEXT,
  browser       TEXT,
  in_app        TEXT,
  lang          TEXT,
  screen        TEXT,                           -- s|m|l
  engaged_ms    INTEGER,                        -- 由 engage 回写
  max_scroll    INTEGER,
  read_end      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_events_day_page ON events(day, type, page_id);
CREATE INDEX idx_events_ts       ON events(ts);
CREATE INDEX idx_events_user     ON events(user_id, ts) WHERE user_id IS NOT NULL;

-- 访客档案：新老访客、回访频次、首次来源；400 天未出现即删除
CREATE TABLE visitors (
  visitor_id         TEXT PRIMARY KEY,
  first_ts           INTEGER NOT NULL,
  first_day          TEXT NOT NULL,
  last_day           TEXT NOT NULL,
  sessions           INTEGER NOT NULL DEFAULT 1,
  active_days        INTEGER NOT NULL DEFAULT 1,   -- last_day 变化时 +1
  user_id            TEXT,                         -- 最近一次关联的登录用户
  first_page_id      TEXT,
  first_ref_type     TEXT,
  first_ref_host     TEXT,
  first_utm_source   TEXT,
  first_utm_campaign TEXT
);
CREATE INDEX idx_visitors_last ON visitors(last_day);
CREATE INDEX idx_visitors_user ON visitors(user_id) WHERE user_id IS NOT NULL;

-- 日汇总（无个人标识，永久保留；全部排除 is_admin=1 和异常访客）
CREATE TABLE daily_site (
  day TEXT PRIMARY KEY,
  pv INTEGER NOT NULL, uv INTEGER NOT NULL, sessions INTEGER NOT NULL,
  new_visitors INTEGER NOT NULL, bounce_sessions INTEGER NOT NULL,
  engaged_ms_sum INTEGER NOT NULL, engaged_pv INTEGER NOT NULL, read_end_pv INTEGER NOT NULL,
  login_pv INTEGER NOT NULL, active_users INTEGER NOT NULL
);
CREATE TABLE daily_page (
  day TEXT NOT NULL, page_id TEXT NOT NULL,
  pv INTEGER NOT NULL, uv INTEGER NOT NULL, entries INTEGER NOT NULL, exits INTEGER NOT NULL,
  engaged_ms_sum INTEGER NOT NULL, engaged_pv INTEGER NOT NULL, read_end_pv INTEGER NOT NULL,
  login_pv INTEGER NOT NULL,
  PRIMARY KEY (day, page_id)
);
CREATE TABLE daily_dim (
  day TEXT NOT NULL, dim TEXT NOT NULL, value TEXT NOT NULL,   -- dim 见 §9 维度表
  pv INTEGER NOT NULL, uv INTEGER NOT NULL, sessions INTEGER NOT NULL,
  PRIMARY KEY (day, dim, value)
);
CREATE TABLE daily_event (
  day TEXT NOT NULL, name TEXT NOT NULL, ev_key TEXT NOT NULL DEFAULT '',
  n INTEGER NOT NULL, uv INTEGER NOT NULL,
  PRIMARY KEY (day, name, ev_key)
);
CREATE TABLE rollup_log (
  day TEXT PRIMARY KEY, rolled_at INTEGER NOT NULL, source_rows INTEGER NOT NULL
);

-- 后台审计：谁在何时查看了什么（具名用户数据、导出必记）；保留 1 年
CREATE TABLE admin_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL, user_id TEXT NOT NULL, action TEXT NOT NULL, detail TEXT
);
CREATE INDEX idx_audit_ts ON admin_audit(ts);
```

**visitors upsert**（新会话，或这次请求带了 `user_id`）：

```sql
INSERT INTO visitors (visitor_id, first_ts, first_day, last_day, user_id,
                      first_page_id, first_ref_type, first_ref_host, first_utm_source, first_utm_campaign)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(visitor_id) DO UPDATE SET
  sessions    = sessions + ?,                          -- ns ? 1 : 0
  active_days = active_days + (excluded.last_day > last_day),
  last_day    = MAX(last_day, excluded.last_day),
  user_id     = COALESCE(excluded.user_id, user_id);
```

**容量估算**：一行事件加索引约 0.5 KB。日均 3000 PV、保留 90 天，约 27 万行、约 135 MB，单独放一个库很宽裕。

---

## 7. 汇总、查询与保留

### 7.1 两层查询

| 请求情形 | 数据源 | 理由 |
|---|---|---|
| 无分群筛选，日期早于昨天（UTC+8） | `daily_*` | 30 天的总览只读约 30 行 |
| 今天、昨天 | `events` 实时聚合 | 昨天可能还有迟到的 `engage` 回写 |
| 有分群筛选（`seg.*`） | `events`，范围 ≤ 90 天 | 日汇总表不保存维度交叉 |
| 区间 UV（去重） | `events`（≤ 90 天）；超出 90 天时显示"日均 UV" | 日 UV 不能相加 |
| 书籍漏斗、路径、注册用户 | `events` | 需要按访客或用户去重 |

### 7.2 惰性汇总 `ensureRollups(env, from, to)`

1. 列出 `[from, min(to, 前天)]` 里 `rollup_log` 缺失的日期。
2. 每次请求最多补 7 天，剩下的在响应 `meta.pending_rollup_days` 里注明，后台页面会自动再请求一次。聚合全在 D1 里用 SQL 完成，Worker 自身 CPU 很少，在 Free 计划 10 ms CPU 限制内。
3. 每一天用 `DB.batch([...])` 原子执行：`DELETE FROM daily_* WHERE day = ?` → 各表 `INSERT … SELECT … GROUP BY`（会话首末页、跳出用 SQLite 窗口函数）→ `INSERT OR REPLACE INTO rollup_log`。重复执行结果相同。
4. 异常访客剔除：`visitor_id NOT IN (SELECT visitor_id FROM events WHERE day = ? AND type='pageview' GROUP BY visitor_id HAVING COUNT(*) > 500)`。
5. `POST /api/admin/analytics/rollup {from, to}` 可以手动重算，用于修改口径后的回补；会写审计日志。

**口径定义**（后台每个指标旁边都有 ⓘ 提示，文字与此一致）：

| 指标 | 定义 |
|---|---|
| PV | `type='pageview'` 的行数（排除管理员、爬虫、异常访客） |
| UV | 去重 `visitor_id` |
| 会话 | 去重 `session_id`；30 分钟无活动即结束 |
| 新访客 | `visitors.first_day` 落在区间内 |
| 跳出会话 | 只有 1 个 PV 且有效阅读时长 < 10 秒的会话 |
| 平均有效阅读时长 | `SUM(engaged_ms) / COUNT(engaged_ms > 0 的 PV)` |
| 读完率 | `read_end = 1` 的 PV ÷ PV（只对 `post:`、`ch:` 页计算） |
| 登录占比 | 带 `user_id` 的 PV ÷ PV |
| 活跃注册用户 | 去重 `user_id` |
| 回访频次分群 | 新访客：`active_days = 1`；回访：2–3；常客：≥ 4 且近 30 天出现过 |
| 阅读深度分群 | 按访客在区间内的平均有效时长和读完次数：浅读（< 30 秒）、中度、深读（≥ 3 分钟或读完 ≥ 2 篇） |

### 7.3 保留与清理

| 数据 | 保留 | 清理方式 |
|---|---|---|
| `events` | 90 天 | `purgeExpired`：每次 `DELETE FROM events WHERE id IN (SELECT id FROM events WHERE day < ? LIMIT 500)`，最多循环 4 轮；由采集请求按 1/200 概率经 `waitUntil` 触发，后台汇总时也会触发 |
| `visitors` | 最后出现后 400 天 | 同上 |
| `daily_*` | 永久 | 无个人标识 |
| `admin_audit` | 1 年 | 同上 |
| 用户删除账号 | 立即 | 删除流程（如果日后提供）同时 `UPDATE events SET user_id = NULL, roles = NULL WHERE user_id = ?`，`visitors` 同理 |

### 7.4 缓存

后台 GET 先完成鉴权，再查 `caches.default`（缓存键 = 规范化后的 URL，不含 token）：已归档区间缓存 300 秒，含今天的区间缓存 60 秒，`realtime` 不缓存。Cache API 只在自定义域名下生效，缓存未命中就直接查库，不影响正确性。

---

## 8. 后台管理界面

### 8.1 访问控制

- `/admin/` 只是静态外壳，HTML 里不含任何数据，任何人能下载到的只是空页面。
- 打开后先检查 `localStorage.auth_token`：没有 token 或 API 返回 401 → 显示登录卡片（复用 `library/assets/js/reader-auth.js` 的登录弹窗，与阅读器同一账号体系）；返回 403 → 提示"需要管理员权限"。
- 后端所有 `/api/admin/analytics/*` 端点都先 `verifyAuth`，再 `requireRole(auth.roles, ['admin'])`。注意 `verifyAuth` 的角色从 D1 实时读取，撤销管理员权限立刻生效。
- **具名用户数据**（`users/*`，以及带用户字段的导出）另需 `auth.payload.sub ∈ env.ANALYTICS_PII_ADMINS`（Pages secret，逗号分隔的用户 ID），每次访问都写 `admin_audit`。默认只给站长本人。
- `_headers` 给 `/admin/*`：`Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'`，再加 `X-Robots-Tag: noindex, nofollow` 和 `Referrer-Policy: no-referrer`。
- 后台"设置"页提供"本设备不计入统计"（写 `ev_optout`），站长自己逛网站不会被统计进去；管理员登录状态下的访问本来也会因为 `is_admin` 被排除。

### 8.2 信息架构与全局控件

左侧导航：**总览 · 内容 · 读者 · 来源 · 行为 · 注册用户 · 实时 · 设置**。

顶栏全局控件对所有页面生效，并同步到 URL 查询串，链接可以直接分享给其他管理员：
- 日期范围：今天 / 昨天 / 近 7 天 / 近 30 天 / 近 90 天 / 本月 / 自定义（最长 366 天；有分群筛选时最长 90 天）
- 对比上一期（同等长度的上一个区间）开关
- 分群筛选：登录状态、角色、设备、应用内浏览器、国家、省份、语言、来源类型；可多选，以标签形式显示
- "包含管理员"开关（默认关）

### 8.3 各页面内容

**总览**

```
┌──────────────────────────────────────────────────────────────────────────┐
│ jiadongli.online · 访问分析     [近 30 天 ▾] [☑ 对比上一期] [+ 筛选]   站长 ▾ │
├──────────┬───────────────────────────────────────────────────────────────┤
│ 总览      │  浏览量      访客       会话     平均阅读     读完率    登录占比   │
│ 内容      │  12,480     3,210      4,880    2 分 41 秒    27%       9%       │
│ 读者      │  ▲ 8.1%     ▲ 5.2%     ▲ 6.0%   ▲ 12%        ▲ 3 pt    ─        │
│ 来源      │ ┌─────────────────────────────────────────────────────────────┐ │
│ 行为      │ │ PV / UV 日趋势（实线 = 本期，虚线 = 上一期，悬停看当天数值）   │ │
│ 注册用户  │ └─────────────────────────────────────────────────────────────┘ │
│ 实时 ●3   │ ┌ 热门内容 Top 10 ─────────────────┐ ┌ 读者构成 ──────────────┐ │
│ 设置      │ │ 标题               PV   时长 读完 │ │ 设备  手机 78% ███████ │ │
│           │ │ 主权福音·第三章    820  4:12  41% │ │ 环境  微信 52% █████   │ │
│           │ │ 有机教会是什么     611  2:05  22% │ │ 地区  广东 18% ██      │ │
│           │ │ …                                 │ │ 语言  繁体 11% █       │ │
│           │ └───────────────────────────────────┘ └────────────────────────┘ │
└──────────┴───────────────────────────────────────────────────────────────┘
```

KPI 卡片：PV、UV、会话、平均有效阅读时长、读完率、新访客占比、跳出率、登录占比、新注册数（P3）。每张卡片带环比和 7 日迷你趋势线。

**内容**
- 标签页：全部 / 文章（`post:`）/ 书籍章节（`ch:`）/ 其他页面
- 排行表：标题（映射自 `posts.json`、`manifest.json`）、PV、UV、平均有效时长、读完率、入口次数、登录占比；可排序，可导出 CSV
- 按博客二级分类（`categories.json`）汇总：哪个分类的文章读的人多、读得久
- 点击某一行打开单页详情：日趋势、来源构成、读者构成、滚动深度分布（0–25/25–50/50–75/75–100）、"读完这篇之后去了哪里"（下一页 Top 5）

**读者**（回答"哪类人"）
- 身份：匿名 vs 登录（PV 与 UV 两个口径）；角色分布（student/teacher/advisor）
- 地理：国家/地区表；选中中国时展开省份表（代码 → 中文名映射放在 `admin.js`）；首版用表格加行内条形图，不画地图（GeoJSON 体积大，边界数据也有争议）
- 设备环境：手机/平板/电脑；操作系统；浏览器；**应用内浏览器**（微信、企业微信、QQ、微博、钉钉、飞书……）
- 语言：简体 / 繁体 / 英文 / 其他
- 访客类型：新访客 / 回访 / 常客；阅读深度分群（浅读/中度/深读）
- 交叉看：任意一项点击后即成为全局分群筛选，其余页面跟着变

**来源**
- 来源类型构成和趋势：直接 / 微信 / 搜索 / 社交 / 站内 / 其他
- 来源站点 Top N、搜索引擎拆分
- UTM 活动表：`utm_source / utm_campaign` → 会话、UV、平均时长、读完率。可以回答"上周在哪个群里发的链接带来的人读得最认真"
- P4：UTM 分享链接生成器（填渠道和活动名，生成带参数的链接和二维码）

**行为**
- 有效阅读时长分布（< 10 秒 / 10–30 秒 / 30 秒–1 分 / 1–3 分 / 3–10 分 / > 10 分）
- 入口页 Top N、出口页 Top N、跳出率最高的页面
- 书籍章节漏斗：选一本书，按 `manifest.json` 的章节顺序画出每章 UV 和相对上一章的留存，标出流失最大的一章
- 转化漏斗（P3）：打开登录/注册弹窗 → 注册成功 → 课件首答 / 首次批注
- 自定义事件：外链点击 Top、下载 Top、站内搜索词 Top、零结果搜索词（P3）

**注册用户**（需 `ANALYTICS_PII_ADMINS`，每次访问都审计）
- 列表：昵称、角色、注册时间（来自 `DB.users`）、最近活跃日、区间 PV、累计有效阅读时长、读过的书和章节数、课件作答数（`DB.courseware_notes`）、批注数（`DB.reader_annotations`）
- 单用户页：近 90 天阅读轨迹（按天折叠）、各书进度
- 页面顶部固定提示："个人阅读记录涉及宗教信仰相关敏感信息，仅用于牧养跟进，不得外传；你的每次查看都会被记录。"

**实时**：最近 5 分钟在线访客数（去重 `visitor_id`）、最近 30 分钟每分钟 PV 柱状图、正在被阅读的页面、最近 20 条访问（页面、省份、设备、来源，**不显示用户身份**）。每 30 秒刷新一次。

**设置**：数据保留期说明、汇总状态（`rollup_log` 最近日期、缺失日、"立即重算"按钮）、数据量（各表行数）、"本设备不计入统计"开关、审计日志查看（最近 100 条）。

### 8.4 前端实现

- 纯 HTML/CSS/JS，经典脚本，与站点一致；引入 `organicchurch/assets/css/vars.css` 的 Scriptorium 令牌，新增 `admin/admin.css`（`--adm-*` 前缀，参照阅读器 `--rdr-*` 的做法，不污染共享样式）。
- 图表：自写约 200 行的 `admin-charts.js`（SVG 折线图、柱状图、迷你趋势线），不引入图表库；排行和分布用表格加 CSS 行内条形图。浅色和深色两套配色都从令牌派生。
- 手机上可用（站长常在手机上看）：KPI 卡片自动换行；宽表格在容器内横向滚动，页面本身不横向滚动。
- 标题映射：启动时并行拉取 `posts.json`、`categories.json` 和各书 `manifest.json`，构造 `page_id → {title, category, book, order}` 映射；没有映射到的 `page_id` 原样显示。
- CSV 导出：前端由当前表格 JSON 生成；涉及注册用户的导出走后端 `export` 端点，以便写审计。

---

## 9. 后台 API

公共约定：
- 全部 GET（`rollup` 为 POST），先 `verifyAuth` + `requireRole(['admin'])`；`users/*`、`export?type=users` 再加 PII 白名单和审计。
- 参数：`from`、`to`（`YYYY-MM-DD`，UTC+8）；`compare=1`；分群 `seg.login=anon|user`、`seg.role=`、`seg.device=`、`seg.in_app=`、`seg.country=`、`seg.region=`、`seg.lang=`、`seg.ref_type=`；`admins=1` 表示包含管理员。分群字段走**列名白名单 → 参数化绑定**，绝不拼接用户输入。
- 响应：`{ success: true, data, meta: { from, to, source: 'rollup'|'raw'|'rollup+live', pending_rollup_days, generated_at } }`；错误为 `{ error }`（与现有 Functions 一致）。
- 分页与上限复用 `functions/_utils/params.js` 的 `clampLimit / clampOffset`。

| 端点 | 作用 | 关键参数 |
|---|---|---|
| `GET /api/admin/analytics/overview` | KPI（+ 上一期） | `from,to,compare,seg.*` |
| `GET /api/admin/analytics/timeseries` | 日趋势 | `metric=pv,uv,sessions,engaged,read_end`（可多选） |
| `GET /api/admin/analytics/pages` | 内容排行 | `kind=post\|ch\|page\|all`，`sort`，`limit ≤ 200` |
| `GET /api/admin/analytics/dimension` | 维度分布 | `dim ∈ {country, region, device, os, browser, in_app, lang, screen, ref_type, ref_host, utm_source, utm_campaign, login, role, visitor_type}` |
| `GET /api/admin/analytics/book` | 章节漏斗 | `book`（≤ 90 天） |
| `GET /api/admin/analytics/flow` | 某页的上一页 / 下一页 | `page_id` |
| `GET /api/admin/analytics/events` | 自定义事件统计 | `name`，`limit` |
| `GET /api/admin/analytics/realtime` | 实时 | — |
| `GET /api/admin/analytics/users` | 注册用户活跃列表 | `from,to,sort`（PII + 审计） |
| `GET /api/admin/analytics/users/:id` | 单用户轨迹 | （PII + 审计） |
| `POST /api/admin/analytics/rollup` | 重算日汇总 | `{from,to}`（审计） |
| `GET /api/admin/analytics/export` | CSV | `type=pages\|dimension\|users`（users 走 PII + 审计） |

示例（`overview`）：

```json
{ "success": true,
  "data": { "pv": 12480, "uv": 3210, "sessions": 4880, "new_visitors": 1958, "bounce_rate": 0.41,
            "avg_engaged_ms": 161000, "read_end_rate": 0.27, "login_pv_share": 0.09,
            "active_users": 112, "signups": 14,
            "previous": { "pv": 11545, "uv": 3051, "sessions": 4603 } },
  "meta": { "from": "2026-09-29", "to": "2026-10-28", "source": "rollup+live",
            "pending_rollup_days": 0, "generated_at": "2026-10-28T08:00:00.000Z" } }
```

---

## 10. 隐私与合规

**为什么要格外小心**：访问一个基督教神学网站，并且被关联到具体身份，本身就可能透露宗教信仰。《个人信息保护法》第 28 条把宗教信仰列为敏感个人信息，GDPR 第 9 条也把它列为特殊类别数据。部分读者所处的环境里，这种信息一旦外泄，后果远比"被推广告"严重。所以本方案默认取最小化。

**设计措施**（都已体现在上文）：
1. 不存 IP，地理只在边缘从 `request.cf` 取到省级；不存完整 UA；不存原始 URL 和查询串（`reset.html` 的令牌不会进库）。
2. 匿名标识是随机数，不做设备指纹；清除站点数据即失效。
3. 尊重 GPC / DNT；提供"本设备不参与统计"开关（隐私说明页和后台各一个入口）。
4. 不接任何第三方统计、像素或 SDK；数据只存在自有的 Cloudflare D1。
5. 原始事件 90 天后删除，只保留不含标识的日汇总。
6. 具名用户的阅读记录只对白名单管理员可见，每次查看都审计，页面上有使用约束提示。
7. 实时页、来源页等聚合视图里不显示用户身份。

**需要补的对外文字**：
- 新增 `brianinchrist/privacy.html`，用平实的话说明：收集什么（访问的页面、阅读时长、大致地区、设备类型、来源）；不收集什么（IP、精确位置、指纹、第三方追踪）；保存多久；谁能看；怎么退出（开关、GPC）；怎么要求删除（联系方式）。
- 7 个主模板的页脚加"隐私说明"链接；登录/注册弹窗加一行："注册即表示你已阅读《隐私说明》"。

> 以上是工程侧的隐私设计，不构成法律意见。如果读者主要来自某一法域，上线前请熟悉当地法规的人复核隐私说明的文字。

---

## 11. 测试

| 层 | 内容 | 位置 |
|---|---|---|
| 单元 | UA 解析：微信 iOS/Android、企业微信、QQ 内置 vs QQ 浏览器、微博、钉钉、飞书、华为/鸿蒙、Safari/Chrome/Edge/Firefox、常见爬虫 → 期望字段 | `tests/unit/analytics-ua.test.js` |
| 单元 | `page_id` 规范化与正则（含 `.html` 与无扩展名、`reset` 查询串丢弃、非法值） | `tests/unit/analytics-pageid.test.js` |
| 单元 | 来源分类（含"微信无 referrer → wechat"）、语言归一、UTC+8 切日边界（15:59:59.999Z 与 16:00:00.000Z） | `tests/unit/analytics-misc.test.js` |
| API | `/api/ev`：超大载荷、错误 Host、爬虫 UA、坏 JSON 均 204 且不落库；坏 token 按匿名入库；`pv` 重试幂等；`en` 只更新匹配 `visitor_id` 的行、取最大值、超出 6 小时不更新；`ev` 名称白名单 | `tests/api/analytics/ev.test.js`（`setupTestDB(['../migrations-analytics/001_init.sql'])`，必要时让 helper 接受目录参数） |
| API | 汇总：用固定事件夹具得到期望的 `daily_*`；重复执行结果不变；异常访客被剔除；跳出和首末页计算正确 | `tests/api/analytics/rollup.test.js` |
| API | 后台端点：无 token 401、非 admin 403、admin 200；PII 端点非白名单 403、白名单 200 且写审计；`seg.*` 非白名单列被拒绝 | `tests/api/analytics/admin.test.js` |
| 前端 | `ev.js`（happy-dom）：GPC/DNT/optout/webdriver 时不发送；隐藏时计时暂停；30 秒无交互暂停；`end` 需要哨兵可见且累计 ≥ 15 秒；异常不外抛 | `tests/frontend/ev.test.js`（`NODE_OPTIONS=--no-experimental-webstorage`） |
| E2E | Playwright 设置 `ev_force=1`，本地 `pages dev` 时用 `ENVIRONMENT=dev` 放行 `localhost` Host：打开文章 → 切走 → 断言库里有 PV 且 `engaged_ms > 0`；打开 `/admin/` 用管理员登录，KPI 渲染出来 | `tests/e2e/analytics.spec.js` |

---

## 12. 分期实施与验收

工作量是粗估的人日；"建议派发"按全局规范中的复杂度档位填写。

| 期 | 内容 | 验收标准 | 粗估 | 建议派发 |
|---|---|---|---|---|
| **P0 准备** | 你确认 §14 的决策；`wrangler d1 create brianinchrist-analytics`；`wrangler-blog.toml` 加绑定；`_routes.json`、`_headers`、`deploy-blog.sh` 守卫；配置 WAF 速率限制规则；设置 `ANALYTICS_PII_ADMINS` secret；写 ADR-012 → Accepted | `wrangler d1 migrations list` 能看到新库；`/api/health` 仍是 ok | 0.5 | 主会话 + 你执行 `wrangler` 登录相关操作 |
| **P1 采集** | `001_init.sql`；`_utils/analytics.js`；`/api/ev`；`ev.js`；15 个页面接入；`privacy.html` + 页脚链接；P1 相关单测 | AC1 打开文章 5 秒内库中出现对应 PV；AC2 切走标签页后该行 `engaged_ms`、`max_scroll` 有值；AC3 开启 GPC 的浏览器零记录；AC4 预览部署 Host 零记录；AC5 阅读器页控制台零 CSP 报错；AC6 `reset.html?token=x` 入库的 `page_id = page:/reset`，库中搜不到 token；AC7 `ev.js` ≤ 4 KB | 2 | opencode-muse `xhigh`（新链路，跨前后端） |
| **P2 后台 v1** | `_utils/rollup.js`（惰性汇总、清理、分群）；`overview/timeseries/pages/dimension/realtime/rollup`；`/admin/` 总览、内容、读者、来源、实时、设置；Cache API | AC8 用夹具日的手工 SQL 计数与总览数字一致；AC9 非 admin 访问 API 返回 403；AC10 补算 7 天以上分批完成，页面自动续算；AC11 手机宽度 390px 无横向滚动；AC12 深浅色两套主题都可读 | 3 | 后端 opencode-muse `xhigh`；前端 opencode-muse `medium` |
| **P3 行为深化** | 读完哨兵（`post-viewer.js`、`reader.js` 调 `contentReady`）；§5.4 的 P3 事件挂接；`book/flow/events/users/export`；行为页、注册用户页、审计 | AC13 一本书的漏斗与 `manifest` 章节顺序一致；AC14 注册 → 课件首答漏斗能看到真实转化；AC15 访问注册用户页后 `admin_audit` 新增一条；AC16 非白名单管理员访问用户页 403 | 3 | opencode-muse `xhigh`（改动 reader.js 等多文件，需 bump `?v=`） |
| **P4 可选** | UTM 分享链接生成器 + 二维码；读者分群看板；按需把原始事件写入改到 Analytics Engine；自报读者身份问卷（若 §14-4 批准） | 各自另定 | — | 视情况 |

P1 上线后就开始攒数据，后台晚几天做也不会丢历史；所以 P1 单独先发布。

---

## 13. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 广告拦截、隐私浏览器、禁用 JS | 数字偏低 | 第一方同域、路径用中性的 `/api/ev`；后台注明"统计值为下限" |
| 微信内置浏览器有时清空存储 | UV 偏高、新访客偏多 | 后台注明；登录用户以 `user_id` 去重作为补充口径 |
| 与 Cloudflare 面板的"请求数""访问数"对不上 | 误以为统计有错 | 口径不同（CF 统计请求和服务端访问），在设置页说明；如要旁证，可开 CF Web Analytics |
| D1 Free 额度（每天 10 万行写入、500 万行读取） | 超额后写入失败 | 每 PV 约 5–6 行写入，约 1.5 万 PV/日 时到顶。设置页显示近 7 天日均写入估算，超过 70% 时提示；对策是升级 Workers Paid（$5/月），或原始事件改写 Analytics Engine（汇总表和 API 不变） |
| Workers Free 每天 10 万次请求 | 同上 | 每 PV 约 2 次请求，阈值高于 D1，不是先到的瓶颈 |
| 伪造事件刷量 | 数字失真 | WAF 速率限制、字段白名单、异常访客剔除；数据只作参考 |
| 管理员 token 泄露 | 聚合数据外泄 | 聚合数据不含身份；具名数据另有白名单和审计；JWT 7 天过期 |
| 汇总口径修改后历史不一致 | 趋势出现断层 | `rollup` 端点支持重算；原始数据 90 天内可回补，超出部分在 ADR 里记录口径变更日期 |
| Cloudflare 额度和限制文字随时间变化 | 估算失准 | 本文的额度数字取自撰写时的 Cloudflare 文档，P0 时复核一次 |

---

## 14. 待你决策

1. **独立 D1 库**（推荐）还是共用 `brianinchrist-db`？推荐理由见 TL;DR 第 4 条。
2. **Cloudflare 计划**是 Free 还是 Workers Paid？**现在日均 PV 大概是多少**（CF 面板「分析」里能看到大致的访问量）？这决定是否一开始就上 Analytics Engine。
3. **具名用户的阅读轨迹**要不要做？推荐做，但只给站长本人（`ANALYTICS_PII_ADMINS`）并全程审计；也可以 P3 先不做。
4. **自报读者身份**（例如注册时可选填：慕道友 / 基督徒 / 教会同工 / 牧者 / 神学生）要不要加？它最直接地回答"哪类人"，但属于敏感信息，需要明确的单独同意和随时撤回。推荐放到 P4，有了前三期数据再决定。
5. **原始数据保留 90 天**是否合适？**地理精度到省**（推荐）还是到市？
6. **站内搜索词**要不要记录？推荐记录（截断 40 字、不关联用户），它最能告诉你"读者在找什么"。
7. **课程站**是否纳入？推荐暂不纳入（已冻结、密钥不同）。
8. 后台路径用 `/admin/` 可以吗？

---

## 15. 实现状态与上线清单（2026-10-28）

### 15.1 已落地

| 期 | 内容 | 状态 |
|---|---|---|
| P0 | `_routes.json` 放行 `/api/ev`、`/api/admin/analytics/*`；`_headers` 加 `/admin/*` CSP/noindex；`deploy-blog.sh` 守卫加 `migrations-analytics` | 完成 |
| P1 | `ev.js`（6434 B，gzip 2791 B）接入 15 个页面；`privacy.html`；退出开关；GPC/DNT/webdriver 过滤；会话 30 分钟滑动续期 | 完成 |
| P2 | `migrations-analytics/001_init.sql`（8 表 + 索引）；`/api/ev`；惰性汇总；`overview/timeseries/pages/dimension/book/flow/events/realtime/rollup/export`；`/admin/` 八个页面 | 完成 |
| P3 | 读完哨兵；`cw_open`/`cw_save`/`anno_create`/`auth_open`/`signin`/`signup`/`search`/`outbound`/`download`；注册用户页（PII 白名单 + 审计） | 完成 |
| 测试 | 全量 `vitest` 81 文件 / 472 用例通过；新增 76 个分析用例 | 完成 |

### 15.2 实现期偏差（与 §0/§8 的差异）

1. **`ev.js` 体积**：6.4 KB 未压缩（目标 ≤4 KB），gzip 2.8 KB。为保留可读源码与全部规格行为，接受现状；若必须 ≤4 KB，需引入构建期 minify。
2. **后台登录**：未复用 `reader-auth.js` 的弹窗（它绑定阅读器 DOM），改为自写最小登录卡片，仍使用 `/api/auth/signin` 与同一个 `localStorage.auth_token`。
3. **区间 UV**：≤90 天且区间在事件保留期内走 `events` 精确去重；更早区间用日汇总相加（近似，后台 meta 标注 `source`）。
4. **行为页**：新增 `engaged_bucket` 维度与 `pages.bounce_pv/bounce_rate`；书籍漏斗前端按 manifest 重排并重算留存。
5. **用户页**：`notes`/`annotations` 由后端按 ID 分块查核心库，缺失/无表置 0；PII 白名单未配置时一律 403。
6. **隐私页联系方式**：已确定为 `privacy@jiadongli.online`；需先在 Cloudflare Email Routing 开通转发（当前域名 MX 为空），否则邮件无法送达。
7. **WAF 速率限制规则**：需要在 Cloudflare 控制台手动创建（Free 计划 1 条：路径 `/api/ev`，每 IP 10 秒 50 次，封禁 10 秒）。

### 15.3 上线记录（2026-10-28 已完成）

- D1 已创建：`brianinchrist-analytics`，`database_id = 0ef8172c-82a9-47e8-9bdc-9d77158c688f`（APAC）；绑定已写入 `wrangler-blog.toml`（`ANALYTICS_DB`，`migrations_dir = "migrations-analytics"`）。
- 迁移 `001_init.sql` 已远程应用（16 commands）。
- `ANALYTICS_PII_ADMINS` 已设为唯一管理员账号 `brianinchrist2023@proton.me` 的 users.id。
- 部署：commit `e702319`，dirty-content=0，部署 ID `1c2102b6`（`https://1c2102b6.brianinchrist-site.pages.dev`）。
- 线上验收：
  1. `/api/health` → ok JSON（db/kv connected）；
  2. `POST /api/ev`（真实浏览器 UA）→ 204，D1 中可见正确富化（mobile / iOS / Safari / zh-Hans / screen=s / country / region）；测试行已删除；
  3. 爬虫 UA → 204 且不落库；
  4. 匿名 `/api/admin/analytics/overview` 与 `/users` → 401；`POST /api/admin/migrate-users` → 405（白名单未放宽）；
  5. `/admin/` → 200，带 CSP、`Referrer-Policy: no-referrer`、`X-Robots-Tag: noindex, nofollow`；
  6. 生产域 Playwright 冒烟：八个页面全部渲染，390px 无横向溢出，无 token 显示登录卡片；唯一控制台错误是 Cloudflare Insights 自动注入脚本被 CSP 拦截（符合“不接第三方统计”的设计）。

### 15.4 仍需手动完成

1. **邮箱转发**：`privacy@jiadongli.online` 目前没有收信能力（域名 MX 为空）。需在 Cloudflare 控制台 → Email Routing 启用并验证目标邮箱；否则读者无法通过该地址申请删除数据。
2. **WAF 速率限制**：Cloudflare 控制台 → Security → WAF → Rate limiting rules，新建：路径等于 `/api/ev`，每 IP 10 秒 50 次，动作 Block，持续 10 秒（Free 计划含 1 条）。
3. **首次登录验证**：用 `brianinchrist2023@proton.me`（admin）打开 `/admin/`，确认 KPI 与实时页有数据；首日数据需等真实访问产生后才有。
4. **Cloudflare Web Analytics**：当前自动注入仍开启（Token 无 RUM 写权限，无法代关）。隐私页已如实披露；如不需要，可在 Cloudflare 控制台 → Web Analytics 关闭 `jiadongli.online` 与 `organicchurch.dpdns.org` 的自动注入。
5. 如需给其他账号后台权限：在 D1 `users.roles` 追加 `admin`；如需其查看具名用户数据，把该 users.id 追加到 `ANALYTICS_PII_ADMINS`（逗号分隔）。


