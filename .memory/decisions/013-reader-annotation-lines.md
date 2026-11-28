# ADR-013: 阅读器标注线条样式——与底色正交的 style / line_color 两列

> Status: Accepted（2026-11-28 用户要求"标注功能里增加下划线、双划线、曲线、虚线，线条颜色可修改"）
> 迁移：`migrations/018-reader-annotation-lines.sql`　前端：`reader-annotations.js` v=7 / `reader.css` v=9

## Context

阅读器标注（ADR-011）原本只有 `color` 一个视觉维度：黄绿蓝粉紫五色背景，外加 `none`（仅笔记，点状下划线）。
用户要的是**在底色之外**再加一层"线条"：线型（下划线 / 双划线 / 曲线 / 虚线）与线条颜色。

两条路：

1. **扩 `color` 白名单**，把 `yellow-wavy`、`red-solid` 之类当成新颜色。否决：`color` 是"底色"语义，
   写进去就分不清哪一维是哪一维；五色 × 四线型 × 九线色 = 180 个枚举，白名单和维护都会失控。
2. **加两个正交字段**，与底色自由组合。采纳。

## Decision

`reader_annotations` 增两列，均可空（默认 `''`），旧行语义不变（无线条 / 自动）：

- `style`：`''` | `solid` | `double` | `wavy` | `dashed`
- `line_color`：`''` | `yellow` | `green` | `blue` | `pink` | `purple` | `red` | `amber` | `teal` | `ink`

客户端约定：

- `style === ''` 表示不加线条，渲染时也不带颜色 class（`line_color` 存着也不显现）。
- `line_color === ''` 表示**自动**：跟随该条底色（`lc-auto`），仅笔记的 `none` 用主题强调色。
- 换线型 / 换线色**只换 class 不重建 DOM**（`setMarkStyle`），避免整章重渲染。

## Consequences

- 迁移是纯 `ALTER TABLE ADD COLUMN`，不触碰既有行，可在线上直接跑（已 `--remote` 应用）。
- 前端三处序列化（访客草稿 / 离线队列 / 服务端映射）都要带这两列，漏一处就会在换设备后丢线条。
- `line_color` 只在线型存在时才落库（API 侧归一化），避免留下无效字段。
- 导出/导入、笔记面板色块都按 `<线型样本> + <底色块>` 双元素渲染，不用伪元素——
  `::after` 的 `border-bottom-style` 会被基础规则按源码顺序覆盖，是踩过的坑。
