import {
  requireAdmin, parseRange, splitRange, adminOk, jsonError, cachedGet, clampLimit, clampOffset,
  ensureRollups, buildSegWhere, retentionExactOk,
} from '../../../_utils/rollup.js';

const SORTS = new Set(['pv', 'uv', 'entries', 'exits', 'avg_engaged', 'read_end_rate']);

function kindFilter(kind) {
  if (kind === 'post') return { sql: "page_id LIKE 'post:%'", like: null };
  if (kind === 'ch') return { sql: "page_id LIKE 'ch:%'", like: null };
  if (kind === 'page') return { sql: "page_id LIKE 'page:%'", like: null };
  return { sql: '', like: null };
}

export async function onRequestGet(context) {
  const { env, request } = context;
  return cachedGet(context, async () => {
    try {
      const adb = env && env.ANALYTICS_DB;
      if (!adb) return jsonError(500, 'ANALYTICS_DB missing');
      const { errorRes } = await requireAdmin(context);
      if (errorRes) return errorRes;
      const p = new URL(request.url).searchParams;
      const r = parseRange(p);
      if (r.error) return jsonError(400, r.error);
      const kind = p.get('kind') || 'all';
      if (!['all', 'post', 'ch', 'page'].includes(kind)) return jsonError(400, 'invalid kind');
      const sort = SORTS.has(p.get('sort')) ? p.get('sort') : 'pv';
      const limit = clampLimit(p.get('limit'), 20, 200);
      const offset = clampOffset(p.get('offset'));

      let pending = 0;
      if (!r.hasSeg) {
        pending = (await ensureRollups(env, r.from, r.to)).pendingDays;
      }

      const kf = kindFilter(kind);
      const map = new Map();
      const touch = (pageId) => {
        let row = map.get(pageId);
        if (!row) {
          row = {
            page_id: pageId, pv: 0, uv: 0, entries: 0, exits: 0,
            engaged_ms_sum: 0, engaged_pv: 0, read_end_pv: 0, login_pv: 0,
            bounce_pv: 0,
          };
          map.set(pageId, row);
        }
        return row;
      };
      let source = 'raw';
      const { sql: segSql, params: segParams } = buildSegWhere(r.seg, r.admins, 'e');

      if (!r.hasSeg) {
        const { archived, live } = splitRange(r.from, r.to);
        if (archived) {
          const res = await adb.prepare(
            `SELECT page_id, SUM(pv) AS pv, SUM(uv) AS uv, SUM(entries) AS entries,
              SUM(exits) AS exits, SUM(engaged_ms_sum) AS ems, SUM(engaged_pv) AS epv,
              SUM(read_end_pv) AS readend, SUM(login_pv) AS loginpv
             FROM daily_page WHERE day >= ? AND day <= ?${kf.sql ? ' AND ' + kf.sql : ''}
             GROUP BY page_id`
          ).bind(archived.from, archived.to).all();
          for (const row of res.results || []) addRow(touch(row.page_id), row);
          source = live ? 'rollup+live' : 'rollup';
        }
        if (live) {
          const liveRows = await livePageRows(adb, live.from, live.to, r.admins, kf.sql, null, []);
          for (const row of liveRows) addRow(touch(row.page_id), row);
          if (!archived) source = 'raw';
        }
      } else {
        const liveRows = await livePageRows(adb, r.from, r.to, r.admins, kf.sql, segSql, segParams);
        for (const row of liveRows) addRow(touch(row.page_id), row, true);
        source = 'raw';
      }

      // 无分群且整段在保留期内：按 page_id 精确去重 UV，覆盖日汇总相加的近似值
      if (!r.hasSeg && retentionExactOk(r.from, r.to)) {
        for (const row of await exactUvRows(adb, r.from, r.to, r.admins, kf.sql)) {
          const t = map.get(row.page_id);
          if (t) t.uv = row.uv;
        }
      }

      // 跳出 PV：同一次额外查询按 page_id 聚合（会话在区间内仅 1 个 PV 且有效时长 <10s）
      for (const row of await bouncePvRows(adb, r.from, r.to, r.admins, kf.sql, segSql, segParams)) {
        const t = map.get(row.page_id);
        if (t) t.bounce_pv = row.bounce_pv;
      }

      const rows = [...map.values()].map((row) => ({
        ...row,
        avg_engaged_ms: row.engaged_pv ? Math.round(row.engaged_ms_sum / row.engaged_pv) : 0,
        read_end_rate: row.pv ? row.read_end_pv / row.pv : 0,
        bounce_rate: row.pv ? row.bounce_pv / row.pv : 0,
      }));
      const sortKey = sort === 'avg_engaged' ? 'avg_engaged_ms' : (sort === 'read_end_rate' ? 'read_end_rate' : sort);
      rows.sort((a, b) => b[sortKey] - a[sortKey]);
      const total = rows.length;

      return adminOk({ total, rows: rows.slice(offset, offset + limit) }, {
        from: r.from, to: r.to, source, pending_rollup_days: pending,
      });
    } catch (err) {
      console.error(err);
      return jsonError(500, 'Internal server error');
    }
  });
}

