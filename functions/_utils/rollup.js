import { dayKey } from './analytics.js';
import { verifyAuth, requireRole } from './requireAuth.js';
import { clampLimit, clampOffset } from './params.js';

export { clampLimit, clampOffset };

// 保留期（§7.3）
export const EVENTS_RETENTION_DAYS = 90;
export const VISITORS_RETENTION_DAYS = 400;
export const AUDIT_RETENTION_DAYS = 365;

// ---------------------------------------------------------------------------
// 日期工具（day 均为 UTC+8 的 YYYY-MM-DD）
// ---------------------------------------------------------------------------

export function todayKey(nowMs = Date.now()) {
  return dayKey(nowMs);
}

export function shiftDay(dayStr, delta) {
  const ms = new Date(dayStr + 'T00:00:00Z').getTime() + delta * 86400 * 1000;
  return new Date(ms).toISOString().slice(0, 10);
}

export function rangeDays(from, to) {
  return Math.round((new Date(to + 'T00:00:00Z').getTime() - new Date(from + 'T00:00:00Z').getTime()) / 86400000);
}

export function eachDay(from, to) {
  const out = [];
  const n = rangeDays(from, to);
  for (let i = 0; i <= n; i++) out.push(shiftDay(from, i));
  return out;
}

export function isValidDay(d) {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const ms = new Date(d + 'T00:00:00Z').getTime();
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === d;
}

// ---------------------------------------------------------------------------
// 分群 WHERE 构造（§9）：列名白名单 → 参数化片段，绝不拼接用户输入
// ---------------------------------------------------------------------------

const SEG_COLUMNS = new Set(['login', 'role', 'device', 'in_app', 'country', 'region', 'lang', 'ref_type']);
const SEG_TO_COL = {
  device: 'device', in_app: 'in_app', country: 'country',
  region: 'region', lang: 'lang', ref_type: 'ref_type',
};

export function buildSegWhere(seg = {}, admins = 0, alias = 'e') {
  const conds = [];
  const params = [];
  const a = alias ? alias + '.' : '';
  if (!admins) conds.push(`${a}is_admin = 0`);
  for (const key of Object.keys(seg || {})) {
    if (!SEG_COLUMNS.has(key)) continue;
    const v = seg[key];
    if (v == null || v === '') continue;
    const list = (Array.isArray(v) ? v : String(v).split(','))
      .map((s) => String(s).trim()).filter((s) => s !== '');
    if (!list.length) continue;
    if (key === 'login') {
      const u = list.includes('user');
      const anon = list.includes('anon');
      if (u && !anon) conds.push(`${a}user_id IS NOT NULL`);
      else if (anon && !u) conds.push(`${a}user_id IS NULL`);
    } else if (key === 'role') {
      const holders = list.map(() => '?').join(',');
      conds.push(`EXISTS (SELECT 1 FROM json_each(${a}roles) WHERE value IN (${holders}))`);
      params.push(...list);
    } else {
      const col = SEG_TO_COL[key];
      if (list.length === 1) {
        conds.push(`${a}${col} = ?`);
        params.push(list[0]);
      } else {
        const holders = list.map(() => '?').join(',');
        conds.push(`${a}${col} IN (${holders})`);
        params.push(...list);
      }
    }
  }
  return { sql: conds.length ? ' AND ' + conds.join(' AND ') : '', params };
}

// ---------------------------------------------------------------------------
// 惰性汇总（§7.2）：补 rollup_log 缺失日，每次最多 7 天
// ---------------------------------------------------------------------------

