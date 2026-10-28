-- 站点访问分析库（D1 brianinchrist-analytics），见设计文档 §6。
-- 口径：ts 为 epoch 毫秒（UTC），day 为 UTC+8 的 YYYY-MM-DD。
-- 与核心库不同：统计写入量大、范围查询多，刻意用整数时间戳（ADR-012）。

-- 原始事件：保留 90 天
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
  roles         TEXT,                           -- JWT roles 快照的 JSON 文本（如 '["student"]'），可空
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
CREATE INDEX idx_events_session  ON events(session_id, ts);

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