function addRow(t, row, replace = false) {
  if (replace) {
    t.pv = row.pv; t.uv = row.uv; t.entries = row.entries; t.exits = row.exits;
    t.engaged_ms_sum = row.ems; t.engaged_pv = row.epv;
    t.read_end_pv = row.readend; t.login_pv = row.loginpv;
    return;
  }
  t.pv += row.pv; t.uv += row.uv; t.entries += row.entries; t.exits += row.exits;
  t.engaged_ms_sum += row.ems; t.engaged_pv += row.epv;
  t.read_end_pv += row.readend; t.login_pv += row.loginpv;
}

// 实时页聚合：入口/出口与 rollupDay 同口径——会话内按 (ts, id) 排序的首末页
//（窗口函数），不再用 prev_page_id IS NULL / NOT EXISTS。
async function livePageRows(adb, from, to, admins, kindSql, segSql, segParams) {
  const adminSql = admins ? '' : ' AND e.is_admin = 0';
  const kind = kindSql ? ' AND e.' + kindSql : '';
  const res = await adb.prepare(
    `SELECT x.page_id AS page_id, COUNT(*) AS pv, COUNT(DISTINCT x.visitor_id) AS uv,
      SUM(CASE WHEN x.rn_first = 1 THEN 1 ELSE 0 END) AS entries,
      SUM(CASE WHEN x.rn_last = 1 THEN 1 ELSE 0 END) AS exits,
      COALESCE(SUM(COALESCE(x.engaged_ms, 0)), 0) AS ems,
      SUM(CASE WHEN COALESCE(x.engaged_ms, 0) > 0 THEN 1 ELSE 0 END) AS epv,
      SUM(CASE WHEN x.read_end = 1 THEN 1 ELSE 0 END) AS readend,
      SUM(CASE WHEN x.user_id IS NOT NULL THEN 1 ELSE 0 END) AS loginpv
     FROM (
       SELECT e.page_id, e.visitor_id, e.engaged_ms, e.read_end, e.user_id,
         ROW_NUMBER() OVER (PARTITION BY e.session_id ORDER BY e.ts, e.id) AS rn_first,
         ROW_NUMBER() OVER (PARTITION BY e.session_id ORDER BY e.ts DESC, e.id DESC) AS rn_last
       FROM events e
       WHERE e.type = 'pageview' AND e.day >= ? AND e.day <= ?${adminSql}${kind}${segSql || ''}
     ) x
     GROUP BY x.page_id`
  ).bind(from, to, ...segParams).all();
  return res.results || [];
}

// 整段精确 UV：无分群且区间在保留期内时覆盖日汇总相加的近似值
async function exactUvRows(adb, from, to, admins, kindSql) {
  const adminSql = admins ? '' : ' AND e.is_admin = 0';
  const kind = kindSql ? ' AND e.' + kindSql : '';
  const res = await adb.prepare(
    `SELECT e.page_id AS page_id, COUNT(DISTINCT e.visitor_id) AS uv
     FROM events e
     WHERE e.type = 'pageview' AND e.day >= ? AND e.day <= ?${adminSql}${kind}
     GROUP BY e.page_id`
  ).bind(from, to).all();
  return res.results || [];
}

// 跳出 PV：会话在区间内仅 1 个 PV 且该 PV 有效时长 <10s；一次查询按 page_id 聚合
async function bouncePvRows(adb, from, to, admins, kindSql, segSql, segParams) {
  const adminSql = admins ? '' : ' AND e.is_admin = 0';
  const kind = kindSql ? ' AND e.' + kindSql : '';
  const res = await adb.prepare(
    `SELECT x.page_id AS page_id,
       SUM(CASE WHEN x.cnt = 1 AND COALESCE(x.engaged_ms, 0) < 10000 THEN 1 ELSE 0 END) AS bounce_pv
     FROM (
       SELECT e.page_id, e.engaged_ms,
         COUNT(*) OVER (PARTITION BY e.session_id) AS cnt
       FROM events e
       WHERE e.type = 'pageview' AND e.day >= ? AND e.day <= ?${adminSql}${kind}${segSql || ''}
     ) x
     GROUP BY x.page_id`
  ).bind(from, to, ...segParams).all();
  return res.results || [];
}