export async function ensureRollups(env, from, to) {
  const adb = env && env.ANALYTICS_DB;
  if (!adb || !isValidDay(from) || !isValidDay(to) || to < from) {
    return { pendingDays: 0, rolled: [] };
  }
  const lastArchived = shiftDay(todayKey(), -2); // 前天
  const end = to < lastArchived ? to : lastArchived;
  if (end < from) return { pendingDays: 0, rolled: [] };
  const days = eachDay(from, end);
  let done = new Set();
  try {
    const rows = await adb.prepare(
      'SELECT day FROM rollup_log WHERE day >= ? AND day <= ?'
    ).bind(from, end).all();
    done = new Set((rows.results || []).map((r) => r.day));
  } catch (err) {
    console.error(err);
    return { pendingDays: days.length, rolled: [] };
  }
  const missing = days.filter((d) => !done.has(d));
  const batch = missing.slice(0, 7);
  for (const d of batch) {
    await rollupDay(env, d);
  }
  return { pendingDays: missing.length - batch.length, rolled: batch };
}

// 异常访客：单日 PV > 500（§7.2 第 4 条），按天剔除
function cleanSql(alias) {
  const a = alias ? alias + '.' : '';
  return `${a}is_admin = 0 AND ${a}visitor_id NOT IN ` +
    `(SELECT visitor_id FROM events WHERE day = ? AND type = 'pageview' GROUP BY visitor_id HAVING COUNT(*) > 500)`;
}

