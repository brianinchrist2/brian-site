# ADR-012: 站点访问分析——第一方采集 + 独立 D1 统计库 + 同域 /admin/ 后台（方案 B）

> Status: Accepted（2026-10-28 用户指示"继续完成所有工作"，按推荐默认值落地） | Date: 2026-10-28
> 设计文档：`docs/superpowers/specs/2026-10-28-site-analytics-design.md`（§15 为实现状态与上线清单）

## Context

- 需求：观察用户行为（浏览次数、哪类人在看），并提供后台管理界面。
- 读者以中文读者为主，GA4 在中国大陆基本不可达；百度统计会把基督教内容的阅读行为交给第三方。宗教信仰属于 PIPL 第 28 条所列的敏感个人信息，不宜外送。
- Cloudflare Web Analytics 分不出登录用户和角色，也没有自定义事件。
- 核心库 `brianinchrist-db` 存账号、课件笔记、批注；D1 Free 单库上限约 500 MB，原始事件持续增长，可能把核心库撑满。
- Pages Functions 没有 cron；现有 `rateLimit()` 每次调用都写 KV（Free 每天 1000 次写入）；JWT payload 自带 `roles`。

## Decision（建议）

- 采集：第一方 `ev.js` → `POST /api/ev`（同域，`_routes.json` 精确放行）。不存 IP、完整 UA、原始 URL；地理到省级；尊重 GPC/DNT，提供退出开关。
- 存储：新建独立 D1 `brianinchrist-analytics`（绑定 `ANALYTICS_DB`，迁移目录 `migrations-analytics/`）。时间字段刻意偏离 ADR-003/014 的 ISO 文本口径，改用 `ts INTEGER`（epoch ms）+ `day TEXT`（UTC+8）。
- 汇总：惰性补算 `daily_*`（后台查询时补缺失日），清理经采集请求的 `waitUntil` 按概率触发；原始事件保留 90 天。
- 后台：`/admin/` 静态外壳 + `/api/admin/analytics/*`（`requireRole(['admin'])`）；具名用户数据另需 `ANALYTICS_PII_ADMINS` 白名单并写 `admin_audit`。白名单不得放宽为 `/api/admin/*`（会暴露 `migrate-users.js`）。
- 防刷：WAF 速率限制规则，不用 KV `rateLimit()`。

## Consequences

- 统计库和核心库互不影响，可以随时清空重建；代价是不能 SQL join `users`，需要昵称时在代码里按 ID 批量查。
- Free 计划约 1.5 万 PV/日到顶（D1 写入额度）；超过后升级 Workers Paid，或把原始事件改写到 Analytics Engine，汇总表和 API 不变。
- 部署脚本守卫要加 `migrations-analytics`；`ev.js` 改动要 bump `?v=`。
- **部署记录（2026-10-28）**：D1 `brianinchrist-analytics`（`0ef8172c…`），迁移 001 已应用；`ANALYTICS_PII_ADMINS` = 管理员 `brianinchrist2023@proton.me` 的 users.id；commit `e702319`，部署 `1c2102b6`；线上验收通过。剩余手动项见设计文档 §15.4（Email Routing、WAF 规则、首次登录）。