// rollupDay(env, day)：DB.batch 原子执行「先 DELETE 当天 daily_*，
// 再 INSERT…SELECT 聚合，最后 INSERT OR REPLACE rollup_log」。
export async function rollupDay(env, day) {
  const adb = env.ANALYTICS_DB;
  if (!adb) throw new Error('ANALYTICS_DB missing');
  const stmts = [];
  const Q = (sql, params) => stmts.push({ sql, params });

  Q('DELETE FROM daily_site WHERE day = ?', [day]);
  Q('DELETE FROM daily_page WHERE day = ?', [day]);
  Q('DELETE FROM daily_dim WHERE day = ?', [day]);
  Q('DELETE FROM daily_event WHERE day = ?', [day]);

  // 口径见 §7.2：PV=pageview 行数；UV=去重 visitor；会话=去重 session；
  // 跳出=只有 1 个 PV 且有效阅读时长 < 10 秒的会话。
  Q(`INSERT INTO daily_site (day, pv, uv, sessions, new_visitors, bounce_sessions,
      engaged_ms_sum, engaged_pv, read_end_pv, login_pv, active_users)
    SELECT ?, COUNT(*), COUNT(DISTINCT visitor_id), COUNT(DISTINCT session_id),
      (SELECT COUNT(*) FROM visitors WHERE first_day = ?
        AND visitor_id NOT IN (SELECT visitor_id FROM events WHERE day = ? AND type = 'pageview' GROUP BY visitor_id HAVING COUNT(*) > 500)),
      (SELECT COUNT(*) FROM (
        SELECT session_id FROM events WHERE day = ? AND type = 'pageview' AND ${cleanSql('')}
        GROUP BY session_id HAVING COUNT(*) = 1 AND COALESCE(MAX(engaged_ms), 0) < 10000)),
      COALESCE(SUM(COALESCE(engaged_ms, 0)), 0),
      COALESCE(SUM(CASE WHEN COALESCE(engaged_ms, 0) > 0 THEN 1 ELSE 0 END), 0),
      COALESCE(SUM(CASE WHEN read_end = 1 THEN 1 ELSE 0 END), 0),
      COALESCE(SUM(CASE WHEN user_id IS NOT NULL THEN 1 ELSE 0 END), 0),
      COUNT(DISTINCT user_id)
    FROM events WHERE day = ? AND type = 'pageview' AND ${cleanSql('')}`,
  [day, day, day, day, day, day, day]);

  // 入口/出口：会话内按 ts 排序的首末页（窗口函数）
  Q(`INSERT INTO daily_page (day, page_id, pv, uv, entries, exits,
      engaged_ms_sum, engaged_pv, read_end_pv, login_pv)
    SELECT ?, page_id, COUNT(*), COUNT(DISTINCT visitor_id),
      SUM(CASE WHEN rn_first = 1 THEN 1 ELSE 0 END),
      SUM(CASE WHEN rn_last = 1 THEN 1 ELSE 0 END),
      COALESCE(SUM(COALESCE(engaged_ms, 0)), 0),
      SUM(CASE WHEN COALESCE(engaged_ms, 0) > 0 THEN 1 ELSE 0 END),
      SUM(CASE WHEN read_end = 1 THEN 1 ELSE 0 END),
      SUM(CASE WHEN user_id IS NOT NULL THEN 1 ELSE 0 END)
    FROM (
      SELECT e.*,
        ROW_NUMBER() OVER (PARTITION BY e.session_id ORDER BY e.ts, e.id) AS rn_first,
        ROW_NUMBER() OVER (PARTITION BY e.session_id ORDER BY e.ts DESC, e.id DESC) AS rn_last
      FROM events e WHERE e.day = ? AND e.type = 'pageview' AND ${cleanSql('e')}
    ) GROUP BY page_id`,
  [day, day, day]);

  // 普通维度
  const plainDims = [
    ['country', 'country'], ['region', 'region'], ['device', 'device'], ['os', 'os'],
    ['browser', 'browser'], ['in_app', 'in_app'], ['lang', 'lang'], ['screen', 'screen'],
    ['ref_type', 'ref_type'], ['ref_host', 'ref_host'],
    ['utm_source', 'utm_source'], ['utm_campaign', 'utm_campaign'],
  ];
  for (const [dim, col] of plainDims) {
    Q(`INSERT INTO daily_dim (day, dim, value, pv, uv, sessions)
      SELECT ?, '${dim}', COALESCE(${col}, ''), COUNT(*),
        COUNT(DISTINCT visitor_id), COUNT(DISTINCT session_id)
      FROM events WHERE day = ? AND type = 'pageview' AND ${cleanSql('')}
      GROUP BY 3`,
    [day, day, day]);
  }

  // 登录状态维度
  Q(`INSERT INTO daily_dim (day, dim, value, pv, uv, sessions)
    SELECT ?, 'login', CASE WHEN user_id IS NOT NULL THEN 'user' ELSE 'anon' END,
      COUNT(*), COUNT(DISTINCT visitor_id), COUNT(DISTINCT session_id)
    FROM events WHERE day = ? AND type = 'pageview' AND ${cleanSql('')}
    GROUP BY 3`,
  [day, day, day]);

  // 角色维度：roles JSON 逐项展开 + 无 roles 记 anon（与实时查询同口径）
  Q(`INSERT INTO daily_dim (day, dim, value, pv, uv, sessions)
    SELECT ?, 'role', j.value, COUNT(*),
      COUNT(DISTINCT e.visitor_id), COUNT(DISTINCT e.session_id)
    FROM events e, json_each(e.roles) j
    WHERE e.day = ? AND e.type = 'pageview' AND ${cleanSql('e')}
    GROUP BY 3`,
  [day, day, day]);
  Q(`INSERT INTO daily_dim (day, dim, value, pv, uv, sessions)
    SELECT ?, 'role', 'anon', COUNT(*),
      COUNT(DISTINCT visitor_id), COUNT(DISTINCT session_id)
    FROM events WHERE day = ? AND type = 'pageview' AND roles IS NULL AND ${cleanSql('')}
    GROUP BY 3`,
  [day, day, day]);

  // 访客类型维度：new（first_day=day）/ returning（active_days 2–3）/ regular（>=4）
  Q(`INSERT INTO daily_dim (day, dim, value, pv, uv, sessions)
    SELECT ?, 'visitor_type',
      CASE WHEN v.first_day = ? THEN 'new' WHEN v.active_days >= 4 THEN 'regular' ELSE 'returning' END,
      COUNT(*), COUNT(DISTINCT e.visitor_id), COUNT(DISTINCT e.session_id)
    FROM events e JOIN visitors v ON v.visitor_id = e.visitor_id
    WHERE e.day = ? AND e.type = 'pageview' AND ${cleanSql('e')}
    GROUP BY 3`,
  [day, day, day, day]);

  // 自定义事件
  Q(`INSERT INTO daily_event (day, name, ev_key, n, uv)
    SELECT ?, name, COALESCE(ev_key, ''), COUNT(*), COUNT(DISTINCT visitor_id)
    FROM events WHERE day = ? AND type = 'event' AND ${cleanSql('')}
    GROUP BY name, COALESCE(ev_key, '')`,
  [day, day, day]);

  Q(`INSERT OR REPLACE INTO rollup_log (day, rolled_at, source_rows)
    SELECT ?, ?, COUNT(*) FROM events WHERE day = ? AND type = 'pageview'`,
  [day, Date.now(), day]);

  await adb.batch(stmts.map(({ sql, params }) => adb.prepare(sql).bind(...params)));
}

// ---------------------------------------------------------------------------
// 过期清理（§7.3）：events 90 天、visitors 400 天、admin_audit 1 年，
// 每表最多 4 轮、每轮 500 行
// ---------------------------------------------------------------------------

async function purgeTable(adb, delSql, countSql, bindParams) {
  let deleted = 0;
  for (let i = 0; i < 4; i++) {
    const before = await adb.prepare(countSql).bind(...bindParams).first();
    const left = (before && (before.cnt ?? before['COUNT(*)'])) || 0;
    if (!left) break;
    await adb.prepare(delSql).bind(...bindParams).run();
    const after = await adb.prepare(countSql).bind(...bindParams).first();
    const rest = (after && (after.cnt ?? after['COUNT(*)'])) || 0;
    deleted += Math.max(0, left - rest);
    if (!rest) break;
  }
  return deleted;
}

export async function purgeExpired(env) {
  const adb = env && env.ANALYTICS_DB;
  if (!adb) return { events: 0, visitors: 0, audit: 0 };
  const nowMs = Date.now();
  const evCut = dayKey(nowMs - EVENTS_RETENTION_DAYS * 86400000);
  const visCut = dayKey(nowMs - VISITORS_RETENTION_DAYS * 86400000);
  const auditCut = nowMs - AUDIT_RETENTION_DAYS * 86400000;
  const out = { events: 0, visitors: 0, audit: 0 };
  try {
    out.events = await purgeTable(
      adb,
      'DELETE FROM events WHERE id IN (SELECT id FROM events WHERE day < ? LIMIT 500)',
      'SELECT COUNT(*) AS cnt FROM events WHERE day < ?',
      [evCut]
    );
    out.visitors = await purgeTable(
      adb,
      'DELETE FROM visitors WHERE visitor_id IN (SELECT visitor_id FROM visitors WHERE last_day < ? LIMIT 500)',
      'SELECT COUNT(*) AS cnt FROM visitors WHERE last_day < ?',
      [visCut]
    );
    out.audit = await purgeTable(
      adb,
      'DELETE FROM admin_audit WHERE id IN (SELECT id FROM admin_audit WHERE ts < ? LIMIT 500)',
      'SELECT COUNT(*) AS cnt FROM admin_audit WHERE ts < ?',
      [auditCut]
    );
  } catch (err) {
    console.error(err);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 后台 API 共享（§9 公共约定）
// ---------------------------------------------------------------------------

export function jsonError(status, message) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function requireAdmin(context) {
  const { env, request } = context;
  const auth = await verifyAuth(env.DB, request, env);
  if (!auth.ok) return { auth, errorRes: jsonError(auth.status, auth.error) };
  const role = requireRole(auth.roles, ['admin']);
  if (!role.ok) return { auth, errorRes: jsonError(role.status, role.error) };
  return { auth, errorRes: null };
}

const SEG_KEYS = ['login', 'role', 'device', 'in_app', 'country', 'region', 'lang', 'ref_type'];

// 参数与维度按 §9；范围 ≤366 天，有分群筛选时 ≤90 天
export function parseRange(searchParams) {
  const to = searchParams.get('to') || todayKey();
  const from = searchParams.get('from') || shiftDay(to, -29);
  if (!isValidDay(from) || !isValidDay(to)) return { error: 'invalid from/to' };
  if (to < from) return { error: 'to must be >= from' };
  if (rangeDays(from, to) > 366) return { error: 'range must be within 366 days' };
  for (const k of searchParams.keys()) {
    if (k.startsWith('seg.') && !SEG_KEYS.includes(k.slice(4))) {
      return { error: 'invalid seg filter' };
    }
  }
  const seg = {};
  for (const k of SEG_KEYS) {
    const v = searchParams.get('seg.' + k);
    if (v != null && v !== '') seg[k] = v;
  }
  const hasSeg = Object.keys(seg).length > 0;
  if (hasSeg && rangeDays(from, to) > 90) {
    return { error: 'range with seg filters must be within 90 days' };
  }
  return {
    from, to, seg, hasSeg,
    compare: searchParams.get('compare') === '1',
    admins: searchParams.get('admins') === '1' ? 1 : 0,
    error: null,
  };
}

// 已归档区间 [from, min(to,前天)] 走 daily_*；[max(from,昨天), to] 走 events
export function splitRange(from, to) {
  const lastArchived = shiftDay(todayKey(), -2);
  const yesterday = shiftDay(todayKey(), -1);
  const archivedTo = to < lastArchived ? to : lastArchived;
  const liveFrom = from > yesterday ? from : yesterday;
  const archived = archivedTo >= from ? { from, to: archivedTo } : null;
  const live = liveFrom <= to ? { from: liveFrom, to } : null;
  return { archived, live };
}

// 整段精确去重是否可行：区间 ≤90 天且完全落在 events 保留期内（§7.3）。
// 调用方满足此条件时可直接对 events 做 COUNT(DISTINCT)，不再累加日汇总 UV。
export function retentionExactOk(from, to) {
  return rangeDays(from, to) <= 90 && to >= shiftDay(todayKey(), -89);
}

export function adminOk(data, meta) {
  return new Response(JSON.stringify({
    success: true,
    data,
    meta: { ...meta, generated_at: new Date().toISOString() },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

// 后台 GET 结果可写 caches.default（键不含 token：token 在 header 里，
// request.url 本来就不含它）；含今天 60 秒，否则 300 秒。
// 注意：必须先鉴权再查缓存，否则缓存命中会绕过 requireAdmin（§8）。
export async function cachedGet(context, run) {
  const { request } = context;
  const { errorRes } = await requireAdmin(context);
  if (errorRes) return errorRes;
  let cache = null;
  try {
    cache = (typeof caches !== 'undefined' && caches.default) ? caches.default : null;
  } catch {
    cache = null;
  }
  const key = new Request(request.url, { method: 'GET' });
  if (cache && request.method === 'GET') {
    try {
      const hit = await cache.match(key);
      if (hit) return hit;
    } catch {
      // 未命中就查库
    }
  }
  const res = await run();
  if (cache && request.method === 'GET' && res && res.status === 200) {
    try {
      const p = new URL(request.url).searchParams;
      const to = p.get('to') || todayKey();
      const ttl = to >= todayKey() ? 60 : 300;
      res.headers.set('Cache-Control', `private, max-age=${ttl}`);
      await cache.put(key, res.clone());
    } catch {
      // 缓存失败不影响响应
    }
  }
  return res;
}

export async function writeAudit(env, userId, action, detail) {
  try {
    const adb = env && env.ANALYTICS_DB;
    if (!adb) return;
    await adb.prepare(
      'INSERT INTO admin_audit (ts, user_id, action, detail) VALUES (?, ?, ?, ?)'
    ).bind(Date.now(), userId, action, detail || null).run();
  } catch (err) {
    console.error(err);
  }
}

// 具名用户数据另需 PII 白名单（§8.1）：未配置则一律 403
export function piiAllowed(env, sub) {
  const list = String((env && env.ANALYTICS_PII_ADMINS) || '')
    .split(',').map((s) => s.trim()).filter(Boolean);
  return !!sub && list.includes(sub);
}

// 注册用户活跃（users 列表 / 导出共用）：统计库按 user_id 聚合，
// 昵称与注册时间到核心库 users 表按 ID 批量查（两库不能 join，§2 决策 4）
export async function fetchUsersActivity(adb, coreDb, from, to, opts = {}) {
  const { sort = 'pv', limit = 2000, offset = 0, includeAdmins = false } = opts;
  const res = await adb.prepare(
    `SELECT user_id, COUNT(*) AS pv, COUNT(DISTINCT day) AS days,
      COALESCE(SUM(COALESCE(engaged_ms, 0)), 0) AS engaged_ms,
      MAX(day) AS last_day, MIN(day) AS first_day,
      COUNT(DISTINCT page_id) AS pages
     FROM events
     WHERE type = 'pageview' AND user_id IS NOT NULL AND day >= ? AND day <= ?${includeAdmins ? '' : ' AND is_admin = 0'}
     GROUP BY user_id`
  ).bind(from, to).all();
  let rows = res.results || [];

  const ids = rows.map((r) => r.user_id);
  const info = new Map();
  const notesCount = new Map();
  const annoCount = new Map();
  if (coreDb && ids.length) {
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      const holders = chunk.map(() => '?').join(',');
      try {
        const ures = await coreDb.prepare(
          `SELECT id, nickname, created_at, roles FROM users WHERE id IN (${holders})`
        ).bind(...chunk).all();
        for (const u of ures.results || []) info.set(u.id, u);
      } catch (err) {
        console.error(err);
      }
      // 笔记数：核心库 courseware_notes 按 user_id 计数；表不存在/查询失败置 0，不抛错
      try {
        const nres = await coreDb.prepare(
          `SELECT user_id, COUNT(*) AS c FROM courseware_notes WHERE user_id IN (${holders}) GROUP BY user_id`
        ).bind(...chunk).all();
        for (const row of nres.results || []) notesCount.set(row.user_id, row.c);
      } catch (err) {
        console.error(err);
      }
      // 批注数：reader_annotations 按 user_id 计数，未删除（deleted_at IS NULL）；失败置 0
      try {
        const ares = await coreDb.prepare(
          `SELECT user_id, COUNT(*) AS c FROM reader_annotations WHERE user_id IN (${holders}) AND deleted_at IS NULL GROUP BY user_id`
        ).bind(...chunk).all();
        for (const row of ares.results || []) annoCount.set(row.user_id, row.c);
      } catch (err) {
        console.error(err);
      }
    }
  }
  rows = rows.map((r) => ({
    user_id: r.user_id,
    pv: r.pv, days: r.days, engaged_ms: r.engaged_ms,
    last_day: r.last_day, first_day: r.first_day, pages: r.pages,
    nickname: (info.get(r.user_id) && info.get(r.user_id).nickname) || null,
    registered: (info.get(r.user_id) && info.get(r.user_id).created_at) || null,
    roles: (info.get(r.user_id) && info.get(r.user_id).roles) || null,
    notes: notesCount.get(r.user_id) || 0,
    annotations: annoCount.get(r.user_id) || 0,
  }));

  const sorts = {
    pv: (a, b) => b.pv - a.pv,
    days: (a, b) => b.days - a.days,
    engaged: (a, b) => b.engaged_ms - a.engaged_ms,
    recent: (a, b) => (b.last_day < a.last_day ? -1 : b.last_day > a.last_day ? 1 : b.pv - a.pv),
  };
  rows.sort(sorts[sort] || sorts.pv);
  return { total: rows.length, rows: rows.slice(offset, offset + limit) };
}

// 注册转化（overview 用）：核心库 users.created_at 按天计数，失败返回 0
export async function countSignups(env, from, to) {
  try {
    if (!env || !env.DB) return 0;
    const row = await env.DB.prepare(
      "SELECT COUNT(*) AS cnt FROM users WHERE substr(created_at, 1, 10) >= ? AND substr(created_at, 1, 10) <= ?"
    ).bind(from, to).first();
    return (row && row.cnt) || 0;
  } catch {
    return 0;
  }
}
